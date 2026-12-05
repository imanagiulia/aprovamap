import React, { useEffect, useMemo, useState } from 'react';
import {
  addMonths,
  addWeeks,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  startOfMonth,
  startOfWeek,
  subMonths,
  subWeeks,
} from 'date-fns';
import { ptBR } from 'date-fns/locale';
import {
  AlertTriangle,
  CalendarCheck2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  ExternalLink,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useStudy } from '../context/StudyContext';
import type { GoogleCalendarEvent, SessionType, StudySession } from '../types';
import { addDaysISO, SESSION_TYPE_META, todayISO } from '../utils/mastery';
import {
  computeEndTimeHHMM,
  findConflictingGoogleEvents,
  normalizeTimeHHMM,
} from '../utils/scheduleConflicts';
import { SessionModal } from '../components/SessionModal';
import { GoogleCalendarModal } from '../components/GoogleCalendarModal';

type CalendarView = 'month' | 'week';

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export const CalendarPage: React.FC = () => {
  const {
    exams,
    subjects,
    subtopics,
    sessions,
    selectedExamId,
    setSelectedExamId,
    createSession,
    updateSession,
    deleteSession,
    googleCalendar,
    googleEvents,
    connectGoogleCalendar,
    refreshGoogleEvents,
    ensureGoogleEventsForDate,
    quickSchedule,
    clearQuickSchedule,
    showToast,
  } = useStudy();

  const [view, setView] = useState<CalendarView>('month');
  const [cursorDate, setCursorDate] = useState<Date>(() => new Date());
  const [subjectFilter, setSubjectFilter] = useState<string>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [googleModalOpen, setGoogleModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<StudySession | null>(null);
  const [modalDefaultDate, setModalDefaultDate] = useState<string>(todayISO());
  const [modalDefaultSubjectId, setModalDefaultSubjectId] = useState<string | undefined>(
    undefined
  );
  const [modalDefaultSubtopicId, setModalDefaultSubtopicId] = useState<string | null | undefined>(
    undefined
  );
  const [modalDefaultType, setModalDefaultType] = useState<SessionType | undefined>(undefined);
  const [modalDefaultNotes, setModalDefaultNotes] = useState<string | undefined>(undefined);

  const [draggedSessionId, setDraggedSessionId] = useState<string | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);

  const today = todayISO();

  useEffect(() => {
    if (googleCalendar.isConnected) {
      void ensureGoogleEventsForDate(cursorDate);
    }
  }, [cursorDate, googleCalendar.isConnected, ensureGoogleEventsForDate]);

  const examMap = useMemo(() => new Map(exams.map((e) => [e.id, e])), [exams]);
  const hasUnassigned = useMemo(
    () => subjects.some((s) => !s.exam_id || !examMap.has(s.exam_id)),
    [subjects, examMap]
  );

  const visibleSubjects = useMemo(() => {
    if (selectedExamId === 'all') return subjects;
    if (selectedExamId === 'unassigned') {
      return subjects.filter((s) => !s.exam_id || !examMap.has(s.exam_id));
    }
    return subjects.filter((s) => s.exam_id === selectedExamId);
  }, [subjects, selectedExamId, examMap]);

  const visibleSubjectIds = useMemo(
    () => new Set(visibleSubjects.map((s) => s.id)),
    [visibleSubjects]
  );

  // Se a matéria selecionada não pertencer ao concurso filtrado, reseta para 'all'
  useEffect(() => {
    if (subjectFilter !== 'all' && !visibleSubjectIds.has(subjectFilter)) {
      setSubjectFilter('all');
    }
  }, [subjectFilter, visibleSubjectIds]);

  // Abre modal automaticamente quando vem de um alerta de revisão ou atalho de matéria
  useEffect(() => {
    if (quickSchedule) {
      setEditingSession(null);
      setModalDefaultDate(quickSchedule.date || todayISO());
      setModalDefaultSubjectId(quickSchedule.subjectId);
      setModalDefaultSubtopicId(quickSchedule.subtopicId ?? null);
      setModalDefaultType(quickSchedule.sessionType ?? 'review');
      setModalDefaultNotes(quickSchedule.notes ?? '');
      setModalOpen(true);
      clearQuickSchedule();
    }
  }, [quickSchedule, clearQuickSchedule]);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const subtopicMap = useMemo(() => new Map(subtopics.map((t) => [t.id, t])), [subtopics]);

  const groupedFilterOptions = useMemo(() => {
    if (selectedExamId !== 'all' || exams.length === 0) return null;
    const examIds = new Set(exams.map((e) => e.id));
    const groups = exams
      .map((exam) => ({
        label: exam.name,
        items: subjects.filter((s) => s.exam_id === exam.id),
      }))
      .filter((g) => g.items.length > 0);
    const unassigned = subjects.filter((s) => !s.exam_id || !examIds.has(s.exam_id));
    if (unassigned.length > 0) {
      groups.push({ label: 'Sem concurso', items: unassigned });
    }
    return groups;
  }, [selectedExamId, exams, subjects]);

  const days = useMemo(() => {
    if (view === 'month') {
      const start = startOfWeek(startOfMonth(cursorDate), { weekStartsOn: 0 });
      const end = endOfWeek(endOfMonth(cursorDate), { weekStartsOn: 0 });
      return eachDayOfInterval({ start, end });
    }
    const start = startOfWeek(cursorDate, { weekStartsOn: 0 });
    const end = endOfWeek(cursorDate, { weekStartsOn: 0 });
    return eachDayOfInterval({ start, end });
  }, [cursorDate, view]);

  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      if (!visibleSubjectIds.has(s.subject_id)) return false;
      if (subjectFilter !== 'all' && s.subject_id !== subjectFilter) return false;
      return true;
    });
  }, [sessions, visibleSubjectIds, subjectFilter]);

  const sessionsByDate = useMemo(() => {
    const map = new Map<string, StudySession[]>();

    for (const ses of filteredSessions) {
      const list = map.get(ses.scheduled_date) ?? [];
      list.push(ses);
      map.set(ses.scheduled_date, list);
    }

    for (const list of map.values()) {
      list.sort((a, b) =>
        (normalizeTimeHHMM(a.start_time) || '99:99').localeCompare(
          normalizeTimeHHMM(b.start_time) || '99:99'
        )
      );
    }

    return map;
  }, [filteredSessions]);

  const googleEventsByDate = useMemo(() => {
    const map = new Map<string, GoogleCalendarEvent[]>();
    if (!googleCalendar.isConnected || !googleCalendar.showExternalEvents) {
      return map;
    }

    for (const ev of googleEvents) {
      let current = ev.startDate;
      let guard = 0;
      while (current <= ev.endDate && guard < 60) {
        const list = map.get(current) ?? [];
        list.push(ev);
        map.set(current, list);
        current = addDaysISO(current, 1);
        guard++;
      }
    }

    return map;
  }, [googleCalendar.isConnected, googleCalendar.showExternalEvents, googleEvents]);

  const periodSummary = useMemo(() => {
    const dateSet = new Set(days.map((d) => format(d, 'yyyy-MM-dd')));
    const inPeriod = filteredSessions.filter((s) => dateSet.has(s.scheduled_date));
    const totalMinutes = inPeriod.reduce((acc, s) => acc + s.duration_minutes, 0);
    const completedCount = inPeriod.filter((s) => s.completed).length;
    return {
      totalSessions: inPeriod.length,
      completedCount,
      totalHours: Math.round((totalMinutes / 60) * 10) / 10,
    };
  }, [days, filteredSessions]);

  const handlePrev = () => {
    setCursorDate((prev) => (view === 'month' ? subMonths(prev, 1) : subWeeks(prev, 1)));
  };

  const handleNext = () => {
    setCursorDate((prev) => (view === 'month' ? addMonths(prev, 1) : addWeeks(prev, 1)));
  };

  const handleOpenNewForDate = (dateIso: string) => {
    setEditingSession(null);
    setModalDefaultDate(dateIso);
    setModalDefaultSubjectId(
      subjectFilter !== 'all'
        ? subjectFilter
        : visibleSubjects[0]?.id ?? subjects[0]?.id
    );
    setModalDefaultSubtopicId(null);
    setModalDefaultType('theory');
    setModalDefaultNotes('');
    setModalOpen(true);
  };

  const handleOpenEdit = (session: StudySession) => {
    setEditingSession(session);
    setModalOpen(true);
  };

  const handleToggleCompleted = async (e: React.MouseEvent, session: StudySession) => {
    e.stopPropagation();
    await updateSession(session.id, { completed: !session.completed });
    showToast(
      !session.completed ? 'Sessão marcada como concluída!' : 'Sessão marcada como pendente.',
      'info'
    );
  };

  const handleDropOnDate = async (targetDateIso: string) => {
    setDragOverDate(null);
    if (!draggedSessionId) return;
    const session = sessions.find((s) => s.id === draggedSessionId);
    setDraggedSessionId(null);
    if (!session || session.scheduled_date === targetDateIso) return;

    const normTime = normalizeTimeHHMM(session.start_time);
    if (!normTime) {
      setEditingSession({ ...session, scheduled_date: targetDateIso });
      setModalOpen(true);
      showToast('Defina um horário para mover esta sessão.', 'info');
      return;
    }

    try {
      await updateSession(session.id, { scheduled_date: targetDateIso });

      const gConflicts = googleCalendar.isConnected
        ? findConflictingGoogleEvents(
            {
              scheduled_date: targetDateIso,
              start_time: normTime,
              duration_minutes: session.duration_minutes,
            },
            googleEvents
          )
        : [];

      const formattedDate = targetDateIso.split('-').reverse().join('/');
      if (gConflicts.length > 0) {
        showToast(
          `Sessão movida para ${formattedDate} (aviso: coincide com "${gConflicts[0].summary}" na Google Agenda).`,
          'info'
        );
      } else {
        showToast(`Sessão movida para ${formattedDate}.`, 'info');
      }
    } catch {
      // erro de conflito já exibido em toast pelo StudyContext
    }
  };

  const headerTitle =
    view === 'month'
      ? format(cursorDate, "MMMM 'de' yyyy", { locale: ptBR })
      : `Semana de ${format(days[0], 'dd/MM', { locale: ptBR })} a ${format(
          days[days.length - 1],
          'dd/MM/yyyy',
          { locale: ptBR }
        )}`;

  const modalSubjects = editingSession
    ? subjects
    : visibleSubjects.length > 0
      ? visibleSubjects
      : subjects;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Calendário
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          {googleCalendar.isConnected ? (
            <div className="inline-flex items-center rounded-lg border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/30 overflow-hidden">
              <button
                type="button"
                onClick={() => setGoogleModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 transition-colors"
                title={
                  googleCalendar.email
                    ? `Google Agenda conectada (${googleCalendar.email})`
                    : 'Configurar Google Agenda'
                }
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>Google Agenda</span>
              </button>
              <button
                type="button"
                disabled={googleCalendar.syncing}
                onClick={() => refreshGoogleEvents(cursorDate)}
                className="px-2.5 py-2 border-l border-emerald-200 dark:border-emerald-800/80 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 disabled:opacity-50"
                title="Atualizar compromissos do Google Calendar"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${googleCalendar.syncing ? 'animate-spin' : ''}`}
                />
              </button>
            </div>
          ) : googleCalendar.isTokenExpired ? (
            <button
              type="button"
              onClick={async () => {
                if (googleCalendar.clientId) {
                  try {
                    await connectGoogleCalendar();
                  } catch {
                    setGoogleModalOpen(true);
                  }
                } else {
                  setGoogleModalOpen(true);
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100/80 text-amber-800 dark:text-amber-200 text-xs sm:text-sm font-medium transition-colors"
            >
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              Reconectar Google Agenda
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setGoogleModalOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium transition-colors"
            >
              <CalendarCheck2 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              Vincular Google Agenda
            </button>
          )}

          <button
            onClick={() => handleOpenNewForDate(today)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-medium transition-colors"
          >
            <Plus className="w-4 h-4" />
            Agendar estudo
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* Date Navigation */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={handlePrev}
            className="p-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            aria-label="Período anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={() => setCursorDate(new Date())}
            className="px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Hoje
          </button>
          <button
            onClick={handleNext}
            className="p-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            aria-label="Próximo período"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <h3 className="text-sm sm:text-base font-semibold capitalize text-slate-900 dark:text-white ml-2">
            {headerTitle}
          </h3>
        </div>

        {/* Right Controls: Summary + Exam & Subject filters + View switcher */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden sm:flex items-center gap-2.5 px-3 py-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>
              <strong className="font-semibold text-slate-700 dark:text-slate-200">
                {periodSummary.completedCount}
              </strong>
              /{periodSummary.totalSessions} concluídas
            </span>
            <span className="text-slate-300 dark:text-slate-700">•</span>
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              {periodSummary.totalHours}h
            </span>
          </div>

          {exams.length > 0 && (
            <select
              value={selectedExamId}
              onChange={(e) => setSelectedExamId(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
            >
              <option value="all">Todos os concursos</option>
              {exams.map((exam) => (
                <option key={exam.id} value={exam.id}>
                  {exam.name}
                </option>
              ))}
              {hasUnassigned && <option value="unassigned">Sem concurso</option>}
            </select>
          )}

          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
          >
            <option value="all">Todas as matérias</option>
            {groupedFilterOptions
              ? groupedFilterOptions.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.items.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                ))
              : visibleSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
          </select>

          <div className="inline-flex p-0.5 rounded-lg bg-slate-200/60 dark:bg-slate-800">
            <button
              onClick={() => setView('month')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                view === 'month'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Mensal
            </button>
            <button
              onClick={() => setView('week')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                view === 'week'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Semanal
            </button>
          </div>
        </div>
      </div>

      {/* Calendar Grid */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800/80 overflow-hidden">
        <div className="overflow-x-auto">
          <div className="min-w-[740px]">
            {/* Weekday headers */}
            <div className="grid grid-cols-7 border-b border-slate-100 dark:border-slate-800">
              {WEEKDAYS.map((wd) => (
                <div
                  key={wd}
                  className="py-2.5 px-3 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500"
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* Day cells */}
            <div className="grid grid-cols-7 divide-x divide-y divide-slate-100 dark:divide-slate-800/80">
              {days.map((day) => {
                const dateIso = format(day, 'yyyy-MM-dd');
                const daySessions = sessionsByDate.get(dateIso) ?? [];
                const dayGoogleEvents = googleEventsByDate.get(dateIso) ?? [];
                const allDayGoogle = dayGoogleEvents.filter((ev) => ev.isAllDay);
                const timedGoogle = dayGoogleEvents.filter((ev) => !ev.isAllDay);

                type TimelineEntry =
                  | { kind: 'session'; sortTime: string; session: StudySession }
                  | { kind: 'google'; sortTime: string; event: GoogleCalendarEvent };

                const timeline: TimelineEntry[] = [
                  ...daySessions.map((session) => ({
                    kind: 'session' as const,
                    sortTime: normalizeTimeHHMM(session.start_time) || '99:99',
                    session,
                  })),
                  ...timedGoogle.map((event) => ({
                    kind: 'google' as const,
                    sortTime: event.startTime || '99:98',
                    event,
                  })),
                ].sort((a, b) => a.sortTime.localeCompare(b.sortTime));

                const isToday = dateIso === today;
                const inCurrentMonth = view === 'week' || isSameMonth(day, cursorDate);
                const isDropTarget = dragOverDate === dateIso;

                return (
                  <div
                    key={dateIso}
                    onClick={() => handleOpenNewForDate(dateIso)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverDate !== dateIso) setDragOverDate(dateIso);
                    }}
                    onDragLeave={() => {
                      if (dragOverDate === dateIso) setDragOverDate(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleDropOnDate(dateIso);
                    }}
                    className={`group cursor-pointer p-2 transition-colors flex flex-col ${
                      view === 'week' ? 'min-h-[300px]' : 'min-h-[120px]'
                    } ${
                      !inCurrentMonth
                        ? 'bg-slate-50/60 dark:bg-slate-950/40 text-slate-400'
                        : 'bg-white dark:bg-slate-900'
                    } ${
                      isDropTarget
                        ? 'ring-2 ring-inset ring-brand-500 bg-brand-50/40 dark:bg-brand-950/30'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/25'
                    }`}
                  >
                    {/* Cell header */}
                    <div className="flex items-center justify-between mb-1.5">
                      <span
                        className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-semibold tabular-nums ${
                          isToday
                            ? 'bg-brand-600 text-white'
                            : inCurrentMonth
                              ? 'text-slate-700 dark:text-slate-200'
                              : 'text-slate-400 dark:text-slate-600'
                        }`}
                      >
                        {format(day, 'd')}
                      </span>

                      <span className="opacity-0 group-hover:opacity-100 transition-opacity text-brand-500">
                        <Plus className="w-3.5 h-3.5" />
                      </span>
                    </div>

                    {/* All-day Google events + Unified Timeline */}
                    <div className="space-y-1 flex-1">
                      {allDayGoogle.map((ev) => (
                        <div
                          key={`gcal-all-${ev.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (ev.htmlLink) {
                              window.open(ev.htmlLink, '_blank', 'noopener,noreferrer');
                            }
                          }}
                          title={`Google Agenda (Dia todo): ${ev.summary}`}
                          className="rounded-md px-2 py-1 bg-sky-50/80 dark:bg-sky-950/35 border border-dashed border-sky-200 dark:border-sky-800/70 text-[10px] font-medium text-sky-800 dark:text-sky-200 truncate flex items-center justify-between gap-1 hover:bg-sky-100/70 dark:hover:bg-sky-900/40"
                        >
                          <span className="truncate">📅 {ev.summary}</span>
                          {ev.htmlLink && (
                            <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-60" />
                          )}
                        </div>
                      ))}

                      {timeline.map((entry) => {
                        if (entry.kind === 'google') {
                          const ev = entry.event;
                          return (
                            <div
                              key={`gcal-${ev.id}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (ev.htmlLink) {
                                  window.open(ev.htmlLink, '_blank', 'noopener,noreferrer');
                                }
                              }}
                              title={`Compromisso Google Agenda: ${ev.summary}${
                                ev.location ? ` • ${ev.location}` : ''
                              }`}
                              className="rounded-md px-2 py-1.5 bg-sky-50/70 dark:bg-sky-950/25 border border-dashed border-sky-200/90 dark:border-sky-800/70 text-left hover:bg-sky-100/60 dark:hover:bg-sky-900/35 transition-colors"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[11px] font-medium text-sky-900 dark:text-sky-200 truncate">
                                  {ev.summary}
                                </span>
                                <span className="text-[9px] font-semibold uppercase tracking-wide px-1 py-0.2 rounded bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300 shrink-0">
                                  Google
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-1 mt-0.5 text-[10px] text-sky-700/85 dark:text-sky-300/80 tabular-nums">
                                <span>
                                  {ev.startTime}
                                  {ev.endTime ? `–${ev.endTime}` : ''}
                                </span>
                                {ev.htmlLink && (
                                  <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                                )}
                              </div>
                            </div>
                          );
                        }

                        const ses = entry.session;
                        const subject = subjectMap.get(ses.subject_id);
                        const exam = subject?.exam_id
                          ? examMap.get(subject.exam_id)
                          : undefined;
                        const subtopic = ses.subtopic_id
                          ? subtopicMap.get(ses.subtopic_id)
                          : undefined;
                        const color = subject?.color ?? '#4F46E5';
                        const typeMeta = SESSION_TYPE_META[ses.session_type];
                        const normStart = normalizeTimeHHMM(ses.start_time);
                        const endStr = normStart
                          ? computeEndTimeHHMM(normStart, ses.duration_minutes)
                          : '';

                        const overlappingGoogle =
                          googleCalendar.isConnected && normStart
                            ? findConflictingGoogleEvents(
                                {
                                  scheduled_date: ses.scheduled_date,
                                  start_time: normStart,
                                  duration_minutes: ses.duration_minutes,
                                },
                                googleEvents
                              )
                            : [];

                        return (
                          <div
                            key={ses.id}
                            draggable
                            onDragStart={(e) => {
                              e.stopPropagation();
                              setDraggedSessionId(ses.id);
                            }}
                            onDragEnd={() => {
                              setDraggedSessionId(null);
                              setDragOverDate(null);
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenEdit(ses);
                            }}
                            title={
                              overlappingGoogle.length > 0
                                ? `Aviso: coincide com "${overlappingGoogle[0].summary}" na Google Agenda`
                                : exam
                                  ? `${exam.name} • ${subject?.name ?? 'Matéria'}`
                                  : subject?.name
                            }
                            className={`rounded-md px-2 py-1.5 border text-left transition-colors cursor-grab active:cursor-grabbing ${
                              ses.completed
                                ? 'bg-slate-50 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800 opacity-65'
                                : overlappingGoogle.length > 0
                                  ? 'bg-amber-50/40 dark:bg-amber-950/20 border-amber-300/90 dark:border-amber-700/80 hover:border-amber-400'
                                  : 'bg-white dark:bg-slate-800/80 border-slate-200/80 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600'
                            }`}
                            style={{ borderLeftWidth: '3px', borderLeftColor: color }}
                          >
                            <div className="flex items-start justify-between gap-1">
                              <div className="min-w-0 flex-1">
                                {selectedExamId === 'all' && exams.length > 1 && exam && (
                                  <span className="block text-[9px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500 truncate">
                                    {exam.name}
                                  </span>
                                )}
                                <span
                                  className={`block text-[11px] font-semibold truncate ${
                                    ses.completed
                                      ? 'line-through text-slate-400'
                                      : 'text-slate-800 dark:text-slate-100'
                                  }`}
                                >
                                  {subject?.name ?? 'Matéria'}
                                </span>
                                {subtopic && (
                                  <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                    {subtopic.title}
                                  </p>
                                )}
                              </div>

                              <div className="flex items-center gap-1 shrink-0 mt-0.5">
                                {overlappingGoogle.length > 0 && !ses.completed && (
                                  <AlertTriangle
                                    className="w-3 h-3 text-amber-500"
                                    aria-label="Coincide com compromisso da Google Agenda"
                                  />
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => handleToggleCompleted(e, ses)}
                                  className="text-slate-300 hover:text-emerald-600"
                                  title={ses.completed ? 'Desmarcar' : 'Concluir sessão'}
                                >
                                  {ses.completed ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                                  ) : (
                                    <Circle className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-1 mt-1 text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                              <span>
                                {normStart
                                  ? `${normStart}${endStr ? `–${endStr}` : ''}`
                                  : `${ses.duration_minutes}m`}
                              </span>
                              <span>{typeMeta.shortLabel}</span>
                            </div>

                            {view === 'week' && ses.notes && (
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 border-t border-slate-100 dark:border-slate-700 pt-1">
                                {ses.notes}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Session Modal */}
      <SessionModal
        isOpen={modalOpen}
        subjects={modalSubjects}
        subtopics={subtopics}
        editingSession={editingSession}
        defaultDate={modalDefaultDate}
        defaultSubjectId={modalDefaultSubjectId}
        defaultSubtopicId={modalDefaultSubtopicId}
        defaultSessionType={modalDefaultType}
        defaultNotes={modalDefaultNotes}
        onClose={() => setModalOpen(false)}
        onSave={async (input) => {
          if (editingSession) {
            await updateSession(editingSession.id, input);
            showToast('Sessão atualizada.');
          } else {
            await createSession(input);
          }
        }}
        onDelete={deleteSession}
      />

      {/* Google Calendar Modal */}
      <GoogleCalendarModal
        isOpen={googleModalOpen}
        onClose={() => setGoogleModalOpen(false)}
      />
    </div>
  );
};
