import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Calendar,
  Clock,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { SessionType, StudySession, Subject, Subtopic } from '../types';
import { formatDateBR, SESSION_TYPE_META, todayISO } from '../utils/mastery';
import { formatDatabaseError, useStudy } from '../context/StudyContext';
import {
  computeEndTimeHHMM,
  findConflictingGoogleEvents,
  findConflictingSessions,
  formatSessionTimeRange,
  normalizeTimeHHMM,
  suggestNextAvailableStartTime,
} from '../utils/scheduleConflicts';

interface SessionModalProps {
  isOpen: boolean;
  subjects: Subject[];
  subtopics: Subtopic[];
  editingSession: StudySession | null;
  defaultDate?: string;
  defaultSubjectId?: string;
  defaultSubtopicId?: string | null;
  defaultSessionType?: SessionType;
  defaultNotes?: string;
  onClose: () => void;
  onSave: (input: {
    subject_id: string;
    subtopic_id: string | null;
    scheduled_date: string;
    start_time: string;
    duration_minutes: number;
    session_type: SessionType;
    completed: boolean;
    notes: string;
  }) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

export const SessionModal: React.FC<SessionModalProps> = ({
  isOpen,
  subjects,
  subtopics,
  editingSession,
  defaultDate,
  defaultSubjectId,
  defaultSubtopicId,
  defaultSessionType,
  defaultNotes,
  onClose,
  onSave,
  onDelete,
}) => {
  const {
    exams,
    subjects: allSubjects,
    sessions,
    googleCalendar,
    googleEvents,
    ensureGoogleEventsForDate,
  } = useStudy();

  const [subjectId, setSubjectId] = useState('');
  const [subtopicId, setSubtopicId] = useState<string>('');
  const [scheduledDate, setScheduledDate] = useState(todayISO());
  const [startTime, setStartTime] = useState('19:00');
  const [userEditedTime, setUserEditedTime] = useState(false);
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [sessionType, setSessionType] = useState<SessionType>('theory');
  const [completed, setCompleted] = useState(false);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allSubjectMap = useMemo(
    () => new Map(allSubjects.map((s) => [s.id, s])),
    [allSubjects]
  );

  // Inicializa os campos somente na abertura do modal / troca da sessão em edição
  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setUserEditedTime(false);

    if (editingSession) {
      setSubjectId(editingSession.subject_id);
      setSubtopicId(editingSession.subtopic_id ?? '');
      setScheduledDate(editingSession.scheduled_date);
      setStartTime(
        normalizeTimeHHMM(editingSession.start_time) ||
          suggestNextAvailableStartTime(
            editingSession.scheduled_date,
            editingSession.duration_minutes || 60,
            sessions.filter((s) => s.id !== editingSession.id),
            googleCalendar.isConnected ? googleEvents : [],
            '19:00'
          )
      );
      setDurationMinutes(editingSession.duration_minutes);
      setSessionType(editingSession.session_type);
      setCompleted(editingSession.completed);
      setNotes(editingSession.notes);
    } else {
      const initialDate = defaultDate || todayISO();
      const suggested = suggestNextAvailableStartTime(
        initialDate,
        60,
        sessions,
        googleCalendar.isConnected ? googleEvents : [],
        '19:00'
      );
      setSubjectId(defaultSubjectId || subjects[0]?.id || '');
      setSubtopicId(defaultSubtopicId ?? '');
      setScheduledDate(initialDate);
      setStartTime(suggested);
      setDurationMinutes(60);
      setSessionType(defaultSessionType || 'theory');
      setCompleted(false);
      setNotes(defaultNotes || '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editingSession]);

  // Garante compromissos do Google carregados para a data escolhida
  useEffect(() => {
    if (isOpen && scheduledDate && googleCalendar.isConnected) {
      const dt = new Date(`${scheduledDate}T12:00:00`);
      if (!Number.isNaN(dt.getTime())) {
        void ensureGoogleEventsForDate(dt);
      }
    }
  }, [isOpen, scheduledDate, googleCalendar.isConnected, ensureGoogleEventsForDate]);

  const handleDateChange = (nextDate: string) => {
    setScheduledDate(nextDate);
    if (!editingSession && !userEditedTime && nextDate) {
      const suggested = suggestNextAvailableStartTime(
        nextDate,
        durationMinutes,
        sessions,
        googleCalendar.isConnected ? googleEvents : [],
        '19:00'
      );
      setStartTime(suggested);
    }
  };

  const groupedSubjects = useMemo(() => {
    if (exams.length === 0) return null;
    const examIds = new Set(exams.map((e) => e.id));
    const groups = exams
      .map((exam) => ({
        label: exam.board ? `${exam.name} (${exam.board})` : exam.name,
        items: subjects.filter((s) => s.exam_id === exam.id),
      }))
      .filter((g) => g.items.length > 0);

    const unassigned = subjects.filter((s) => !s.exam_id || !examIds.has(s.exam_id));
    if (unassigned.length > 0) {
      groups.push({ label: 'Sem concurso vinculado', items: unassigned });
    }
    return groups;
  }, [exams, subjects]);

  const filteredSubtopics = useMemo(
    () => subtopics.filter((t) => t.subject_id === subjectId),
    [subtopics, subjectId]
  );

  useEffect(() => {
    if (subtopicId && !filteredSubtopics.some((t) => t.id === subtopicId)) {
      setSubtopicId('');
    }
  }, [subjectId, filteredSubtopics, subtopicId]);

  const safeDuration = Math.max(10, Number(durationMinutes) || 60);
  const normalizedStart = normalizeTimeHHMM(startTime);
  const calculatedEnd = normalizedStart
    ? computeEndTimeHHMM(normalizedStart, safeDuration)
    : '';

  // Validação em tempo real: conflitos internos (bloqueiam) vs Google Calendar (apenas avisam)
  const sessionConflicts = useMemo(() => {
    if (!scheduledDate || !normalizedStart) return [];
    return findConflictingSessions(
      {
        id: editingSession?.id,
        scheduled_date: scheduledDate,
        start_time: normalizedStart,
        duration_minutes: safeDuration,
      },
      sessions
    );
  }, [editingSession?.id, scheduledDate, normalizedStart, safeDuration, sessions]);

  const googleConflicts = useMemo(() => {
    if (!googleCalendar.isConnected || !scheduledDate || !normalizedStart) return [];
    return findConflictingGoogleEvents(
      {
        scheduled_date: scheduledDate,
        start_time: normalizedStart,
        duration_minutes: safeDuration,
      },
      googleEvents
    );
  }, [googleCalendar.isConnected, scheduledDate, normalizedStart, safeDuration, googleEvents]);

  const nextFreeSuggestion = useMemo(() => {
    if (sessionConflicts.length === 0 && googleConflicts.length === 0) return null;
    const otherSessions = editingSession
      ? sessions.filter((s) => s.id !== editingSession.id)
      : sessions;
    const suggestion = suggestNextAvailableStartTime(
      scheduledDate,
      safeDuration,
      otherSessions,
      googleCalendar.isConnected ? googleEvents : [],
      normalizedStart || '19:00'
    );
    return suggestion !== normalizedStart ? suggestion : null;
  }, [
    sessionConflicts.length,
    googleConflicts.length,
    editingSession,
    sessions,
    scheduledDate,
    safeDuration,
    googleCalendar.isConnected,
    googleEvents,
    normalizedStart,
  ]);

  // Linha do tempo resumida do dia selecionado para auxiliar na montagem do cronograma
  const dayAgendaItems = useMemo(() => {
    if (!scheduledDate) return [];

    type AgendaEntry =
      | {
          kind: 'session';
          id: string;
          sortKey: string;
          title: string;
          timeLabel: string;
          color: string;
        }
      | {
          kind: 'google';
          id: string;
          sortKey: string;
          title: string;
          timeLabel: string;
          isAllDay: boolean;
        };

    const items: AgendaEntry[] = [];

    for (const s of sessions) {
      if (s.scheduled_date !== scheduledDate) continue;
      if (editingSession && s.id === editingSession.id) continue;
      const subj = allSubjectMap.get(s.subject_id);
      items.push({
        kind: 'session',
        id: s.id,
        sortKey: normalizeTimeHHMM(s.start_time) || '99:99',
        title: subj?.name ?? 'Sessão de estudo',
        timeLabel: formatSessionTimeRange(s.start_time, s.duration_minutes),
        color: subj?.color ?? '#4F46E5',
      });
    }

    if (googleCalendar.isConnected) {
      for (const ev of googleEvents) {
        if (ev.startDate <= scheduledDate && ev.endDate >= scheduledDate) {
          items.push({
            kind: 'google',
            id: ev.id,
            sortKey: ev.isAllDay ? '00:00' : ev.startTime || '99:98',
            title: ev.summary,
            timeLabel: ev.isAllDay ? 'Dia todo' : `${ev.startTime} – ${ev.endTime}`,
            isAllDay: ev.isAllDay,
          });
        }
      }
    }

    return items.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  }, [
    scheduledDate,
    sessions,
    editingSession,
    allSubjectMap,
    googleCalendar.isConnected,
    googleEvents,
  ]);

  if (!isOpen) return null;

  const hasHardConflict = sessionConflicts.length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectId || !scheduledDate) return;
    if (!normalizedStart) {
      setError('Informe o horário de início da atividade.');
      return;
    }
    if (hasHardConflict) {
      setError(
        'Já existe outra atividade agendada neste intervalo de horário. Escolha outro horário.'
      );
      return;
    }

    setError(null);
    setSaving(true);
    try {
      await onSave({
        subject_id: subjectId,
        subtopic_id: subtopicId || null,
        scheduled_date: scheduledDate,
        start_time: normalizedStart,
        duration_minutes: safeDuration,
        session_type: sessionType,
        completed,
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      console.error(err);
      setError(formatDatabaseError(err, 'Não foi possível agendar a sessão.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
            {editingSession ? 'Editar Sessão de Estudo' : 'Agendar Estudo no Calendário'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}
          {subjects.length === 0 ? (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-sm text-amber-800 dark:text-amber-200">
              Cadastre ao menos um concurso e uma matéria na aba <strong>Matérias</strong> para montar seu cronograma.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Matéria *
                  </label>
                  <select
                    required
                    value={subjectId}
                    onChange={(e) => setSubjectId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                  >
                    {groupedSubjects
                      ? groupedSubjects.map((group) => (
                          <optgroup key={group.label} label={group.label}>
                            {group.items.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </optgroup>
                        ))
                      : subjects.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Subtópico (opcional)
                  </label>
                  <select
                    value={subtopicId}
                    onChange={(e) => setSubtopicId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                  >
                    <option value="">Matéria geral (sem subtópico)</option>
                    {filteredSubtopics.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Tipo de Sessão
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(Object.keys(SESSION_TYPE_META) as SessionType[]).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setSessionType(type)}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-all ${
                        sessionType === type
                          ? 'border-brand-600 bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {SESSION_TYPE_META[type].shortLabel}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Data *
                  </label>
                  <input
                    type="date"
                    required
                    value={scheduledDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                      Horário *
                    </label>
                    {calculatedEnd && (
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                        até {calculatedEnd}
                      </span>
                    )}
                  </div>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => {
                      setUserEditedTime(true);
                      setStartTime(e.target.value);
                    }}
                    className={`w-full px-3 py-2.5 rounded-xl border bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 ${
                      hasHardConflict
                        ? 'border-rose-400 dark:border-rose-600 focus:ring-rose-500'
                        : 'border-slate-300 dark:border-slate-700 focus:ring-brand-500'
                    }`}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Duração (min) *
                  </label>
                  <input
                    type="number"
                    required
                    min={15}
                    max={480}
                    step={15}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>
              </div>

              {/* Bloqueio de conflito entre sessões de estudo */}
              {hasHardConflict && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 space-y-2">
                  <div className="flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
                    <Ban className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                    <div>
                      <p className="font-semibold">
                        Horário indisponível — conflito com estudo já agendado:
                      </p>
                      <ul className="mt-1 space-y-0.5 list-disc list-inside">
                        {sessionConflicts.map((conf) => {
                          const confSubj = allSubjectMap.get(conf.subject_id);
                          return (
                            <li key={conf.id}>
                              <strong>{confSubj?.name ?? 'Matéria'}</strong> (
                              {formatSessionTimeRange(
                                conf.start_time,
                                conf.duration_minutes
                              )}
                              )
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </div>
                  {nextFreeSuggestion && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserEditedTime(true);
                        setStartTime(nextFreeSuggestion);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-700 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100/60"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Mudar para horário livre ({nextFreeSuggestion})
                    </button>
                  )}
                </div>
              )}

              {/* Aviso visual de conflito com Google Calendar (permite salvar) */}
              {!hasHardConflict && googleConflicts.length > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/80 space-y-2">
                  <div className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <div>
                      <p className="font-semibold">
                        Aviso: coincide com compromisso da Google Agenda
                      </p>
                      <p className="mt-0.5 text-amber-700 dark:text-amber-300">
                        {googleConflicts
                          .map((g) => `"${g.summary}" (${g.startTime} – ${g.endTime})`)
                          .join(', ')}
                        . Você ainda pode agendar normalmente se desejar.
                      </p>
                    </div>
                  </div>
                  {nextFreeSuggestion && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserEditedTime(true);
                        setStartTime(nextFreeSuggestion);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-xs font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-100/60"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      Usar horário livre ({nextFreeSuggestion})
                    </button>
                  )}
                </div>
              )}

              {/* Resumo da agenda do dia selecionado */}
              {scheduledDate && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5" />
                      Ocupação em {formatDateBR(scheduledDate)}
                    </span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500">
                      {dayAgendaItems.length === 0
                        ? 'Dia livre'
                        : `${dayAgendaItems.length} ${
                            dayAgendaItems.length === 1 ? 'item' : 'itens'
                          }`}
                    </span>
                  </div>

                  {dayAgendaItems.length > 0 && (
                    <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                      {dayAgendaItems.map((item) =>
                        item.kind === 'session' ? (
                          <div
                            key={`ses-${item.id}`}
                            className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 text-xs"
                          >
                            <span className="inline-flex items-center gap-1.5 min-w-0 truncate text-slate-700 dark:text-slate-200 font-medium">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: item.color }}
                              />
                              <span className="truncate">{item.title}</span>
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              {item.timeLabel}
                            </span>
                          </div>
                        ) : (
                          <div
                            key={`gcal-${item.id}`}
                            className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/70 dark:border-sky-800/70 text-xs"
                          >
                            <span className="inline-flex items-center gap-1.5 min-w-0 truncate text-sky-900 dark:text-sky-200">
                              <span className="px-1.5 py-0.2 rounded bg-sky-100 dark:bg-sky-900/70 text-[10px] font-semibold text-sky-700 dark:text-sky-300 shrink-0">
                                Google
                              </span>
                              <span className="truncate">{item.title}</span>
                            </span>
                            <span className="text-[11px] text-sky-700 dark:text-sky-300 tabular-nums shrink-0">
                              {item.timeLabel}
                            </span>
                          </div>
                        )
                      )}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Objetivo / Observações
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ex.: Fazer 30 questões no QConcursos e anotar erros..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 resize-none"
                />
              </div>

              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={completed}
                  onChange={(e) => setCompleted(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span className="text-sm text-slate-700 dark:text-slate-200">
                  Marcar esta sessão como concluída
                </span>
              </label>
            </>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
            <div>
              {editingSession && onDelete && (
                <button
                  type="button"
                  onClick={async () => {
                    await onDelete(editingSession.id);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                >
                  <Trash2 className="w-4 h-4" />
                  Excluir
                </button>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={
                  saving ||
                  subjects.length === 0 ||
                  hasHardConflict ||
                  !normalizedStart
                }
                className="px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold shadow-sm"
              >
                {saving ? 'Salvando...' : editingSession ? 'Salvar alterações' : 'Agendar'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
