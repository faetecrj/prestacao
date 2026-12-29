import { useState, useMemo } from 'react';
import {
  Mail,
  CheckCircle2,
  XCircle,
  Search,
  Eye,
  X,
  Download,
  FileSpreadsheet,
  AlertTriangle,
  ShieldCheck,
  ExternalLink,
  FolderOpen,
  Trash2,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  STATUS_LABELS,
  computeUserPortfolioSummary,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  isPeripheralEligibleWithDesktop,
  safeExternalUrl,
  type DecreeSettings,
  type Submission,
  type SubmissionPortfolioBreakdown,
  type SubmissionStatus,
  type UserProfile,
} from '../types';
import {
  deleteSubmissionAndReset,
  regularizeSubmissionWithJustification,
} from '../lib/firestoreService';
import { exportMySubmissionPdf } from '../lib/exportReports';

interface Props {
  mode: 'irregulares' | 'todos';
  actor: UserProfile;
  submissions: Submission[];
  settings: DecreeSettings;
  onRequestEmailNotify: (submission: Submission) => void;
  onExportPdf: (filteredSubmissions?: Submission[]) => void;
  onExportExcel: (filteredSubmissions?: Submission[]) => void;
  onNotifyToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function SubmissionsReviewView({
  mode,
  actor,
  submissions,
  settings,
  onRequestEmailNotify,
  onExportPdf,
  onExportExcel,
  onNotifyToast,
}: Props) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(
    mode === 'irregulares' ? 'irregular_group' : 'all'
  );
  const [selectedSub, setSelectedSub] = useState<Submission | null>(null);
  const [overrideTarget, setOverrideTarget] = useState<Submission | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [savingOverride, setSavingOverride] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Submission | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);

  const isAdminMaster = actor.role === 'admin_master';

  const portfolioMeta = useMemo(() => {
    const grouped = new Map<string, Submission[]>();
    for (const s of submissions) {
      const list = grouped.get(s.userId) || [];
      list.push(s);
      grouped.set(s.userId, list);
    }
    const bySubId = new Map<string, SubmissionPortfolioBreakdown>();
    const hasDesktopByUser = new Map<string, boolean>();
    const countByUser = new Map<string, number>();
    for (const [uid, list] of grouped.entries()) {
      const summary = computeUserPortfolioSummary(list, settings.quotaAmount);
      hasDesktopByUser.set(uid, summary.hasDesktop);
      countByUser.set(uid, list.length);
      for (const entry of summary.perSubmission) {
        bySubId.set(entry.submission.id, entry);
      }
    }
    return { bySubId, hasDesktopByUser, countByUser };
  }, [submissions, settings.quotaAmount]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return submissions.filter((s) => {
      const effStatus = portfolioMeta.bySubId.get(s.id)?.effectiveStatus ?? s.status;
      if (mode === 'irregulares') {
        if (effStatus !== 'irregular' && effStatus !== 'recurso') return false;
      } else if (statusFilter !== 'all') {
        if (statusFilter === 'irregular_group') {
          if (effStatus !== 'irregular' && effStatus !== 'recurso') return false;
        } else if (effStatus !== statusFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        s.userName.toLowerCase().includes(q) ||
        s.userEmail.toLowerCase().includes(q) ||
        s.protocol.toLowerCase().includes(q) ||
        s.invoiceNumber.toLowerCase().includes(q) ||
        s.domainUnit.toLowerCase().includes(q)
      );
    });
  }, [submissions, mode, statusFilter, search, portfolioMeta]);

  const handleConfirmOverride = async () => {
    if (!overrideTarget) return;
    if (overrideReason.trim().length < 15) {
      onNotifyToast('Informe uma justificativa com pelo menos 15 caracteres.', 'error');
      return;
    }
    setSavingOverride(true);
    try {
      await regularizeSubmissionWithJustification(
        actor,
        overrideTarget,
        overrideReason.trim(),
        settings.quotaAmount
      );
      onNotifyToast(
        `Prestação ${overrideTarget.protocol} classificada como Regular com justificativa registrada.`,
        'success'
      );
      setOverrideTarget(null);
      setOverrideReason('');
      setSelectedSub(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao regularizar prestação.';
      onNotifyToast(msg, 'error');
    } finally {
      setSavingOverride(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const userSubs = submissions.filter((s) => s.userId === deleteTarget.userId);
      const remainingCount = userSubs.filter((s) => s.id !== deleteTarget.id).length;
      await deleteSubmissionAndReset(actor, deleteTarget, settings, deleteReason, userSubs);
      onNotifyToast(
        remainingCount > 0
          ? `Prestação ${deleteTarget.protocol} excluída. O saldo consolidado do servidor foi recalculado com as ${remainingCount} NF-e(s) restante(s).`
          : `Prestação ${deleteTarget.protocol} excluída. O servidor já pode enviar uma nova NF-e.`,
        'success'
      );
      setDeleteTarget(null);
      setDeleteReason('');
      if (selectedSub?.id === deleteTarget.id) {
        setSelectedSub(null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao excluir prestação.';
      onNotifyToast(msg, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const statusTextClass = (st: SubmissionStatus) => {
    switch (st) {
      case 'regular':
        return 'text-green-700';
      case 'irregular':
        return 'text-red-700';
      case 'recurso':
        return 'text-blue-700';
      default:
        return 'text-amber-700';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            {mode === 'irregulares'
              ? 'Prestações com irregularidades'
              : 'Todos os processos de prestação'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {filtered.length} registro(s) encontrado(s) · Notificações via Gmail exigem confirmação antes do disparo.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onExportExcel(mode === 'todos' ? filtered : undefined)}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-green-700" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={() => onExportPdf(mode === 'todos' ? filtered : undefined)}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-faetec-700 text-white text-xs font-semibold rounded-lg hover:bg-faetec-800 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, e-mail, protocolo, unidade ou NF-e..."
            className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-faetec-700"
          />
        </div>

        {mode === 'todos' && (
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {[
              { id: 'all', label: 'Todos' },
              { id: 'irregular_group', label: 'Irregulares' },
              { id: 'em_analise', label: 'Em análise' },
              { id: 'regular', label: 'Regulares' },
              { id: 'recurso', label: 'Em recurso' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Table / List */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-semibold text-slate-700">
              {mode === 'irregulares'
                ? 'Nenhuma prestação irregular pendente de ação.'
                : 'Nenhum processo corresponde ao filtro atual.'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Assim que servidores enviarem NF-e pelo portal, os registros serão listados aqui em tempo real.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Protocolo</th>
                  <th className="text-left px-4 py-3 font-semibold">Servidor / Unidade</th>
                  <th className="text-left px-4 py-3 font-semibold">NF-e</th>
                  <th className="text-right px-4 py-3 font-semibold">Valor NF-e</th>
                  <th className="text-left px-4 py-3 font-semibold">Situação</th>
                  <th className="text-left px-4 py-3 font-semibold">Principal apontamento</th>
                  <th className="text-right px-4 py-3 font-semibold">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((sub) => {
                  const breakdown = portfolioMeta.bySubId.get(sub.id);
                  const effStatus = breakdown?.effectiveStatus ?? sub.status;
                  const userInvCount = portfolioMeta.countByUser.get(sub.userId) ?? 1;
                  return (
                  <tr key={sub.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {sub.protocol}
                      {userInvCount > 1 && (
                        <span className="block font-sans text-[10px] font-medium text-faetec-700">
                          {userInvCount} NF-es no processo
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 min-w-[200px]">
                      <p className="font-semibold text-slate-900 leading-tight">{sub.userName}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {sub.userEmail} · {sub.domainUnit}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {sub.invoiceNumber}
                      <span className="block text-slate-400">{formatDateBR(sub.issueDate)}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {formatBRL(sub.totalAmount)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`text-xs font-semibold ${statusTextClass(effStatus)}`}>
                        {STATUS_LABELS[effStatus]}
                      </span>
                      {breakdown?.hasBlockedPeripherals && (
                        <span className="block text-[10px] font-medium text-amber-700">
                          Aguardando Desktop
                        </span>
                      )}
                      {breakdown?.hasUnlockedPeripherals && (
                        <span className="block text-[10px] font-medium text-green-700">
                          Periférico c/ Desktop
                        </span>
                      )}
                      {sub.notifiedCount > 0 && (
                        <span className="block text-[11px] text-slate-500">
                          Avisado {sub.notifiedCount}×
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 max-w-xs truncate">
                      {sub.manualOverride
                        ? `Regularizado: ${sub.overrideReason}`
                        : breakdown?.hasBlockedPeripherals
                          ? 'Periférico aguardando NF-e de Desktop elegível.'
                          : breakdown?.hasUnlockedPeripherals && effStatus === 'regular'
                            ? 'Periférico liberado pela NF-e de Desktop.'
                            : sub.aiAnalysis.issues[0] || sub.aiAnalysis.summary}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedSub(sub)}
                          title="Ver detalhes e parecer IA"
                          className="p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {(sub.status === 'irregular' || sub.status === 'recurso' || sub.status === 'em_analise') && (
                          <>
                            <button
                              type="button"
                              onClick={() => onRequestEmailNotify(sub)}
                              title="Avisar usuário por e-mail (Gmail)"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 cursor-pointer whitespace-nowrap"
                            >
                              <Mail className="w-3.5 h-3.5" />
                              <span>Avisar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOverrideTarget(sub);
                                setOverrideReason('');
                              }}
                              title="Classificar como Regular com justificativa"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-green-700 text-white text-xs font-semibold hover:bg-green-800 cursor-pointer whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Regularizar</span>
                            </button>
                          </>
                        )}
                        {isAdminMaster && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteTarget(sub);
                              setDeleteReason('');
                            }}
                            title="Excluir prestação para permitir novo envio"
                            className="p-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Details Modal */}
      {selectedSub && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {selectedSub.protocol} · {selectedSub.userName}
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedSub.userEmail} · Unidade {selectedSub.domainUnit} · Enviado em{' '}
                  {formatDateTimeBR(selectedSub.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSub(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-sm">
              <div className="grid sm:grid-cols-4 gap-4 pb-4 border-b border-slate-200 text-xs">
                <div>
                  <span className="text-slate-500 block">Situação</span>
                  <span className={`font-bold text-sm ${statusTextClass(selectedSub.status)}`}>
                    {STATUS_LABELS[selectedSub.status]}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Valor NF-e</span>
                  <span className="font-mono font-bold text-sm tabular-nums">
                    {formatBRL(selectedSub.totalAmount)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Atestado</span>
                  <span className="font-mono font-bold text-sm tabular-nums">
                    {formatBRL(selectedSub.reimbursementAmount)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">A restituir</span>
                  <span className="font-mono font-bold text-sm tabular-nums text-red-700">
                    {formatBRL(selectedSub.refundDue)}
                  </span>
                </div>
              </div>

              {selectedSub.manualOverride && (
                <div className="p-3.5 rounded-lg bg-green-50 border border-green-200 text-green-900 text-xs flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 shrink-0 text-green-600 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Override manual por {selectedSub.overrideByEmail} ({formatDateTimeBR(selectedSub.overrideAt)})
                    </p>
                    <p className="mt-0.5">{selectedSub.overrideReason}</p>
                  </div>
                </div>
              )}

              {selectedSub.appealNotes && (
                <div className="p-3.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-xs">
                  <p className="font-semibold mb-1">Justificativa / Recurso do Servidor (Art. 7º § 1º)</p>
                  <p className="whitespace-pre-line">{selectedSub.appealNotes}</p>
                </div>
              )}

              {(selectedSub.manufacturerInfo || selectedSub.manufacturerDatasheetUrl) && (
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-800 text-xs space-y-1.5">
                  <p className="font-semibold text-slate-900">Informações complementares do fabricante</p>
                  {selectedSub.manufacturerInfo && (
                    <p className="whitespace-pre-line text-slate-700">{selectedSub.manufacturerInfo}</p>
                  )}
                  {safeExternalUrl(selectedSub.manufacturerDatasheetUrl) && (
                    <a
                      href={safeExternalUrl(selectedSub.manufacturerDatasheetUrl)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-faetec-700 hover:underline font-medium"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Abrir datasheet informado pelo servidor</span>
                    </a>
                  )}
                </div>
              )}

              {(selectedSub.driveFolderUrl || (selectedSub.driveFiles && selectedSub.driveFiles.length > 0)) && (
                <div className="p-3.5 rounded-lg bg-faetec-50/60 border border-faetec-700/20 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-faetec-900 inline-flex items-center gap-1.5">
                      <FolderOpen className="w-4 h-4 text-faetec-700" />
                      <span>Google Drive · prestacao de contas/{(selectedSub.userCpf || '').replace(/\D/g, '') || 'sem_cpf'}</span>
                    </span>
                    {safeExternalUrl(selectedSub.driveFolderUrl) && (
                      <a
                        href={safeExternalUrl(selectedSub.driveFolderUrl)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-faetec-700 hover:underline font-semibold"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Abrir pasta</span>
                      </a>
                    )}
                  </div>
                  {selectedSub.driveFiles && selectedSub.driveFiles.length > 0 && (
                    <ul className="divide-y divide-faetec-700/10">
                      {selectedSub.driveFiles.map((f) => {
                        const safeLink = safeExternalUrl(f.webViewLink);
                        return (
                          <li key={f.id} className="py-1.5 flex items-center justify-between gap-2">
                            <span className="truncate text-slate-800">
                              {f.name}{' '}
                              <span className="text-slate-500">
                                ({f.kind === 'nota_fiscal' ? 'NF-e' : 'Complemento'})
                              </span>
                            </span>
                            {safeLink && (
                              <a
                                href={safeLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-faetec-700 hover:underline font-medium shrink-0"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Abrir</span>
                              </a>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

              <div>
                <h4 className="text-xs font-bold text-slate-800 mb-1">Parecer técnico da IA</h4>
                <p className="text-xs text-slate-600 leading-relaxed">{selectedSub.aiAnalysis.summary}</p>
              </div>

              {selectedSub.aiAnalysis.issues.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-red-800">Erros encontrados</h4>
                  {selectedSub.aiAnalysis.issues.map((err, i) => (
                    <div
                      key={i}
                      className="flex items-start gap-2 text-xs text-red-800 bg-red-50 border border-red-100 rounded-lg px-3 py-2"
                    >
                      <XCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                      <span>{err}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-800">Itens da NF-e ({selectedSub.items.length})</h4>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {selectedSub.items.map((it, i) => (
                    <div key={i} className="px-3.5 py-2.5 text-xs flex items-start justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-semibold text-slate-900">
                          {it.manufacturer && it.model
                            ? `${it.manufacturer} ${it.model}`
                            : it.brandModel || it.description}{' '}
                          · {CATEGORY_LABELS[it.category]}
                        </p>
                        <p className="text-slate-500">
                          {it.datasheetSpecs || it.detectedSpecs || 'Sem especificações extras'}
                        </p>
                        <div className="flex flex-wrap items-center gap-3 pt-0.5">
                          {it.category === 'periferico_desktop' && (
                            <span
                              className={`font-semibold ${
                                portfolioMeta.hasDesktopByUser.get(selectedSub.userId) &&
                                isPeripheralEligibleWithDesktop(it)
                                  ? 'text-green-700'
                                  : it.peripheralPendingDesktop
                                    ? 'text-amber-700'
                                    : 'text-red-700'
                              }`}
                            >
                              {portfolioMeta.hasDesktopByUser.get(selectedSub.userId) &&
                              isPeripheralEligibleWithDesktop(it)
                                ? 'Elegível (liberado com Desktop)'
                                : it.peripheralPendingDesktop
                                  ? 'Aguardando NF-e de Desktop'
                                  : 'Irregular'}
                            </span>
                          )}
                          {it.approvedByCatalog && (
                            <span className="font-semibold text-faetec-700">
                              Aprovado pela lista de autorizados
                            </span>
                          )}
                          {!it.approvedByCatalog && it.datasheetChecked && (
                            <span
                              className={`font-semibold ${
                                it.datasheetCompliant ? 'text-green-700' : 'text-amber-700'
                              }`}
                            >
                              {it.datasheetCompliant
                                ? 'Datasheet oficial conforme'
                                : 'Datasheet pendente/não conforme'}
                            </span>
                          )}
                          {safeExternalUrl(it.datasheetUrl) && (
                            <a
                              href={safeExternalUrl(it.datasheetUrl)!}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-faetec-700 hover:underline font-medium"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Abrir datasheet</span>
                            </a>
                          )}
                        </div>
                      </div>
                      <span className="font-mono tabular-nums font-semibold shrink-0">
                        {formatBRL(it.totalPrice)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {selectedSub.previewThumbnail && (
                <div>
                  <h4 className="text-xs font-bold text-slate-800 mb-1.5">Prévia da NF-e</h4>
                  <img
                    src={selectedSub.previewThumbnail}
                    alt="Nota fiscal"
                    className="max-h-72 rounded-lg border border-slate-200 object-contain bg-slate-50"
                  />
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={() => void exportMySubmissionPdf(selectedSub)}
                className="inline-flex items-center gap-2 px-4 py-2 border border-faetec-700/40 bg-white text-faetec-700 text-xs font-semibold rounded-lg hover:bg-faetec-50 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>PDF (Prestação + NF-e)</span>
              </button>
              {selectedSub.status !== 'regular' && (
                <>
                  <button
                    type="button"
                    onClick={() => onRequestEmailNotify(selectedSub)}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-red-600 text-white text-xs font-semibold rounded-lg hover:bg-red-700 cursor-pointer"
                  >
                    <Mail className="w-4 h-4" />
                    <span>Avisar usuário (Gmail)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOverrideTarget(selectedSub);
                      setOverrideReason('');
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-green-700 text-white text-xs font-semibold rounded-lg hover:bg-green-800 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Classificar como Regular</span>
                  </button>
                </>
              )}
              {isAdminMaster && (
                <button
                  type="button"
                  onClick={() => {
                    setDeleteTarget(selectedSub);
                    setDeleteReason('');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 border border-red-200 bg-white text-red-700 text-xs font-semibold rounded-lg hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Excluir prestação</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedSub(null)}
                className="px-4 py-2 border border-slate-300 bg-white text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Override Justification Modal */}
      {overrideTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Classificar como Regular
              </h3>
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-sm">
              <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                <span>
                  Esta alteração substitui o parecer anterior do protocolo{' '}
                  <strong className="font-mono">{overrideTarget.protocol}</strong> ({overrideTarget.userName}) e ficará registrada de forma imutável no histórico de auditoria.
                </span>
              </div>

              <div>
                <label htmlFor="override-reason" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Justificativa técnica obrigatória (mín. 15 caracteres)
                </label>
                <textarea
                  id="override-reason"
                  rows={4}
                  maxLength={950}
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Ex.: Especificação confirmada por ficha técnica oficial do fabricante anexada no recurso (RAM física 8 GB e SSD 512 GB)."
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-faetec-700"
                />
                <p className="text-xs text-slate-400 mt-1 text-right font-mono">
                  {overrideReason.length}/950
                </p>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                disabled={savingOverride}
                className="px-4 py-2 border border-slate-300 bg-white text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingOverride || overrideReason.trim().length < 15}
                onClick={() => void handleConfirmOverride()}
                className="px-4 py-2 bg-green-700 text-white text-xs font-semibold rounded-lg hover:bg-green-800 disabled:opacity-50 cursor-pointer"
              >
                {savingOverride ? 'Salvando...' : 'Confirmar Regularização'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Delete Confirmation Modal */}
      {deleteTarget && isAdminMaster && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Excluir prestação de contas
              </h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-sm">
              <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                <span>
                  O protocolo <strong className="font-mono">{deleteTarget.protocol}</strong> de{' '}
                  <strong>{deleteTarget.userName}</strong> será excluído permanentemente, a chave da NF-e será liberada e o status do servidor voltará para <strong>Não enviado</strong> para permitir novo envio.
                </span>
              </div>

              <div>
                <label htmlFor="admin-delete-reason" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Justificativa para o histórico de auditoria (opcional)
                </label>
                <textarea
                  id="admin-delete-reason"
                  rows={3}
                  maxLength={900}
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Ex.: Liberação solicitada pelo servidor para envio de NF-e corrigida."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:border-faetec-700"
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 border border-slate-300 bg-white text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 bg-red-600 text-white text-xs font-semibold rounded-lg hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {deleting ? 'Excluindo...' : 'Confirmar exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
