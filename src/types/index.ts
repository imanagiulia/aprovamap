export type StudyStatus = 'not_started' | 'in_progress' | 'reviewing' | 'completed';

export type SessionType = 'theory' | 'questions' | 'review' | 'exam';

export type MasteryLevel = 'unrated' | 'critical' | 'basic' | 'good' | 'mastered';

export type ActiveTab = 'dashboard' | 'subjects' | 'calendar' | 'reviews' | 'settings';

export interface Exam {
  id: string;
  name: string;
  board: string;
  exam_date: string; // YYYY-MM-DD or ''
  description: string;
  color: string;
  created_at: string;
  updated_at: string;
}

export interface Subject {
  id: string;
  exam_id: string | null;
  name: string;
  description: string;
  color: string;
  target_accuracy: number;
  created_at: string;
  updated_at: string;
}

export interface Subtopic {
  id: string;
  subject_id: string;
  title: string;
  notes: string;
  study_status: StudyStatus;
  practiced_questions: boolean;
  created_at: string;
  updated_at: string;
}

export interface QuestionBatch {
  id: string;
  subtopic_id: string;
  total_questions: number;
  correct_answers: number;
  source: string;
  notes: string;
  practiced_at: string; // YYYY-MM-DD
  created_at: string;
}

export interface StudySession {
  id: string;
  subject_id: string;
  subtopic_id: string | null;
  scheduled_date: string; // YYYY-MM-DD
  start_time: string; // HH:mm or ''
  duration_minutes: number;
  session_type: SessionType;
  completed: boolean;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface SubtopicStats {
  totalQuestions: number;
  correctAnswers: number;
  accuracy: number | null; // 0-100 or null when no questions
  mastery: MasteryLevel;
  batchCount: number;
  lastPracticedAt: string | null;
}

export interface SubjectStats {
  subtopicCount: number;
  practicedSubtopicCount: number;
  completedSubtopicCount: number;
  totalQuestions: number;
  correctAnswers: number;
  accuracy: number | null;
  mastery: MasteryLevel;
  criticalCount: number;
  basicCount: number;
}

export interface ExamStats {
  subjectCount: number;
  subtopicCount: number;
  completedSubtopicCount: number;
  totalQuestions: number;
  correctAnswers: number;
  accuracy: number | null;
  mastery: MasteryLevel;
}

export interface ReviewAlertItem {
  subtopic: Subtopic;
  subject: Subject;
  exam: Exam | null;
  stats: SubtopicStats;
  priority: 'high' | 'medium' | 'unpracticed';
  reason: string;
}

export interface AppDataSnapshot {
  exams: Exam[];
  subjects: Subject[];
  subtopics: Subtopic[];
  batches: QuestionBatch[];
  sessions: StudySession[];
}

export interface AuthUser {
  id: string;
  email: string;
  mode: 'supabase' | 'local';
}

export interface GoogleCalendarEvent {
  id: string;
  summary: string;
  description: string;
  location: string;
  htmlLink: string;
  startDate: string; // YYYY-MM-DD (local)
  endDate: string; // YYYY-MM-DD (inclusive local)
  startTime: string; // HH:mm or '' when isAllDay
  endTime: string; // HH:mm or '' when isAllDay
  startTimestamp: number | null; // epoch ms for timed events
  endTimestamp: number | null; // epoch ms for timed events
  isAllDay: boolean;
  isBusy: boolean; // false when transparency === 'transparent'
}

export interface GoogleCalendarState {
  isConnected: boolean;
  isTokenExpired: boolean;
  email: string | null;
  clientId: string;
  hasEnvClientId: boolean;
  autoSyncSessions: boolean;
  showExternalEvents: boolean;
  syncing: boolean;
  lastSyncedAt: string | null;
  error: string | null;
}
