import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  ActiveTab,
  AppDataSnapshot,
  AuthUser,
  Exam,
  GoogleCalendarEvent,
  GoogleCalendarState,
  QuestionBatch,
  ReviewAlertItem,
  StudySession,
  Subject,
  Subtopic,
} from '../types';
import { dataService, isSchemaMissingError, localAuthService } from '../services/dataService';
import {
  ENV_GOOGLE_CLIENT_ID,
  GoogleAuthExpiredError,
  googleCalendarService,
} from '../services/googleCalendarService';
import { isSupabaseConfigured, supabase } from '../services/supabaseClient';
import { addDaysISO, computeReviewAlerts, formatDateBR, todayISO } from '../utils/mastery';
import { createSampleData } from '../utils/sampleData';
import {
  findConflictingSessions,
  formatSessionTimeRange,
  normalizeTimeHHMM,
  ScheduleConflictError,
} from '../utils/scheduleConflicts';

interface ToastMessage {
  id: string;
  text: string;
  type: 'success' | 'error' | 'info';
}

interface QuickSchedulePayload {
  subjectId: string;
  subtopicId?: string | null;
  sessionType?: StudySession['session_type'];
  date?: string;
  notes?: string;
}

export type ExamFilterValue = 'all' | 'unassigned' | string;

interface StudyContextValue {
  user: AuthUser | null;
  authLoading: boolean;
  dataLoading: boolean;
  isSupabaseMode: boolean;
  schemaNeedsMigration: boolean;
  darkMode: boolean;
  toggleDarkMode: () => void;

  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;

  selectedExamId: ExamFilterValue;
  setSelectedExamId: (examId: ExamFilterValue) => void;

  exams: Exam[];
  subjects: Subject[];
  subtopics: Subtopic[];
  batches: QuestionBatch[];
  sessions: StudySession[];
  reviewAlerts: ReviewAlertItem[];

  // Google Calendar integration
  googleCalendar: GoogleCalendarState;
  googleEvents: GoogleCalendarEvent[];
  connectGoogleCalendar: (customClientId?: string) => Promise<void>;
  disconnectGoogleCalendar: () => void;
  refreshGoogleEvents: (anchorDate?: Date) => Promise<void>;
  ensureGoogleEventsForDate: (anchorDate: Date) => Promise<void>;
  syncAllSessionsToGoogle: () => Promise<number>;
  updateGoogleSettings: (patch: {
    clientId?: string;
    autoSyncSessions?: boolean;
    showExternalEvents?: boolean;
  }) => void;

  toast: ToastMessage | null;
  showToast: (text: string, type?: ToastMessage['type']) => void;

  // Auth actions
  signInSupabase: (email: string, password: string) => Promise<void>;
  signUpSupabase: (email: string, password: string) => Promise<{ needsConfirmation: boolean }>;
  setupLocalAccess: (email: string, password: string, loadSample: boolean) => Promise<void>;
  unlockLocalAccess: (password: string) => Promise<boolean>;
  signOut: () => Promise<void>;

  // CRUD actions
  refreshData: () => Promise<void>;
  createExam: (
    input: Pick<Exam, 'name' | 'board' | 'exam_date' | 'description' | 'color'>
  ) => Promise<Exam>;
  updateExam: (
    id: string,
    patch: Partial<Pick<Exam, 'name' | 'board' | 'exam_date' | 'description' | 'color'>>
  ) => Promise<void>;
  deleteExam: (id: string) => Promise<void>;

  createSubject: (
    input: Pick<Subject, 'exam_id' | 'name' | 'description' | 'color' | 'target_accuracy'>
  ) => Promise<Subject>;
  updateSubject: (
    id: string,
    patch: Partial<
      Pick<Subject, 'exam_id' | 'name' | 'description' | 'color' | 'target_accuracy'>
    >
  ) => Promise<void>;
  deleteSubject: (id: string) => Promise<void>;

  createSubtopic: (
    input: Pick<Subtopic, 'subject_id' | 'title' | 'notes' | 'study_status' | 'practiced_questions'>
  ) => Promise<Subtopic>;
  updateSubtopic: (
    id: string,
    patch: Partial<
      Pick<Subtopic, 'subject_id' | 'title' | 'notes' | 'study_status' | 'practiced_questions'>
    >
  ) => Promise<void>;
  deleteSubtopic: (id: string) => Promise<void>;

  createBatch: (
    input: Pick<
      QuestionBatch,
      'subtopic_id' | 'total_questions' | 'correct_answers' | 'source' | 'notes' | 'practiced_at'
    >
  ) => Promise<void>;
  deleteBatch: (id: string) => Promise<void>;

  createSession: (
    input: Pick<
      StudySession,
      | 'subject_id'
      | 'subtopic_id'
      | 'scheduled_date'
      | 'start_time'
      | 'duration_minutes'
      | 'session_type'
      | 'completed'
      | 'notes'
    >
  ) => Promise<void>;
  updateSession: (
    id: string,
    patch: Partial<
      Pick<
        StudySession,
        | 'subject_id'
        | 'subtopic_id'
        | 'scheduled_date'
        | 'start_time'
        | 'duration_minutes'
        | 'session_type'
        | 'completed'
        | 'notes'
      >
    >
  ) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;

  loadSampleData: () => Promise<void>;
  clearAllLocalData: () => Promise<void>;
  importData: (snapshot: AppDataSnapshot) => Promise<void>;

  // Cross-screen quick modal triggers
  batchModalSubtopicId: string | null;
  openBatchModal: (subtopicId: string) => void;
  closeBatchModal: () => void;

  quickSchedule: QuickSchedulePayload | null;
  openQuickSchedule: (payload: QuickSchedulePayload) => void;
  clearQuickSchedule: () => void;
}

const StudyContext = createContext<StudyContextValue | null>(null);

const THEME_KEY = 'aprovamap_theme_v1';

export function formatDatabaseError(err: unknown, fallback: string): string {
  if (err instanceof ScheduleConflictError) {
    return err.message;
  }
  if (err && typeof err === 'object') {
    const code = 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
    const message = 'message' in err ? String((err as { message?: unknown }).message ?? '') : '';

    if (code === '42501' || message.toLowerCase().includes('permission denied')) {
      return 'Permissão negada no Supabase (erro 42501). Execute os comandos GRANT do supabase/schema.sql no SQL Editor.';
    }
    if (isSchemaMissingError(err)) {
      return 'Tabela/coluna de Concursos não encontrada no Supabase. Execute o script supabase/migration_exams.sql no SQL Editor.';
    }
    if (message.toLowerCase().includes('row-level security')) {
      return 'Acesso bloqueado pelas políticas RLS do Supabase. Faça login novamente ou revise o schema.sql.';
    }
    if (message) {
      return `${fallback} (${message})`;
    }
  }
  return fallback;
}

export const StudyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  const [schemaNeedsMigration, setSchemaNeedsMigration] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [selectedExamId, setSelectedExamId] = useState<ExamFilterValue>('all');

  const [exams, setExams] = useState<Exam[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [subtopics, setSubtopics] = useState<Subtopic[]>([]);
  const [batches, setBatches] = useState<QuestionBatch[]>([]);
  const [sessions, setSessions] = useState<StudySession[]>([]);

  // Google Calendar state
  const [googleSettings, setGoogleSettings] = useState(() =>
    googleCalendarService.readSettings()
  );
  const [googleTokenState, setGoogleTokenState] = useState(() =>
    googleCalendarService.readToken()
  );
  const [googleEvents, setGoogleEvents] = useState<GoogleCalendarEvent[]>([]);
  const [googleSyncing, setGoogleSyncing] = useState(false);
  const [googleLastSyncedAt, setGoogleLastSyncedAt] = useState<string | null>(null);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const fetchedWindowsRef = useRef<{ minMs: number; maxMs: number }[]>([]);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [batchModalSubtopicId, setBatchModalSubtopicId] = useState<string | null>(null);
  const [quickSchedule, setQuickSchedule] = useState<QuickSchedulePayload | null>(null);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem(THEME_KEY, 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem(THEME_KEY, 'light');
    }
  }, [darkMode]);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => !prev);
  }, []);

  const showToast = useCallback(
    (text: string, type: ToastMessage['type'] = 'success') => {
      const id = String(Date.now());
      setToast({ id, text, type });
      window.setTimeout(() => {
        setToast((curr) => (curr?.id === id ? null : curr));
      }, 4000);
    },
    []
  );

  const googleCalendar: GoogleCalendarState = useMemo(() => {
    const now = Date.now();
    const hasToken = Boolean(googleTokenState?.accessToken);
    const expired = Boolean(googleTokenState && now >= googleTokenState.expiresAt);
    return {
      isConnected: hasToken && !expired,
      isTokenExpired: hasToken && expired,
      email: googleTokenState?.email ?? null,
      clientId: googleSettings.clientId,
      hasEnvClientId: Boolean(ENV_GOOGLE_CLIENT_ID),
      autoSyncSessions: googleSettings.autoSyncSessions,
      showExternalEvents: googleSettings.showExternalEvents,
      syncing: googleSyncing,
      lastSyncedAt: googleLastSyncedAt,
      error: googleError,
    };
  }, [googleTokenState, googleSettings, googleSyncing, googleLastSyncedAt, googleError]);

  const handleGoogleAuthExpired = useCallback(() => {
    const existing = googleCalendarService.readToken();
    if (existing) {
      const expiredToken = { ...existing, expiresAt: 0 };
      setGoogleTokenState(expiredToken);
    }
    setGoogleError('A sessão do Google expirou. Clique em Reconectar para continuar sincronizando.');
  }, []);

  const fetchGoogleWindow = useCallback(
    async (anchorDate: Date, replaceAll = false) => {
      const accessToken = googleCalendarService.getValidAccessToken();
      if (!accessToken) {
        if (googleCalendarService.readToken()) {
          handleGoogleAuthExpired();
        }
        return;
      }

      const minDate = new Date(anchorDate);
      minDate.setDate(minDate.getDate() - 60);
      minDate.setHours(0, 0, 0, 0);

      const maxDate = new Date(anchorDate);
      maxDate.setDate(maxDate.getDate() + 120);
      maxDate.setHours(23, 59, 59, 999);

      setGoogleSyncing(true);
      setGoogleError(null);
      try {
        const fetched = await googleCalendarService.listExternalEvents(
          accessToken,
          minDate,
          maxDate
        );

        setGoogleEvents((prev) => {
          if (replaceAll) {
            return fetched;
          }
          const byId = new Map<string, GoogleCalendarEvent>();
          // Remove eventos antigos dentro da mesma janela para refletir exclusões feitas no Google Calendar
          for (const ev of prev) {
            const evStart = new Date(`${ev.startDate}T00:00:00`).getTime();
            if (evStart < minDate.getTime() || evStart > maxDate.getTime()) {
              byId.set(ev.id, ev);
            }
          }
          for (const ev of fetched) {
            byId.set(ev.id, ev);
          }
          return Array.from(byId.values());
        });

        if (replaceAll) {
          fetchedWindowsRef.current = [
            { minMs: minDate.getTime(), maxMs: maxDate.getTime() },
          ];
        } else {
          fetchedWindowsRef.current.push({
            minMs: minDate.getTime(),
            maxMs: maxDate.getTime(),
          });
        }
        setGoogleLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (err instanceof GoogleAuthExpiredError) {
          handleGoogleAuthExpired();
        } else {
          const msg =
            err instanceof Error
              ? err.message
              : 'Erro ao sincronizar compromissos do Google Calendar.';
          setGoogleError(msg);
        }
      } finally {
        setGoogleSyncing(false);
      }
    },
    [handleGoogleAuthExpired]
  );

  const refreshGoogleEvents = useCallback(
    async (anchorDate: Date = new Date()) => {
      await fetchGoogleWindow(anchorDate, true);
    },
    [fetchGoogleWindow]
  );

  const ensureGoogleEventsForDate = useCallback(
    async (anchorDate: Date) => {
      const accessToken = googleCalendarService.getValidAccessToken();
      if (!accessToken) return;
      const targetMs = anchorDate.getTime();
      const marginMs = 20 * 24 * 60 * 60_000;
      const covered = fetchedWindowsRef.current.some(
        (w) => targetMs >= w.minMs + marginMs && targetMs <= w.maxMs - marginMs
      );
      if (!covered) {
        await fetchGoogleWindow(anchorDate, false);
      }
    },
    [fetchGoogleWindow]
  );

  const updateGoogleSettings = useCallback(
    (patch: {
      clientId?: string;
      autoSyncSessions?: boolean;
      showExternalEvents?: boolean;
    }) => {
      setGoogleSettings((prev) => {
        const next = {
          clientId:
            patch.clientId !== undefined ? patch.clientId.trim() : prev.clientId,
          autoSyncSessions:
            patch.autoSyncSessions !== undefined
              ? patch.autoSyncSessions
              : prev.autoSyncSessions,
          showExternalEvents:
            patch.showExternalEvents !== undefined
              ? patch.showExternalEvents
              : prev.showExternalEvents,
        };
        googleCalendarService.saveSettings(next);
        return next;
      });
    },
    []
  );

  const connectGoogleCalendar = useCallback(
    async (customClientId?: string) => {
      const resolvedClientId = (
        customClientId !== undefined ? customClientId : googleSettings.clientId
      ).trim();

      if (customClientId !== undefined) {
        updateGoogleSettings({ clientId: resolvedClientId });
      }

      setGoogleSyncing(true);
      setGoogleError(null);
      try {
        const wasExpired = Boolean(
          googleTokenState && Date.now() >= googleTokenState.expiresAt
        );
        const token = await googleCalendarService.authenticate(
          resolvedClientId,
          wasExpired ? '' : 'select_account'
        );
        setGoogleTokenState(token);
        fetchedWindowsRef.current = [];
        await fetchGoogleWindow(new Date(), true);
        showToast(
          token.email
            ? `Google Agenda vinculada (${token.email})!`
            : 'Google Agenda vinculada com sucesso!'
        );
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Não foi possível conectar ao Google Calendar.';
        setGoogleError(msg);
        showToast(msg, 'error');
        throw err;
      } finally {
        setGoogleSyncing(false);
      }
    },
    [googleSettings.clientId, googleTokenState, updateGoogleSettings, fetchGoogleWindow, showToast]
  );

  const disconnectGoogleCalendar = useCallback(() => {
    googleCalendarService.clearToken(true);
    setGoogleTokenState(null);
    setGoogleEvents([]);
    fetchedWindowsRef.current = [];
    setGoogleLastSyncedAt(null);
    setGoogleError(null);
    showToast('Google Agenda desconectada.', 'info');
  }, [showToast]);

  const getSessionMeta = useCallback(
    (session: Pick<StudySession, 'subject_id' | 'subtopic_id'>) => {
      const subject = subjects.find((s) => s.id === session.subject_id);
      const subtopic = session.subtopic_id
        ? subtopics.find((t) => t.id === session.subtopic_id)
        : undefined;
      const exam = subject?.exam_id
        ? exams.find((e) => e.id === subject.exam_id)
        : undefined;
      return { subject, subtopic, exam };
    },
    [subjects, subtopics, exams]
  );

  const pushSessionToGoogleIfEnabled = useCallback(
    async (session: StudySession) => {
      if (!googleSettings.autoSyncSessions) return;
      const accessToken = googleCalendarService.getValidAccessToken();
      if (!accessToken) return;
      try {
        await googleCalendarService.upsertStudySession(
          accessToken,
          session,
          getSessionMeta(session)
        );
      } catch (err) {
        if (err instanceof GoogleAuthExpiredError) {
          handleGoogleAuthExpired();
          showToast(
            'Sessão salva no AprovaMap, mas o login do Google expirou. Reconecte a Google Agenda.',
            'info'
          );
        } else {
          console.error(err);
        }
      }
    },
    [googleSettings.autoSyncSessions, getSessionMeta, handleGoogleAuthExpired, showToast]
  );

  const removeSessionFromGoogleIfEnabled = useCallback(
    async (sessionId: string) => {
      if (!googleSettings.autoSyncSessions) return;
      const accessToken = googleCalendarService.getValidAccessToken();
      if (!accessToken) return;
      try {
        await googleCalendarService.deleteStudySession(accessToken, sessionId);
      } catch (err) {
        if (err instanceof GoogleAuthExpiredError) {
          handleGoogleAuthExpired();
        } else {
          console.error(err);
        }
      }
    },
    [googleSettings.autoSyncSessions, handleGoogleAuthExpired]
  );

  const syncAllSessionsToGoogle = useCallback(async (): Promise<number> => {
    const accessToken = googleCalendarService.getValidAccessToken();
    if (!accessToken) {
      handleGoogleAuthExpired();
      throw new Error('Conecte sua conta do Google antes de sincronizar.');
    }

    const minDateIso = addDaysISO(todayISO(), -7);
    const toSync = sessions.filter((s) => s.scheduled_date >= minDateIso);

    setGoogleSyncing(true);
    setGoogleError(null);
    let count = 0;
    try {
      for (const ses of toSync) {
        await googleCalendarService.upsertStudySession(
          accessToken,
          ses,
          getSessionMeta(ses)
        );
        count++;
      }
      setGoogleLastSyncedAt(new Date().toISOString());
      showToast(
        count > 0
          ? `${count} ${count === 1 ? 'sessão sincronizada' : 'sessões sincronizadas'} com a Google Agenda!`
          : 'Nenhuma sessão recente ou futura para sincronizar.',
        count > 0 ? 'success' : 'info'
      );
      return count;
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) {
        handleGoogleAuthExpired();
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Erro ao sincronizar sessões com a Google Agenda.';
      setGoogleError(msg);
      showToast(msg, 'error');
      throw err;
    } finally {
      setGoogleSyncing(false);
    }
  }, [sessions, getSessionMeta, handleGoogleAuthExpired, showToast]);

  // Inicialização de autenticação
  useEffect(() => {
    let mounted = true;

    async function initAuth() {
      if (isSupabaseConfigured && supabase) {
        const { data } = await supabase.auth.getSession();
        if (!mounted) return;
        if (data.session?.user) {
          setUser({
            id: data.session.user.id,
            email: data.session.user.email ?? 'usuario@supabase',
            mode: 'supabase',
          });
        } else {
          setUser(null);
        }
        setAuthLoading(false);

        const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
          if (!mounted) return;
          if (session?.user) {
            setUser({
              id: session.user.id,
              email: session.user.email ?? 'usuario@supabase',
              mode: 'supabase',
            });
          } else {
            setUser(null);
          }
        });

        return () => {
          listener.subscription.unsubscribe();
        };
      } else {
        if (localAuthService.isUnlocked()) {
          setUser({
            id: 'local-user',
            email: localAuthService.getSavedEmail() ?? 'estudante@local',
            mode: 'local',
          });
        } else {
          setUser(null);
        }
        setAuthLoading(false);
      }
    }

    initAuth();
    return () => {
      mounted = false;
    };
  }, []);

  const refreshData = useCallback(async () => {
    if (!user) return;
    setDataLoading(true);
    try {
      const data = await dataService.loadAll(user.mode === 'supabase' ? user.id : undefined);
      setSchemaNeedsMigration(Boolean(data.schemaNeedsMigration));
      setExams(data.exams);
      setSubjects(data.subjects);
      setSubtopics(data.subtopics);
      setBatches(data.batches);
      setSessions(data.sessions);
    } catch (err) {
      console.error(err);
      if (isSchemaMissingError(err)) {
        setSchemaNeedsMigration(true);
      }
      showToast(
        formatDatabaseError(err, 'Erro ao carregar os dados. Verifique a conexão.'),
        'error'
      );
    } finally {
      setDataLoading(false);
    }
  }, [user, showToast]);

  useEffect(() => {
    if (user) {
      refreshData();
      if (googleCalendarService.getValidAccessToken()) {
        fetchGoogleWindow(new Date(), true);
      }
    } else {
      setExams([]);
      setSubjects([]);
      setSubtopics([]);
      setBatches([]);
      setSessions([]);
      setSelectedExamId('all');
      setSchemaNeedsMigration(false);
    }
  }, [user, refreshData, fetchGoogleWindow]);

  // Se o filtro de concurso selecionado deixar de existir, volta para 'all'
  useEffect(() => {
    if (selectedExamId === 'all') return;
    if (selectedExamId === 'unassigned') {
      const hasUnassigned = subjects.some((s) => !s.exam_id);
      if (!hasUnassigned) setSelectedExamId('all');
      return;
    }
    if (!exams.some((e) => e.id === selectedExamId)) {
      setSelectedExamId('all');
    }
  }, [exams, subjects, selectedExamId]);

  // Auth actions
  const signInSupabase = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error('Supabase não configurado.');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, []);

  const signUpSupabase = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error('Supabase não configurado.');
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error) throw error;
    return { needsConfirmation: !data.session };
  }, []);

  const setupLocalAccess = useCallback(
    async (email: string, password: string, loadSample: boolean) => {
      await localAuthService.setupPassword(email, password);
      if (loadSample) {
        await dataService.replaceLocalSnapshot(createSampleData());
      }
      setUser({
        id: 'local-user',
        email: email.trim() || 'estudante@local',
        mode: 'local',
      });
      showToast('Acesso local configurado com sucesso!');
    },
    [showToast]
  );

  const unlockLocalAccess = useCallback(async (password: string): Promise<boolean> => {
    const ok = await localAuthService.unlock(password);
    if (ok) {
      setUser({
        id: 'local-user',
        email: localAuthService.getSavedEmail() ?? 'estudante@local',
        mode: 'local',
      });
    }
    return ok;
  }, []);

  const signOut = useCallback(async () => {
    if (isSupabaseConfigured && supabase) {
      await supabase.auth.signOut();
    } else {
      localAuthService.lock();
    }
    setUser(null);
    setActiveTab('dashboard');
  }, []);

  // --- CRUD EXAMS ---
  const createExam = useCallback(
    async (input: Pick<Exam, 'name' | 'board' | 'exam_date' | 'description' | 'color'>) => {
      try {
        const created = await dataService.createExam(
          input,
          user?.mode === 'supabase' ? user.id : undefined
        );
        setExams((prev) => [...prev, created]);
        showToast(`Concurso "${created.name}" cadastrado!`);
        return created;
      } catch (err) {
        if (isSchemaMissingError(err)) setSchemaNeedsMigration(true);
        showToast(formatDatabaseError(err, 'Erro ao cadastrar concurso.'), 'error');
        throw err;
      }
    },
    [user, showToast]
  );

  const updateExam = useCallback(
    async (
      id: string,
      patch: Partial<Pick<Exam, 'name' | 'board' | 'exam_date' | 'description' | 'color'>>
    ) => {
      try {
        const updated = await dataService.updateExam(id, patch);
        setExams((prev) => prev.map((e) => (e.id === id ? updated : e)));
        showToast('Concurso atualizado.');
      } catch (err) {
        if (isSchemaMissingError(err)) setSchemaNeedsMigration(true);
        showToast(formatDatabaseError(err, 'Erro ao atualizar concurso.'), 'error');
        throw err;
      }
    },
    [showToast]
  );

  const deleteExam = useCallback(
    async (id: string) => {
      try {
        await dataService.deleteExam(id);
        const removedSubjectIds = new Set(
          subjects.filter((s) => s.exam_id === id).map((s) => s.id)
        );
        const removedSubtopicIds = new Set(
          subtopics.filter((t) => removedSubjectIds.has(t.subject_id)).map((t) => t.id)
        );
        const removedSessionIds = sessions
          .filter((s) => removedSubjectIds.has(s.subject_id))
          .map((s) => s.id);

        setExams((prev) => prev.filter((e) => e.id !== id));
        setSubjects((prev) => prev.filter((s) => s.exam_id !== id));
        setSubtopics((prev) => prev.filter((t) => !removedSubjectIds.has(t.subject_id)));
        setBatches((prev) => prev.filter((b) => !removedSubtopicIds.has(b.subtopic_id)));
        setSessions((prev) => prev.filter((s) => !removedSubjectIds.has(s.subject_id)));

        for (const sesId of removedSessionIds) {
          void removeSessionFromGoogleIfEnabled(sesId);
        }

        showToast('Concurso excluído.', 'info');
      } catch (err) {
        showToast(formatDatabaseError(err, 'Erro ao excluir concurso.'), 'error');
        throw err;
      }
    },
    [subjects, subtopics, sessions, removeSessionFromGoogleIfEnabled, showToast]
  );

  // --- CRUD SUBJECTS ---
  const createSubject = useCallback(
    async (
      input: Pick<Subject, 'exam_id' | 'name' | 'description' | 'color' | 'target_accuracy'>
    ) => {
      try {
        const created = await dataService.createSubject(
          input,
          user?.mode === 'supabase' ? user.id : undefined
        );
        setSubjects((prev) => [...prev, created]);
        showToast(`Matéria "${created.name}" cadastrada!`);
        return created;
      } catch (err) {
        if (isSchemaMissingError(err)) setSchemaNeedsMigration(true);
        showToast(formatDatabaseError(err, 'Erro ao cadastrar matéria.'), 'error');
        throw err;
      }
    },
    [user, showToast]
  );

  const updateSubject = useCallback(
    async (
      id: string,
      patch: Partial<
        Pick<Subject, 'exam_id' | 'name' | 'description' | 'color' | 'target_accuracy'>
      >
    ) => {
      try {
        const updated = await dataService.updateSubject(id, patch);
        setSubjects((prev) => prev.map((s) => (s.id === id ? updated : s)));
        showToast('Matéria atualizada.');
      } catch (err) {
        if (isSchemaMissingError(err)) setSchemaNeedsMigration(true);
        showToast(formatDatabaseError(err, 'Erro ao atualizar matéria.'), 'error');
        throw err;
      }
    },
    [showToast]
  );

  const deleteSubject = useCallback(
    async (id: string) => {
      try {
        await dataService.deleteSubject(id);
        const removedSubtopicIds = new Set(
          subtopics.filter((t) => t.subject_id === id).map((t) => t.id)
        );
        const removedSessionIds = sessions
          .filter((s) => s.subject_id === id)
          .map((s) => s.id);

        setSubjects((prev) => prev.filter((s) => s.id !== id));
        setSubtopics((prev) => prev.filter((t) => t.subject_id !== id));
        setBatches((prev) => prev.filter((b) => !removedSubtopicIds.has(b.subtopic_id)));
        setSessions((prev) => prev.filter((s) => s.subject_id !== id));

        for (const sesId of removedSessionIds) {
          void removeSessionFromGoogleIfEnabled(sesId);
        }

        showToast('Matéria excluída.', 'info');
      } catch (err) {
        showToast(formatDatabaseError(err, 'Erro ao excluir matéria.'), 'error');
        throw err;
      }
    },
    [subtopics, sessions, removeSessionFromGoogleIfEnabled, showToast]
  );

  const createSubtopic = useCallback(
    async (
      input: Pick<Subtopic, 'subject_id' | 'title' | 'notes' | 'study_status' | 'practiced_questions'>
    ) => {
      try {
        const created = await dataService.createSubtopic(
          input,
          user?.mode === 'supabase' ? user.id : undefined
        );
        setSubtopics((prev) => [...prev, created]);
        showToast(`Subtópico "${created.title}" adicionado!`);
        return created;
      } catch (err) {
        showToast(formatDatabaseError(err, 'Erro ao adicionar subtópico.'), 'error');
        throw err;
      }
    },
    [user, showToast]
  );

  const updateSubtopic = useCallback(
    async (
      id: string,
      patch: Partial<
        Pick<Subtopic, 'subject_id' | 'title' | 'notes' | 'study_status' | 'practiced_questions'>
      >
    ) => {
      try {
        const updated = await dataService.updateSubtopic(id, patch);
        setSubtopics((prev) => prev.map((t) => (t.id === id ? updated : t)));
      } catch (err) {
        showToast(formatDatabaseError(err, 'Erro ao atualizar subtópico.'), 'error');
        throw err;
      }
    },
    [showToast]
  );

  const deleteSubtopic = useCallback(
    async (id: string) => {
      try {
        await dataService.deleteSubtopic(id);
        setSubtopics((prev) => prev.filter((t) => t.id !== id));
        setBatches((prev) => prev.filter((b) => b.subtopic_id !== id));
        setSessions((prev) =>
          prev.map((s) => (s.subtopic_id === id ? { ...s, subtopic_id: null } : s))
        );
        showToast('Subtópico excluído.', 'info');
      } catch (err) {
        showToast(formatDatabaseError(err, 'Erro ao excluir subtópico.'), 'error');
        throw err;
      }
    },
    [showToast]
  );

  const createBatch = useCallback(
    async (
      input: Pick<
        QuestionBatch,
        'subtopic_id' | 'total_questions' | 'correct_answers' | 'source' | 'notes' | 'practiced_at'
      >
    ) => {
      try {
        const created = await dataService.createBatch(
          input,
          user?.mode === 'supabase' ? user.id : undefined
        );
        setBatches((prev) => [created, ...prev]);
        setSubtopics((prev) =>
          prev.map((t) =>
            t.id === input.subtopic_id ? { ...t, practiced_questions: true } : t
          )
        );
        const pct = Math.round((input.correct_answers / input.total_questions) * 100);
        showToast(`Bateria registrada: ${input.correct_answers}/${input.total_questions} (${pct}%)!`);
      } catch (err) {
        showToast(formatDatabaseError(err, 'Erro ao registrar bateria.'), 'error');
        throw err;
      }
    },
    [user, showToast]
  );

  const deleteBatch = useCallback(
    async (id: string) => {
      try {
        await dataService.deleteBatch(id);
        setBatches((prev) => prev.filter((b) => b.id !== id));
        showToast('Bateria removida do histórico.', 'info');
      } catch (err) {
        showToast(formatDatabaseError(err, 'Erro ao remover bateria.'), 'error');
        throw err;
      }
    },
    [showToast]
  );

  // --- STUDY SESSIONS (com trava de conflito + sync Google Calendar) ---
  const createSession = useCallback(
    async (
      input: Pick<
        StudySession,
        | 'subject_id'
        | 'subtopic_id'
        | 'scheduled_date'
        | 'start_time'
        | 'duration_minutes'
        | 'session_type'
        | 'completed'
        | 'notes'
      >
    ) => {
      const normTime = normalizeTimeHHMM(input.start_time);
      if (!normTime) {
        const err = new ScheduleConflictError(
          'Informe o horário de início da sessão de estudo.'
        );
        showToast(err.message, 'error');
        throw err;
      }

      const conflicts = findConflictingSessions(
        {
          scheduled_date: input.scheduled_date,
          start_time: normTime,
          duration_minutes: input.duration_minutes,
        },
        sessions
      );

      if (conflicts.length > 0) {
        const first = conflicts[0];
        const conflictSubject =
          subjects.find((s) => s.id === first.subject_id)?.name ?? 'Outra atividade';
        const range = formatSessionTimeRange(first.start_time, first.duration_minutes);
        const err = new ScheduleConflictError(
          `Conflito de horário: "${conflictSubject}" já está agendada das ${range} em ${formatDateBR(first.scheduled_date)}.`
        );
        showToast(err.message, 'error');
        throw err;
      }

      try {
        const created = await dataService.createSession(
          { ...input, start_time: normTime },
          user?.mode === 'supabase' ? user.id : undefined
        );
        setSessions((prev) => [...prev, created]);
        showToast('Sessão agendada no calendário!');
        void pushSessionToGoogleIfEnabled(created);
      } catch (err) {
        showToast(formatDatabaseError(err, 'Erro ao agendar sessão.'), 'error');
        throw err;
      }
    },
    [user, sessions, subjects, pushSessionToGoogleIfEnabled, showToast]
  );

  const updateSession = useCallback(
    async (
      id: string,
      patch: Partial<
        Pick<
          StudySession,
          | 'subject_id'
          | 'subtopic_id'
          | 'scheduled_date'
          | 'start_time'
          | 'duration_minutes'
          | 'session_type'
          | 'completed'
          | 'notes'
        >
      >
    ) => {
      const existing = sessions.find((s) => s.id === id);
      const touchesSchedule =
        patch.scheduled_date !== undefined ||
        patch.start_time !== undefined ||
        patch.duration_minutes !== undefined;

      let normalizedPatch = { ...patch };

      if (existing && touchesSchedule) {
        const nextDate = patch.scheduled_date ?? existing.scheduled_date;
        const nextTime = normalizeTimeHHMM(
          patch.start_time !== undefined ? patch.start_time : existing.start_time
        );
        const nextDuration = patch.duration_minutes ?? existing.duration_minutes;

        if (!nextTime) {
          const err = new ScheduleConflictError(
            'Defina um horário de início na sessão antes de reagendá-la.'
          );
          showToast(err.message, 'error');
          throw err;
        }

        const conflicts = findConflictingSessions(
          {
            id,
            scheduled_date: nextDate,
            start_time: nextTime,
            duration_minutes: nextDuration,
          },
          sessions
        );

        if (conflicts.length > 0) {
          const first = conflicts[0];
          const conflictSubject =
            subjects.find((s) => s.id === first.subject_id)?.name ?? 'Outra atividade';
          const range = formatSessionTimeRange(first.start_time, first.duration_minutes);
          const err = new ScheduleConflictError(
            `Conflito em ${formatDateBR(nextDate)}: "${conflictSubject}" já ocupa ${range}.`
          );
          showToast(err.message, 'error');
          throw err;
        }

        if (patch.start_time !== undefined) {
          normalizedPatch = { ...normalizedPatch, start_time: nextTime };
        }
      }

      try {
        const updated = await dataService.updateSession(id, normalizedPatch);
        setSessions((prev) => prev.map((s) => (s.id === id ? updated : s)));
        void pushSessionToGoogleIfEnabled(updated);
      } catch (err) {
        showToast(formatDatabaseError(err, 'Erro ao atualizar sessão.'), 'error');
        throw err;
      }
    },
    [sessions, subjects, pushSessionToGoogleIfEnabled, showToast]
  );

  const deleteSession = useCallback(
    async (id: string) => {
      try {
        await dataService.deleteSession(id);
        setSessions((prev) => prev.filter((s) => s.id !== id));
        showToast('Sessão removida do calendário.', 'info');
        void removeSessionFromGoogleIfEnabled(id);
      } catch (err) {
        showToast(formatDatabaseError(err, 'Erro ao remover sessão.'), 'error');
        throw err;
      }
    },
    [removeSessionFromGoogleIfEnabled, showToast]
  );

  const loadSampleData = useCallback(async () => {
    try {
      const sample = createSampleData();
      await dataService.importSnapshot(sample, user?.mode === 'supabase' ? user.id : undefined);
      await refreshData();
      showToast('Dados de exemplo carregados com sucesso!');
    } catch (err) {
      if (isSchemaMissingError(err)) setSchemaNeedsMigration(true);
      showToast(formatDatabaseError(err, 'Erro ao carregar dados de exemplo.'), 'error');
    }
  }, [user, refreshData, showToast]);

  const clearAllLocalData = useCallback(async () => {
    if (isSupabaseConfigured) return;
    await dataService.replaceLocalSnapshot({
      exams: [],
      subjects: [],
      subtopics: [],
      batches: [],
      sessions: [],
    });
    await refreshData();
    showToast('Dados locais limpos.', 'info');
  }, [refreshData, showToast]);

  const importData = useCallback(
    async (snapshot: AppDataSnapshot) => {
      try {
        await dataService.importSnapshot(snapshot, user?.mode === 'supabase' ? user.id : undefined);
        await refreshData();
        showToast('Backup importado com sucesso!');
      } catch (err) {
        if (isSchemaMissingError(err)) setSchemaNeedsMigration(true);
        showToast(formatDatabaseError(err, 'Erro ao importar backup.'), 'error');
      }
    },
    [user, refreshData, showToast]
  );

  const reviewAlerts = useMemo(
    () => computeReviewAlerts(subjects, subtopics, batches, exams),
    [subjects, subtopics, batches, exams]
  );

  const openBatchModal = useCallback((subtopicId: string) => {
    setBatchModalSubtopicId(subtopicId);
  }, []);

  const closeBatchModal = useCallback(() => {
    setBatchModalSubtopicId(null);
  }, []);

  const openQuickSchedule = useCallback((payload: QuickSchedulePayload) => {
    setQuickSchedule(payload);
    setActiveTab('calendar');
  }, []);

  const clearQuickSchedule = useCallback(() => {
    setQuickSchedule(null);
  }, []);

  const value: StudyContextValue = {
    user,
    authLoading,
    dataLoading,
    isSupabaseMode: isSupabaseConfigured,
    schemaNeedsMigration,
    darkMode,
    toggleDarkMode,
    activeTab,
    setActiveTab,
    selectedExamId,
    setSelectedExamId,
    exams,
    subjects,
    subtopics,
    batches,
    sessions,
    reviewAlerts,
    googleCalendar,
    googleEvents,
    connectGoogleCalendar,
    disconnectGoogleCalendar,
    refreshGoogleEvents,
    ensureGoogleEventsForDate,
    syncAllSessionsToGoogle,
    updateGoogleSettings,
    toast,
    showToast,
    signInSupabase,
    signUpSupabase,
    setupLocalAccess,
    unlockLocalAccess,
    signOut,
    refreshData,
    createExam,
    updateExam,
    deleteExam,
    createSubject,
    updateSubject,
    deleteSubject,
    createSubtopic,
    updateSubtopic,
    deleteSubtopic,
    createBatch,
    deleteBatch,
    createSession,
    updateSession,
    deleteSession,
    loadSampleData,
    clearAllLocalData,
    importData,
    batchModalSubtopicId,
    openBatchModal,
    closeBatchModal,
    quickSchedule,
    openQuickSchedule,
    clearQuickSchedule,
  };

  return <StudyContext.Provider value={value}>{children}</StudyContext.Provider>;
};

export function useStudy(): StudyContextValue {
  const ctx = useContext(StudyContext);
  if (!ctx) throw new Error('useStudy deve ser usado dentro de StudyProvider.');
  return ctx;
}
