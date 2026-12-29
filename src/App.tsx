import { useEffect, useState, useCallback } from 'react';
import { Menu, Loader2, CheckCircle2, AlertCircle, Info, BookOpen } from 'lucide-react';
import {
  DEFAULT_DECREE_SETTINGS,
  ROLE_LABELS,
  formatDateBR,
  type AccessLog,
  type AuditLog,
  type AuthorizedModel,
  type DecreeSettings,
  type NotificationRecord,
  type Submission,
  type UserProfile,
} from './types';
import {
  googleSignIn,
  initAuth,
  logout,
  testConnection,
} from './lib/firebase';
import {
  fetchAccessLogs,
  fetchAuditLogs,
  fetchDecreeSettings,
  recordNotificationDispatch,
  subscribeAllSubmissions,
  subscribeAllUsers,
  subscribeAuthorizedModels,
  subscribeOwnNotifications,
  subscribeOwnSubmissions,
  syncUserOnSignIn,
} from './lib/firestoreService';
import { sendGmailMessage } from './lib/gmail';
import {
  exportFullReportExcel,
  exportFullReportPdf,
  exportProcessesReportExcel,
  exportProcessesReportPdf,
} from './lib/exportReports';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SignedOutLanding } from './components/SignedOutLanding';
import { Sidebar, type NavTab } from './components/Sidebar';
import { SubmissionWizard } from './components/SubmissionWizard';
import { AuthorizedModelsView } from './components/AuthorizedModelsView';
import { DashboardView } from './components/DashboardView';
import { SubmissionsReviewView } from './components/SubmissionsReviewView';
import { UsersAccessView } from './components/UsersAccessView';
import { AuditHistoryView, SettingsView } from './components/AuditSettingsView';
import { DecreeReferenceModal } from './components/DecreeReferenceModal';
import { EmailConfirmModal, type EmailDraft } from './components/EmailConfirmModal';

interface ToastState {
  message: string;
  tone: 'success' | 'error' | 'info';
}

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: 'Painel Gerencial',
  'minha-prestacao': 'Minha Prestação',
  modelos: 'Modelos Autorizados',
  irregulares: 'Fila de Irregulares',
  processos: 'Todos os Processos',
  usuarios: 'Usuários e Acessos',
  auditoria: 'Histórico de Auditoria',
  configuracoes: 'Configurações do Decreto',
};

function MainApp() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<DecreeSettings>({
    ...DEFAULT_DECREE_SETTINGS,
    updatedAt: new Date().toISOString(),
  });

  const [activeTab, setActiveTab] = useState<NavTab>('minha-prestacao');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [decreeOpen, setDecreeOpen] = useState(false);

  const [ownSubmissions, setOwnSubmissions] = useState<Submission[]>([]);
  const [ownNotifications, setOwnNotifications] = useState<NotificationRecord[]>([]);
  const [authorizedModels, setAuthorizedModels] = useState<AuthorizedModel[]>([]);
  const [allSubmissions, setAllSubmissions] = useState<Submission[]>([]);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [accessLogs, setAccessLogs] = useState<AccessLog[]>([]);

  const [toast, setToast] = useState<ToastState | null>(null);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailDraft, setEmailDraft] = useState<EmailDraft | null>(null);
  const [emailContextSub, setEmailContextSub] = useState<Submission | undefined>(undefined);
  const [emailContextType, setEmailContextType] = useState<'irregularidade' | 'lembrete'>('irregularidade');
  const [emailSending, setEmailSending] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);

  const showToast = useCallback((message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  }, []);

  useEffect(() => {
    void testConnection();
  }, []);

  const hydrateSignedInUser = useCallback(async (firebaseUser: Parameters<typeof syncUserOnSignIn>[0]) => {
    try {
      const [userProf, decreeCfg] = await Promise.all([
        syncUserOnSignIn(firebaseUser),
        fetchDecreeSettings(),
      ]);
      setProfile(userProf);
      setSettings(decreeCfg);
      setNeedsAuth(false);
      setActiveTab(
        userProf.role === 'admin_master' || userProf.role === 'analista'
          ? 'dashboard'
          : 'minha-prestacao'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao carregar perfil institucional.';
      setAuthNotice(msg);
      await logout().catch(() => undefined);
      setProfile(null);
      setNeedsAuth(true);
    } finally {
      setIsCheckingAuth(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth(
      (user) => {
        void hydrateSignedInUser(user);
      },
      (reason) => {
        setProfile(null);
        setNeedsAuth(true);
        if (reason) setAuthNotice(reason);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, [hydrateSignedInUser]);

  // Live Firestore subscriptions scoped to auth readiness & role
  const uid = profile?.uid;
  const role = profile?.role;
  const isStaff = role === 'admin_master' || role === 'analista';

  useEffect(() => {
    if (!uid) return;
    const unsubOwnSubs = subscribeOwnSubmissions(uid, setOwnSubmissions);
    const unsubOwnNotifs = subscribeOwnNotifications(uid, setOwnNotifications);
    const unsubModels = subscribeAuthorizedModels(setAuthorizedModels);
    return () => {
      unsubOwnSubs();
      unsubOwnNotifs();
      unsubModels();
    };
  }, [uid]);

  useEffect(() => {
    if (!uid || !isStaff) {
      setAllSubmissions([]);
      setAllUsers([]);
      setAuditLogs([]);
      setAccessLogs([]);
      return;
    }
    const unsubSubs = subscribeAllSubmissions(setAllSubmissions);
    const unsubUsers = subscribeAllUsers(setAllUsers);
    void fetchAuditLogs(200).then(setAuditLogs).catch(() => undefined);
    void fetchAccessLogs(200).then(setAccessLogs).catch(() => undefined);
    return () => {
      unsubSubs();
      unsubUsers();
    };
  }, [uid, isStaff]);

  const handleLogin = async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      const { user } = await googleSignIn();
      await hydrateSignedInUser(user);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Login cancelado ou bloqueado. Permita pop-ups e use sua conta *.faetec.rj.gov.br.';
      setAuthNotice(msg);
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    setProfile(null);
    setNeedsAuth(true);
    setOwnSubmissions([]);
    setOwnNotifications([]);
    setAuthorizedModels([]);
    setAllSubmissions([]);
    setAllUsers([]);
    setAuditLogs([]);
    setAccessLogs([]);
  };

  const refreshAdminLogs = useCallback(async () => {
    if (!isStaff) return;
    try {
      const [aud, acc] = await Promise.all([fetchAuditLogs(200), fetchAccessLogs(200)]);
      setAuditLogs(aud);
      setAccessLogs(acc);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao atualizar registros.';
      showToast(msg, 'error');
    }
  }, [isStaff, showToast]);

  const refreshUserStatus = useCallback(() => {
    if (isStaff) {
      void refreshAdminLogs();
    }
  }, [isStaff, refreshAdminLogs]);

  // Export handlers
  const handleExport = async (
    format: 'pdf' | 'excel',
    options?: { scope?: 'full' | 'processos'; filteredSubmissions?: Submission[] }
  ) => {
    if (!profile) return;
    try {
      const scope = options?.scope ?? 'full';
      const generatedBy = `${profile.displayName} (${profile.email})`;

      if (scope === 'processos') {
        const processosBundle = {
          users: allUsers,
          submissions: options?.filteredSubmissions ?? allSubmissions,
          generatedBy,
        };
        if (format === 'excel') {
          exportProcessesReportExcel(processosBundle);
          showToast('Relatório Excel de processos gerado com sucesso.', 'success');
        } else {
          await exportProcessesReportPdf(processosBundle);
          showToast('Relatório PDF de processos gerado com sucesso.', 'success');
        }
        return;
      }

      const [freshAudit, freshAccess] = await Promise.all([
        auditLogs.length ? Promise.resolve(auditLogs) : fetchAuditLogs(250),
        accessLogs.length ? Promise.resolve(accessLogs) : fetchAccessLogs(250),
      ]);
      const bundle = {
        users: allUsers,
        submissions: allSubmissions,
        auditLogs: freshAudit,
        accessLogs: freshAccess,
        generatedBy,
      };
      if (format === 'excel') {
        exportFullReportExcel(bundle);
        showToast('Relatório Excel (.xlsx) gerado com sucesso.', 'success');
      } else {
        await exportFullReportPdf(bundle);
        showToast('Relatório PDF gerado com sucesso.', 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao exportar relatório.';
      showToast(msg, 'error');
    }
  };

  // Gmail Notification Modal builders
  const openIrregularEmailModal = (submission: Submission) => {
    const errorsText =
      submission.aiAnalysis.issues.length > 0
        ? submission.aiAnalysis.issues.map((e, i) => `${i + 1}. ${e}`).join('\n')
        : submission.aiAnalysis.summary;

    const deadlineDate = new Date(Date.now() + settings.appealDays * 86_400_000);
    const body = settings.emailTemplateIrregular
      .replace(/\{nome\}/g, submission.userName)
      .replace(/\{protocolo\}/g, submission.protocol)
      .replace(/\{erros\}/g, errorsText)
      .replace(/\{prazo_recurso\}/g, String(settings.appealDays))
      .replace(/\{data_limite\}/g, formatDateBR(deadlineDate));

    setEmailContextSub(submission);
    setEmailContextType('irregularidade');
    setEmailError(null);
    setEmailDraft({
      recipientId: submission.userId,
      recipientName: submission.userName,
      recipientEmail: submission.userEmail,
      subject: `[FAETEC Cota Tecnológica] Irregularidades na prestação ${submission.protocol}`,
      body,
      kindLabel: `Aviso de irregularidade · Protocolo ${submission.protocol}`,
    });
    setEmailModalOpen(true);
  };

  const openPendingEmailModal = (target: UserProfile) => {
    const body = settings.emailTemplatePending.replace(/\{nome\}/g, target.displayName);
    setEmailContextSub(undefined);
    setEmailContextType('lembrete');
    setEmailError(null);
    setEmailDraft({
      recipientId: target.uid,
      recipientName: target.displayName,
      recipientEmail: target.email,
      subject: '[FAETEC Cota Tecnológica] Pendência de envio da prestação de contas',
      body,
      kindLabel: 'Lembrete de pendência · Decreto nº 50.585/2026',
    });
    setEmailModalOpen(true);
  };

  const handleConfirmSendEmail = async (subject: string, body: string) => {
    if (!profile || !emailDraft) return;
    setEmailSending(true);
    setEmailError(null);
    try {
      await sendGmailMessage({
        to: emailDraft.recipientEmail,
        subject,
        bodyText: body,
        senderName: profile.displayName,
      });

      await recordNotificationDispatch({
        actor: profile,
        recipientId: emailDraft.recipientId,
        recipientEmail: emailDraft.recipientEmail,
        recipientName: emailDraft.recipientName,
        submission: emailContextSub,
        type: emailContextType,
        subject,
        bodyText: body,
        channel: 'gmail',
        deliveryStatus: 'enviado',
        appealDays: settings.appealDays,
      });

      showToast(`E-mail enviado via Gmail para ${emailDraft.recipientEmail}!`, 'success');
      setEmailModalOpen(false);
      setEmailDraft(null);
      void refreshAdminLogs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao enviar e-mail via Gmail.';
      setEmailError(msg);
      showToast(msg, 'error');
    } finally {
      setEmailSending(false);
    }
  };

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-4 text-slate-600">
        <img
          src="/assets/aistudio/Faetec-2021_00088532_0_7cafa2af.jpg"
          alt="FAETEC"
          className="w-40 h-11 object-cover object-center mix-blend-multiply"
        />
        <Loader2 className="w-6 h-6 text-faetec-700 animate-spin" />
        <p className="text-sm font-medium">Verificando acesso institucional FAETEC...</p>
      </div>
    );
  }

  if (needsAuth || !profile) {
    return (
      <SignedOutLanding
        onSignIn={() => void handleLogin()}
        isSigningIn={isSigningIn}
        notice={authNotice}
      />
    );
  }

  const irregularCount = allSubmissions.filter(
    (s) => s.status === 'irregular' || s.status === 'recurso'
  ).length;
  const unreadNotifCount = ownNotifications.filter((n) => !n.readByUser).length;

  return (
    <div className="min-h-screen bg-slate-50 flex print-reset">
      <div className="no-print">
        <Sidebar
          user={profile}
          activeTab={activeTab}
          onSelect={setActiveTab}
          onOpenDecree={() => setDecreeOpen(true)}
          onLogout={() => void handleLogout()}
          irregularCount={irregularCount}
          unreadNotifCount={unreadNotifCount}
          authorizedModelCount={authorizedModels.filter((m) => m.active).length}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />
      </div>

      <div className="flex-1 min-w-0 flex flex-col print-reset">
        {/* Top Bar */}
        <header className="no-print h-16 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu"
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-400 whitespace-nowrap">
                Cota Tecnológica
              </span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                /
              </span>
              <h1 className="font-bold text-slate-900 truncate whitespace-nowrap">
                {TAB_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-xs text-slate-500 whitespace-nowrap">
              {ROLE_LABELS[profile.role]} · {profile.email}
            </span>
            <button
              type="button"
              onClick={() => setDecreeOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5 text-faetec-700" />
              <span>Decreto 50.585</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto print-reset">
          {activeTab === 'minha-prestacao' && (
            <SubmissionWizard
              user={profile}
              settings={settings}
              authorizedModels={authorizedModels}
              ownSubmissions={ownSubmissions}
              ownNotifications={ownNotifications}
              onRefreshUser={refreshUserStatus}
              onNotifyToast={showToast}
            />
          )}

          {activeTab === 'modelos' && (
            <AuthorizedModelsView
              user={profile}
              settings={settings}
              models={authorizedModels}
              onNotifyToast={showToast}
            />
          )}

          {activeTab === 'dashboard' && isStaff && (
            <DashboardView
              users={allUsers}
              submissions={allSubmissions}
              quotaAmount={settings.quotaAmount}
              onExportPdf={() => void handleExport('pdf')}
              onExportExcel={() => void handleExport('excel')}
              onGoToIrregularities={() => setActiveTab('irregulares')}
              onGoToProcesses={() => setActiveTab('processos')}
            />
          )}

          {activeTab === 'irregulares' && isStaff && (
            <SubmissionsReviewView
              mode="irregulares"
              actor={profile}
              submissions={allSubmissions}
              settings={settings}
              onRequestEmailNotify={openIrregularEmailModal}
              onExportPdf={() => void handleExport('pdf')}
              onExportExcel={() => void handleExport('excel')}
              onNotifyToast={showToast}
            />
          )}

          {activeTab === 'processos' && isStaff && (
            <SubmissionsReviewView
              mode="todos"
              actor={profile}
              submissions={allSubmissions}
              settings={settings}
              onRequestEmailNotify={openIrregularEmailModal}
              onExportPdf={(filteredRows) =>
                void handleExport('pdf', {
                  scope: 'processos',
                  filteredSubmissions: filteredRows,
                })
              }
              onExportExcel={(filteredRows) =>
                void handleExport('excel', {
                  scope: 'processos',
                  filteredSubmissions: filteredRows,
                })
              }
              onNotifyToast={showToast}
            />
          )}

          {activeTab === 'usuarios' && isStaff && (
            <UsersAccessView
              actor={profile}
              users={allUsers}
              accessLogs={accessLogs}
              onRefreshAccessLogs={() => void refreshAdminLogs()}
              onRequestPendingEmail={openPendingEmailModal}
              onNotifyToast={showToast}
            />
          )}

          {activeTab === 'auditoria' && isStaff && (
            <AuditHistoryView logs={auditLogs} onRefresh={() => void refreshAdminLogs()} />
          )}

          {activeTab === 'configuracoes' && profile.role === 'admin_master' && (
            <SettingsView
              actor={profile}
              settings={settings}
              onSaved={(next) => {
                setSettings(next);
                void refreshAdminLogs();
              }}
              onNotifyToast={showToast}
            />
          )}
        </main>
      </div>

      {/* Modals */}
      <DecreeReferenceModal
        open={decreeOpen}
        onClose={() => setDecreeOpen(false)}
        settings={settings}
      />

      <EmailConfirmModal
        open={emailModalOpen}
        draft={emailDraft}
        sending={emailSending}
        error={emailError}
        onCancel={() => {
          if (!emailSending) {
            setEmailModalOpen(false);
            setEmailDraft(null);
            setEmailError(null);
          }
        }}
        onConfirm={(subj, body) => void handleConfirmSendEmail(subj, body)}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 max-w-sm flex items-start gap-2.5 px-4 py-3 rounded-lg border text-sm font-medium shadow-md ${
            toast.tone === 'success'
              ? 'bg-green-50 border-green-200 text-green-900'
              : toast.tone === 'error'
                ? 'bg-red-50 border-red-200 text-red-900'
                : 'bg-white border-slate-200 text-slate-800'
          }`}
        >
          {toast.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-green-600 mt-0.5" />
          ) : toast.tone === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
          ) : (
            <Info className="w-4 h-4 shrink-0 text-faetec-700 mt-0.5" />
          )}
          <span className="leading-snug">{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
