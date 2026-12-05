import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  LogOut,
  RefreshCw,
  UploadCloud,
  X,
} from 'lucide-react';
import { useStudy } from '../context/StudyContext';

interface GoogleCalendarModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const GoogleCalendarModal: React.FC<GoogleCalendarModalProps> = ({
  isOpen,
  onClose,
}) => {
  const {
    googleCalendar,
    googleEvents,
    connectGoogleCalendar,
    disconnectGoogleCalendar,
    refreshGoogleEvents,
    syncAllSessionsToGoogle,
    updateGoogleSettings,
  } = useStudy();

  const [clientIdInput, setClientIdInput] = useState(googleCalendar.clientId);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [showClientIdField, setShowClientIdField] = useState(
    !googleCalendar.hasEnvClientId && !googleCalendar.isConnected
  );
  const [copiedOrigin, setCopiedOrigin] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setClientIdInput(googleCalendar.clientId);
      setShowClientIdField(
        !googleCalendar.hasEnvClientId && !googleCalendar.isConnected
      );
    }
  }, [isOpen, googleCalendar.clientId, googleCalendar.hasEnvClientId, googleCalendar.isConnected]);

  if (!isOpen) return null;

  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';

  const handleCopyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(currentOrigin);
      setCopiedOrigin(true);
      window.setTimeout(() => setCopiedOrigin(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await connectGoogleCalendar(clientIdInput);
    } catch {
      // erro já exibido no estado/toast
    }
  };

  const formattedLastSync = googleCalendar.lastSyncedAt
    ? new Date(googleCalendar.lastSyncedAt).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center">
              <CalendarCheck2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                Integração com Google Calendar
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Visualize compromissos do dia e sincronize seus estudos
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto">
          {/* Status Card */}
          <div
            className={`p-4 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
              googleCalendar.isConnected
                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70'
                : googleCalendar.isTokenExpired
                  ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/70'
                  : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700'
            }`}
          >
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    googleCalendar.isConnected
                      ? 'bg-emerald-500'
                      : googleCalendar.isTokenExpired
                        ? 'bg-amber-500'
                        : 'bg-slate-400'
                  }`}
                />
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  {googleCalendar.isConnected
                    ? 'Google Agenda conectada'
                    : googleCalendar.isTokenExpired
                      ? 'Sessão expirada — reconexão necessária'
                      : 'Desconectado'}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 pl-4.5">
                {googleCalendar.email
                  ? `Conta: ${googleCalendar.email}`
                  : 'Vincule sua conta Google para carregar seus compromissos.'}
                {googleCalendar.isConnected && formattedLastSync
                  ? ` • Atualizado às ${formattedLastSync} (${googleEvents.length} compromissos carregados)`
                  : ''}
              </p>
            </div>

            {googleCalendar.isConnected && (
              <button
                type="button"
                disabled={googleCalendar.syncing}
                onClick={() => refreshGoogleEvents()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-slate-800 disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${googleCalendar.syncing ? 'animate-spin' : ''}`}
                />
                Atualizar
              </button>
            )}
          </div>

          {googleCalendar.error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{googleCalendar.error}</span>
            </div>
          )}

          {/* Preferências de sincronização */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Preferências de Sincronização
            </h4>

            <label className="flex items-start gap-3 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer">
              <input
                type="checkbox"
                checked={googleCalendar.showExternalEvents}
                onChange={(e) =>
                  updateGoogleSettings({ showExternalEvents: e.target.checked })
                }
                className="mt-0.5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              <div>
                <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">
                  Exibir compromissos da Google Agenda no calendário
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Mostra seus compromissos do dia no calendário e avisa caso um estudo coincida com algum evento ocupado.
                </span>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer">
              <input
                type="checkbox"
                checked={googleCalendar.autoSyncSessions}
                onChange={(e) =>
                  updateGoogleSettings({ autoSyncSessions: e.target.checked })
                }
                className="mt-0.5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              <div>
                <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">
                  Sincronizar sessões de estudo automaticamente na Google Agenda
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Cria, atualiza e remove eventos na sua agenda principal do Google sempre que você agendar ou editar estudos.
                </span>
              </div>
            </label>
          </div>

          {/* Ações quando conectado */}
          {googleCalendar.isConnected && (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Já tinha estudos agendados antes de vincular?
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Envie todas as sessões recentes e futuras para a sua Google Agenda sem duplicar.
                </p>
              </div>
              <button
                type="button"
                disabled={googleCalendar.syncing}
                onClick={() => syncAllSessionsToGoogle()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-xs font-semibold shrink-0"
              >
                <UploadCloud className="w-4 h-4" />
                {googleCalendar.syncing ? 'Sincronizando...' : 'Sincronizar estudos'}
              </button>
            </div>
          )}

          {/* Configuração de Client ID OAuth */}
          <form onSubmit={handleConnect} className="space-y-3">
            {(googleCalendar.hasEnvClientId || googleCalendar.isConnected) && (
              <button
                type="button"
                onClick={() => setShowClientIdField((prev) => !prev)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              >
                {showClientIdField ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
                Configurações avançadas (Client ID OAuth)
              </button>
            )}

            {showClientIdField && (
              <div className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Google OAuth Client ID *
                  </label>
                  <input
                    type="text"
                    value={clientIdInput}
                    onChange={(e) => setClientIdInput(e.target.value)}
                    placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Você também pode definir <code className="font-mono">VITE_GOOGLE_CLIENT_ID</code> no arquivo <code className="font-mono">.env</code>.
                  </p>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setShowSetupGuide((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                  >
                    {showSetupGuide ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                    Como criar seu Client ID gratuito no Google Cloud (passo a passo)
                  </button>

                  {showSetupGuide && (
                    <ol className="mt-2.5 space-y-2 text-xs text-slate-600 dark:text-slate-300 list-decimal list-inside leading-relaxed">
                      <li>
                        Acesse o{' '}
                        <a
                          href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com"
                          target="_blank"
                          rel="noreferrer"
                          className="text-brand-600 dark:text-brand-400 underline inline-flex items-center gap-0.5"
                        >
                          Google Cloud Console <ExternalLink className="w-3 h-3" />
                        </a>{' '}
                        e ative a <strong>Google Calendar API</strong>.
                      </li>
                      <li>
                        Em <strong>Tela de permissão OAuth</strong> (Google Auth Platform), configure como Externo e adicione seu e-mail em <em>Usuários de teste</em>.
                      </li>
                      <li>
                        Em <strong>Credenciais → Criar credenciais → ID do cliente OAuth</strong> (tipo <em>Aplicativo da Web</em>), adicione esta URL em <strong>Origens JavaScript autorizadas</strong>:
                        <div className="mt-1.5 flex items-center gap-2">
                          <code className="px-2.5 py-1 rounded-lg bg-slate-200/80 dark:bg-slate-900 text-[11px] font-mono text-slate-800 dark:text-slate-200 select-all">
                            {currentOrigin}
                          </code>
                          <button
                            type="button"
                            onClick={handleCopyOrigin}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                          >
                            {copiedOrigin ? (
                              <Check className="w-3 h-3 text-emerald-500" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            {copiedOrigin ? 'Copiado' : 'Copiar'}
                          </button>
                        </div>
                      </li>
                      <li>
                        Copie o <strong>ID do cliente</strong> gerado e cole no campo acima.
                      </li>
                    </ol>
                  )}
                </div>
              </div>
            )}

            {/* Footer buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <div>
                {(googleCalendar.isConnected || googleCalendar.isTokenExpired) && (
                  <button
                    type="button"
                    onClick={disconnectGoogleCalendar}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                  >
                    <LogOut className="w-4 h-4" />
                    Desconectar
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Fechar
                </button>

                {!googleCalendar.isConnected ? (
                  <button
                    type="submit"
                    disabled={googleCalendar.syncing || !clientIdInput.trim()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold shadow-sm"
                  >
                    <CalendarCheck2 className="w-4 h-4" />
                    {googleCalendar.syncing
                      ? 'Conectando...'
                      : googleCalendar.isTokenExpired
                        ? 'Reconectar Google Agenda'
                        : 'Conectar com Google'}
                  </button>
                ) : (
                  showClientIdField &&
                  clientIdInput.trim() !== googleCalendar.clientId && (
                    <button
                      type="button"
                      onClick={() => updateGoogleSettings({ clientId: clientIdInput })}
                      className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold"
                    >
                      Salvar Client ID
                    </button>
                  )
                )}
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
