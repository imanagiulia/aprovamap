import type { GoogleCalendarEvent, StudySession } from '../types';

export class ScheduleConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScheduleConflictError';
  }
}

/**
 * Normaliza horários no formato "HH:mm" (aceitando "H:mm" ou "HH:mm:ss").
 */
export function normalizeTimeHHMM(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const match = /^(\d{1,2}):(\d{2})/.exec(trimmed);
  if (!match) return '';
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (
    Number.isNaN(hours) ||
    Number.isNaN(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return '';
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function parseTimeToMinutes(time: string | null | undefined): number | null {
  const norm = normalizeTimeHHMM(time);
  if (!norm) return null;
  const [h, m] = norm.split(':').map(Number);
  return h * 60 + m;
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function computeEndTimeHHMM(startTime: string, durationMinutes: number): string {
  const startMin = parseTimeToMinutes(startTime);
  if (startMin === null) return '';
  return formatMinutesToHHMM(startMin + Math.max(1, durationMinutes));
}

export function formatSessionTimeRange(startTime: string, durationMinutes: number): string {
  const normStart = normalizeTimeHHMM(startTime);
  if (!normStart) return `${durationMinutes}min`;
  const end = computeEndTimeHHMM(normStart, durationMinutes);
  return `${normStart} – ${end}`;
}

/**
 * Calcula timestamps locais [startMs, endMs) para uma sessão agendada.
 * Permite detectar conflitos com precisão mesmo quando a sessão atravessa a meia-noite.
 */
export function getSessionTimestamps(
  scheduledDate: string,
  startTime: string,
  durationMinutes: number
): { startMs: number; endMs: number } | null {
  if (!scheduledDate) return null;
  const dateParts = scheduledDate.split('-').map(Number);
  if (dateParts.length !== 3 || dateParts.some((n) => Number.isNaN(n) || n <= 0)) {
    return null;
  }
  const mins = parseTimeToMinutes(startTime);
  if (mins === null) return null;

  const [year, month, day] = dateParts;
  const hours = Math.floor(mins / 60);
  const minutes = mins % 60;
  const startMs = new Date(year, month - 1, day, hours, minutes, 0, 0).getTime();
  const safeDuration = Math.max(1, Number(durationMinutes) || 60);
  const endMs = startMs + safeDuration * 60_000;

  return { startMs, endMs };
}

export interface SessionCandidate {
  id?: string;
  scheduled_date: string;
  start_time: string;
  duration_minutes: number;
}

/**
 * Retorna todas as sessões de estudo existentes cujo intervalo [início, término)
 * se sobrepõe ao intervalo da sessão candidata.
 */
export function findConflictingSessions(
  candidate: SessionCandidate,
  existingSessions: StudySession[]
): StudySession[] {
  const candidateRange = getSessionTimestamps(
    candidate.scheduled_date,
    candidate.start_time,
    candidate.duration_minutes
  );
  if (!candidateRange) return [];

  return existingSessions
    .filter((session) => {
      if (candidate.id && session.id === candidate.id) return false;
      const range = getSessionTimestamps(
        session.scheduled_date,
        session.start_time,
        session.duration_minutes
      );
      if (!range) return false;
      return candidateRange.startMs < range.endMs && range.startMs < candidateRange.endMs;
    })
    .sort((a, b) =>
      normalizeTimeHHMM(a.start_time).localeCompare(normalizeTimeHHMM(b.start_time))
    );
}

/**
 * Retorna os compromissos com horário definido (e marcados como ocupados) do Google Calendar
 * que se sobrepõem ao intervalo da sessão candidata.
 */
export function findConflictingGoogleEvents(
  candidate: Omit<SessionCandidate, 'id'>,
  googleEvents: GoogleCalendarEvent[]
): GoogleCalendarEvent[] {
  const candidateRange = getSessionTimestamps(
    candidate.scheduled_date,
    candidate.start_time,
    candidate.duration_minutes
  );
  if (!candidateRange) return [];

  return googleEvents
    .filter((ev) => {
      if (ev.isAllDay || !ev.isBusy) return false;
      if (ev.startTimestamp === null || ev.endTimestamp === null) return false;
      return (
        candidateRange.startMs < ev.endTimestamp &&
        ev.startTimestamp < candidateRange.endMs
      );
    })
    .sort((a, b) => (a.startTimestamp ?? 0) - (b.startTimestamp ?? 0));
}

/**
 * Sugere o próximo horário livre no dia (começando pelo horário preferido, padrão 19:00),
 * evitando sessões de estudo já agendadas e, quando possível, compromissos ocupados do Google Calendar.
 */
export function suggestNextAvailableStartTime(
  scheduledDate: string,
  durationMinutes: number,
  existingSessions: StudySession[],
  googleEvents: GoogleCalendarEvent[] = [],
  preferredTime = '19:00'
): string {
  const prefMinutes = parseTimeToMinutes(preferredTime) ?? 19 * 60;
  const candidateOffsets: number[] = [];

  // Primeiro tenta de preferredTime até 22:30 em passos de 30 min
  for (let m = prefMinutes; m <= 22 * 60 + 30; m += 30) {
    candidateOffsets.push(m);
  }
  // Depois tenta das 07:00 até antes do preferredTime em passos de 30 min
  for (let m = 7 * 60; m < prefMinutes; m += 30) {
    candidateOffsets.push(m);
  }

  let fallbackWithoutSessionConflict: string | null = null;

  for (const mins of candidateOffsets) {
    const timeStr = formatMinutesToHHMM(mins);
    const sessionConflicts = findConflictingSessions(
      {
        scheduled_date: scheduledDate,
        start_time: timeStr,
        duration_minutes: durationMinutes,
      },
      existingSessions
    );
    if (sessionConflicts.length === 0) {
      if (!fallbackWithoutSessionConflict) {
        fallbackWithoutSessionConflict = timeStr;
      }
      const googleConflicts = findConflictingGoogleEvents(
        {
          scheduled_date: scheduledDate,
          start_time: timeStr,
          duration_minutes: durationMinutes,
        },
        googleEvents
      );
      if (googleConflicts.length === 0) {
        return timeStr;
      }
    }
  }

  return fallbackWithoutSessionConflict ?? normalizeTimeHHMM(preferredTime) ?? '19:00';
}
