import type {
  Exam,
  GoogleCalendarEvent,
  StudySession,
  Subject,
  Subtopic,
} from '../types';
import { addDaysISO, SESSION_TYPE_META } from '../utils/mastery';
import { normalizeTimeHHMM } from '../utils/scheduleConflicts';

const GOOGLE_GSI_SRC = 'https://accounts.google.com/gsi/client';
const GOOGLE_CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const GOOGLE_USERINFO_API = 'https://www.googleapis.com/oauth2/v3/userinfo';
const GOOGLE_SCOPES =
  'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/userinfo.email';

const SETTINGS_STORAGE_KEY = 'aprovamap_google_settings_v1';
const TOKEN_STORAGE_KEY = 'aprovamap_google_token_v1';
const EVENT_MAP_STORAGE_KEY = 'aprovamap_google_event_map_v1';

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleIdentityOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    prompt?: string;
    callback: (response: GoogleTokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => {
    requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
  };
  revoke: (accessToken: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleIdentityOAuth2;
      };
    };
  }
}

export interface StoredGoogleSettings {
  clientId: string;
  autoSyncSessions: boolean;
  showExternalEvents: boolean;
}

export interface StoredGoogleToken {
  accessToken: string;
  expiresAt: number;
  email: string | null;
}

interface GoogleApiEventItem {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  transparency?: 'opaque' | 'transparent';
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

export class GoogleAuthExpiredError extends Error {
  constructor(message = 'A sessão do Google Calendar expirou. Reconecte sua conta.') {
    super(message);
    this.name = 'GoogleAuthExpiredError';
  }
}

const rawEnvClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '';
export const ENV_GOOGLE_CLIENT_ID =
  rawEnvClientId &&
  !rawEnvClientId.toLowerCase().includes('seu-client-id') &&
  !rawEnvClientId.toLowerCase().includes('your-client-id')
    ? rawEnvClientId
    : '';

function formatLocalDateISO(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatLocalTimeHHMM(dt: Date): string {
  const h = String(dt.getHours()).padStart(2, '0');
  const m = String(dt.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function readEventMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(EVENT_MAP_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}

function writeEventMap(map: Record<string, string>): void {
  try {
    localStorage.setItem(EVENT_MAP_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function setMappedGoogleEventId(sessionId: string, googleEventId: string): void {
  const map = readEventMap();
  map[sessionId] = googleEventId;
  writeEventMap(map);
}

function removeMappedGoogleEventId(sessionId: string): void {
  const map = readEventMap();
  if (sessionId in map) {
    delete map[sessionId];
    writeEventMap(map);
  }
}

let gsiScriptPromise: Promise<void> | null = null;

export function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Ambiente de navegador indisponível.'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gsiScriptPromise) {
    return gsiScriptPromise;
  }

  gsiScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById('aprovamap-google-gsi') as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gsiScriptPromise = null;
          reject(new Error('Falha ao carregar o script do Google Identity Services.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.id = 'aprovamap-google-gsi';
    script.src = GOOGLE_GSI_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gsiScriptPromise = null;
      reject(
        new Error(
          'Não foi possível carregar a autenticação do Google. Verifique sua conexão com a internet.'
        )
      );
    };
    document.head.appendChild(script);
  });

  return gsiScriptPromise;
}

export const googleCalendarService = {
  readSettings(): StoredGoogleSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) {
        return {
          clientId: ENV_GOOGLE_CLIENT_ID,
          autoSyncSessions: true,
          showExternalEvents: true,
        };
      }
      const parsed = JSON.parse(raw) as Partial<StoredGoogleSettings>;
      return {
        clientId: (parsed.clientId?.trim() || ENV_GOOGLE_CLIENT_ID).trim(),
        autoSyncSessions: parsed.autoSyncSessions ?? true,
        showExternalEvents: parsed.showExternalEvents ?? true,
      };
    } catch {
      return {
        clientId: ENV_GOOGLE_CLIENT_ID,
        autoSyncSessions: true,
        showExternalEvents: true,
      };
    }
  },

  saveSettings(settings: StoredGoogleSettings): void {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        clientId: settings.clientId.trim(),
        autoSyncSessions: settings.autoSyncSessions,
        showExternalEvents: settings.showExternalEvents,
      })
    );
  },

  readToken(): StoredGoogleToken | null {
    try {
      const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<StoredGoogleToken>;
      if (!parsed.accessToken || typeof parsed.expiresAt !== 'number') return null;
      return {
        accessToken: parsed.accessToken,
        expiresAt: parsed.expiresAt,
        email: parsed.email ?? null,
      };
    } catch {
      return null;
    }
  },

  getValidAccessToken(): string | null {
    const token = this.readToken();
    if (!token) return null;
    if (Date.now() >= token.expiresAt) return null;
    return token.accessToken;
  },

  clearToken(revokeRemote = false): void {
    const token = this.readToken();
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    if (revokeRemote && token?.accessToken && window.google?.accounts?.oauth2) {
      try {
        window.google.accounts.oauth2.revoke(token.accessToken, () => {});
      } catch {
        // ignore revoke failure
      }
    }
  },

  async authenticate(
    clientId: string,
    prompt: '' | 'consent' | 'select_account' = ''
  ): Promise<StoredGoogleToken> {
    const effectiveClientId = (clientId || ENV_GOOGLE_CLIENT_ID).trim();
    if (!effectiveClientId) {
      throw new Error(
        'Configure o Client ID OAuth do Google para conectar sua Google Agenda.'
      );
    }

    await loadGoogleIdentityScript();
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      throw new Error('Serviço Google Identity indisponível no navegador.');
    }

    const tokenResp = await new Promise<GoogleTokenResponse>((resolve, reject) => {
      const tokenClient = oauth2.initTokenClient({
        client_id: effectiveClientId,
        scope: GOOGLE_SCOPES,
        callback: (response) => {
          if (response.error || !response.access_token) {
            reject(
              new Error(
                response.error_description ||
                  response.error ||
                  'Autorização com o Google não foi concluída.'
              )
            );
            return;
          }
          resolve(response);
        },
        error_callback: (err) => {
          if (err?.type === 'popup_closed') {
            reject(new Error('Janela de login do Google fechada antes de concluir.'));
          } else if (err?.type === 'popup_failed_to_open') {
            reject(
              new Error(
                'O navegador bloqueou o pop-up do Google. Permita pop-ups para este site e tente novamente.'
              )
            );
          } else {
            reject(new Error(err?.message || 'Erro ao autenticar com o Google.'));
          }
        },
      });

      tokenClient.requestAccessToken({ prompt });
    });

    const accessToken = tokenResp.access_token!;
    const expiresInSec = Math.max(60, Number(tokenResp.expires_in || 3599) - 60);
    const expiresAt = Date.now() + expiresInSec * 1000;

    let email: string | null = this.readToken()?.email ?? null;
    try {
      const userRes = await fetch(GOOGLE_USERINFO_API, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (userRes.ok) {
        const profile = (await userRes.json()) as { email?: string };
        if (profile.email) email = profile.email;
      }
    } catch {
      // non-fatal
    }

    const stored: StoredGoogleToken = { accessToken, expiresAt, email };
    localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(stored));
    return stored;
  },

  async listExternalEvents(
    accessToken: string,
    timeMin: Date,
    timeMax: Date
  ): Promise<GoogleCalendarEvent[]> {
    const params = new URLSearchParams({
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '500',
    });

    const res = await fetch(
      `${GOOGLE_CALENDAR_API}/calendars/primary/events?${params.toString()}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (res.status === 401) {
      throw new GoogleAuthExpiredError();
    }
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const apiMsg =
        (errBody as { error?: { message?: string } })?.error?.message ||
        `Erro HTTP ${res.status}`;
      throw new Error(`Falha ao buscar eventos do Google Calendar: ${apiMsg}`);
    }

    const body = (await res.json()) as { items?: GoogleApiEventItem[] };
    const items = body.items ?? [];
    const externalEvents: GoogleCalendarEvent[] = [];

    for (const item of items) {
      if (!item.id || item.status === 'cancelled') continue;

      const linkedSessionId = item.extendedProperties?.private?.aprovamapSessionId;
      const isAprovaMapEvent =
        Boolean(linkedSessionId) ||
        item.extendedProperties?.private?.source === 'aprovamap';

      if (isAprovaMapEvent) {
        if (linkedSessionId) {
          setMappedGoogleEventId(linkedSessionId, item.id);
        }
        // Não exibe sessões criadas pelo próprio AprovaMap como compromissos externos duplicados
        continue;
      }

      const isBusy = item.transparency !== 'transparent';
      const summary = item.summary?.trim() || '(Sem título)';
      const description = item.description?.trim() || '';
      const location = item.location?.trim() || '';
      const htmlLink = item.htmlLink || '';

      if (item.start?.dateTime) {
        const startDt = new Date(item.start.dateTime);
        const endDt = item.end?.dateTime
          ? new Date(item.end.dateTime)
          : new Date(startDt.getTime() + 60 * 60_000);

        if (Number.isNaN(startDt.getTime())) continue;

        const effectiveEndForDate = new Date(
          Math.max(startDt.getTime(), endDt.getTime() - 1)
        );

        externalEvents.push({
          id: item.id,
          summary,
          description,
          location,
          htmlLink,
          startDate: formatLocalDateISO(startDt),
          endDate: formatLocalDateISO(effectiveEndForDate),
          startTime: formatLocalTimeHHMM(startDt),
          endTime: formatLocalTimeHHMM(endDt),
          startTimestamp: startDt.getTime(),
          endTimestamp: endDt.getTime(),
          isAllDay: false,
          isBusy,
        });
      } else if (item.start?.date) {
        const startDate = item.start.date;
        const rawEndDate = item.end?.date ? addDaysISO(item.end.date, -1) : startDate;
        const endDate = rawEndDate < startDate ? startDate : rawEndDate;

        externalEvents.push({
          id: item.id,
          summary,
          description,
          location,
          htmlLink,
          startDate,
          endDate,
          startTime: '',
          endTime: '',
          startTimestamp: null,
          endTimestamp: null,
          isAllDay: true,
          isBusy,
        });
      }
    }

    return externalEvents;
  },

  async findEventIdBySessionId(
    accessToken: string,
    sessionId: string
  ): Promise<string | null> {
    const cached = readEventMap()[sessionId];
    if (cached) return cached;

    const params = new URLSearchParams({
      privateExtendedProperty: `aprovamapSessionId=${sessionId}`,
      showDeleted: 'false',
      maxResults: '5',
    });

    const res = await fetch(
      `${GOOGLE_CALENDAR_API}/calendars/primary/events?${params.toString()}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (res.status === 401) throw new GoogleAuthExpiredError();
    if (!res.ok) return null;

    const data = (await res.json()) as { items?: GoogleApiEventItem[] };
    const found = (data.items ?? []).find((ev) => ev.status !== 'cancelled');
    if (found?.id) {
      setMappedGoogleEventId(sessionId, found.id);
      return found.id;
    }
    return null;
  },

  buildEventPayload(
    session: StudySession,
    meta: { subject?: Subject; subtopic?: Subtopic; exam?: Exam }
  ) {
    const typeLabel =
      SESSION_TYPE_META[session.session_type]?.shortLabel ?? 'Estudo';
    const subjectName = meta.subject?.name ?? 'Sessão de Estudo';
    const prefix = session.completed ? '✅ ' : '📚 ';
    const summary = `${prefix}[${typeLabel}] ${subjectName}${
      meta.subtopic ? ` — ${meta.subtopic.title}` : ''
    }`;

    const descLines: string[] = [];
    if (meta.exam) {
      descLines.push(
        `Concurso: ${meta.exam.name}${meta.exam.board ? ` (${meta.exam.board})` : ''}`
      );
    }
    descLines.push(`Matéria: ${subjectName}`);
    if (meta.subtopic) {
      descLines.push(`Subtópico: ${meta.subtopic.title}`);
    }
    descLines.push(`Tipo: ${SESSION_TYPE_META[session.session_type]?.label ?? typeLabel}`);
    descLines.push(`Duração: ${session.duration_minutes} minutos`);
    descLines.push(`Status: ${session.completed ? 'Concluída' : 'Pendente'}`);
    if (session.notes) {
      descLines.push('', `Observações: ${session.notes}`);
    }
    descLines.push('', 'Agendado pelo AprovaMap');

    const normTime = normalizeTimeHHMM(session.start_time);
    const timeZone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';

    let start: { dateTime?: string; date?: string; timeZone?: string };
    let end: { dateTime?: string; date?: string; timeZone?: string };

    if (normTime) {
      const [y, m, d] = session.scheduled_date.split('-').map(Number);
      const [hh, mm] = normTime.split(':').map(Number);
      const startDt = new Date(y, m - 1, d, hh, mm, 0, 0);
      const endDt = new Date(
        startDt.getTime() + Math.max(10, session.duration_minutes) * 60_000
      );
      start = { dateTime: startDt.toISOString(), timeZone };
      end = { dateTime: endDt.toISOString(), timeZone };
    } else {
      start = { date: session.scheduled_date };
      end = { date: addDaysISO(session.scheduled_date, 1) };
    }

    return {
      summary,
      description: descLines.join('\n'),
      start,
      end,
      extendedProperties: {
        private: {
          aprovamapSessionId: session.id,
          source: 'aprovamap',
        },
      },
    };
  },

  async upsertStudySession(
    accessToken: string,
    session: StudySession,
    meta: { subject?: Subject; subtopic?: Subtopic; exam?: Exam }
  ): Promise<string> {
    const payload = this.buildEventPayload(session, meta);
    const existingEventId = await this.findEventIdBySessionId(accessToken, session.id);

    if (existingEventId) {
      const patchRes = await fetch(
        `${GOOGLE_CALENDAR_API}/calendars/primary/events/${encodeURIComponent(existingEventId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        }
      );

      if (patchRes.status === 401) throw new GoogleAuthExpiredError();
      if (patchRes.ok) {
        const updated = (await patchRes.json()) as { id: string };
        setMappedGoogleEventId(session.id, updated.id);
        return updated.id;
      }

      if (patchRes.status === 404 || patchRes.status === 410) {
        removeMappedGoogleEventId(session.id);
      } else {
        const errBody = await patchRes.json().catch(() => ({}));
        const msg =
          (errBody as { error?: { message?: string } })?.error?.message ||
          `HTTP ${patchRes.status}`;
        throw new Error(`Erro ao atualizar sessão na Google Agenda: ${msg}`);
      }
    }

    const createRes = await fetch(
      `${GOOGLE_CALENDAR_API}/calendars/primary/events`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );

    if (createRes.status === 401) throw new GoogleAuthExpiredError();
    if (!createRes.ok) {
      const errBody = await createRes.json().catch(() => ({}));
      const msg =
        (errBody as { error?: { message?: string } })?.error?.message ||
        `HTTP ${createRes.status}`;
      throw new Error(`Erro ao criar sessão na Google Agenda: ${msg}`);
    }

    const created = (await createRes.json()) as { id: string };
    setMappedGoogleEventId(session.id, created.id);
    return created.id;
  },

  async deleteStudySession(accessToken: string, sessionId: string): Promise<void> {
    const existingEventId = await this.findEventIdBySessionId(accessToken, sessionId);
    if (!existingEventId) return;

    const delRes = await fetch(
      `${GOOGLE_CALENDAR_API}/calendars/primary/events/${encodeURIComponent(existingEventId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (delRes.status === 401) throw new GoogleAuthExpiredError();
    if (delRes.ok || delRes.status === 404 || delRes.status === 410) {
      removeMappedGoogleEventId(sessionId);
      return;
    }

    const errBody = await delRes.json().catch(() => ({}));
    const msg =
      (errBody as { error?: { message?: string } })?.error?.message ||
      `HTTP ${delRes.status}`;
    throw new Error(`Erro ao remover sessão da Google Agenda: ${msg}`);
  },
};
