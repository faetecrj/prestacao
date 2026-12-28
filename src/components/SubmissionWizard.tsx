import { useState, useRef, type ChangeEvent, type DragEvent } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Upload,
  FileText,
  ArrowRight,
  ArrowLeft,
  Loader2,
  Bell,
  Clock,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  STATUS_LABELS,
  computeSubmissionEndDate,
  formatBRL,
  formatCpf,
  formatDateBR,
  formatDateTimeBR,
  type AiAnalysisResult,
  type DecreeSettings,
  type InvoiceItem,
  type NotificationRecord,
  type Submission,
  type UserProfile,
} from '../types';
import {
  checkDuplicateInvoice,
  computeSha256,
  createSubmission,
  createThumbnailFromImage,
  fileToBase64,
  markNotificationAsRead,
  submitAppeal,
} from '../lib/firestoreService';

interface Props {
  user: UserProfile;
  settings: DecreeSettings;
  ownSubmissions: Submission[];
  ownNotifications: NotificationRecord[];
  onRefreshUser: () => void;
  onNotifyToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const TERM_DECLARATIONS = [
  'I — Ciência quanto à natureza indenizatória, à parcela única e ao caráter extraordinário da cota tecnológica (R$ 5.000,00).',
  'II — Declaração de que os recursos recebidos foram destinados à aquisição de pelo menos um dos equipamentos previstos no Art. 2º (tablet, notebook ou computador desktop), observadas as especificações mínimas do Anexo Único.',
  'III — Ciência quanto à obrigação de comprovar as despesas no prazo e na forma do Art. 6º e de restituir ao erário o valor não comprovado ou irregular, na forma do Art. 7º.',
  'IV — Assunção de responsabilidade administrativa, civil e penal pela veracidade das informações e dos documentos fiscais apresentados.',
];

export function SubmissionWizard({
  user,
  settings,
  ownSubmissions,
  ownNotifications,
  onRefreshUser,
  onNotifyToast,
}: Props) {
  const latestSubmission = ownSubmissions[0] ?? null;
  const submissionEndDate = computeSubmissionEndDate(
    settings.submissionStartDate,
    settings.submissionDeadlineDays
  );

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [cpf, setCpf] = useState(user.cpf || '');
  const [matricula, setMatricula] = useState(user.matricula || '');
  const [acceptedChecks, setAcceptedChecks] = useState<boolean[]>([false, false, false, false]);

  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<AiAnalysisResult | null>(null);
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [previewThumb, setPreviewThumb] = useState('');
  const [fileName, setFileName] = useState('');
  const [fileHash, setFileHash] = useState('');
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [showAppealForm, setShowAppealForm] = useState(false);
  const [appealNotes, setAppealNotes] = useState('');
  const [dragOver, setDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const allTermAccepted = acceptedChecks.every(Boolean);
  const cpfDigits = cpf.replace(/\D/g, '');

  const processFile = async (file: File) => {
    setAnalyzeError(null);
    setDuplicateWarning(null);

    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      setAnalyzeError('Formato inválido. Envie uma imagem (JPG, PNG ou WEBP) ou PDF da Nota Fiscal.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setAnalyzeError('O arquivo ultrapassa o limite de 10 MB.');
      return;
    }

    setAnalyzing(true);
    try {
      const [base64, thumb] = await Promise.all([
        fileToBase64(file),
        createThumbnailFromImage(file),
      ]);
      const hash = await computeSha256(base64);

      const response = await fetch('/api/analyze-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileBase64: base64,
          mimeType: file.type,
          expectedUserName: user.displayName,
          expectedUserCpf: cpf,
          eligibleStartDate: settings.eligibleStartDate,
          submissionEndDate,
          quotaAmount: settings.quotaAmount,
          tabletMinRamGb: settings.tabletMinRamGb,
        }),
      });

      const data = (await response.json()) as { analysis?: AiAnalysisResult; error?: string };
      if (!response.ok || !data.analysis) {
        throw new Error(data.error || 'Falha na análise automática da Nota Fiscal.');
      }

      const ai = data.analysis;
      setAnalysis(ai);
      setItems(ai.items || []);
      setPreviewThumb(thumb);
      setFileName(file.name);
      setFileHash(hash);

      // Verify duplicate key immediately
      const dup = await checkDuplicateInvoice(
        ai.invoiceAccessKey,
        ai.issuerCnpj,
        ai.invoiceNumber,
        user.uid
      );
      if (dup.duplicate) {
        setDuplicateWarning(
          'Atenção: esta Nota Fiscal já consta registrada em outra prestação de contas (Art. 6º § 6º). O envio será bloqueado.'
        );
      }

      if (!showAppealForm) {
        setStep(3);
      }
      onNotifyToast('Nota Fiscal analisada com sucesso pela IA.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao analisar arquivo.';
      setAnalyzeError(msg);
      onNotifyToast(msg, 'error');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void processFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void processFile(file);
    }
  };

  const handleFinalSubmit = async () => {
    if (!analysis) return;
    if (duplicateWarning) {
      onNotifyToast(duplicateWarning, 'error');
      return;
    }
    setSubmitting(true);
    try {
      await createSubmission({
        user,
        cpf,
        matricula,
        analysis,
        items,
        quotaAmount: settings.quotaAmount,
        previewThumbnail: previewThumb,
        fileName,
        fileHash,
      });
      onNotifyToast('Prestação de contas enviada com sucesso!', 'success');
      onRefreshUser();
      setAnalysis(null);
      setItems([]);
      setPreviewThumb('');
      setStep(1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível enviar a prestação.';
      onNotifyToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAppealSubmit = async () => {
    if (!latestSubmission) return;
    if (appealNotes.trim().length < 10 && !analysis) {
      onNotifyToast('Descreva sua justificativa/recurso ou anexe nova NF-e.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await submitAppeal(
        user,
        latestSubmission,
        appealNotes.trim(),
        analysis || undefined,
        analysis ? items : undefined,
        settings.quotaAmount,
        previewThumb || undefined,
        fileName || undefined,
        fileHash || undefined
      );
      onNotifyToast('Recurso / documentação complementar protocolado!', 'success');
      setShowAppealForm(false);
      setAppealNotes('');
      setAnalysis(null);
      setItems([]);
      onRefreshUser();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao enviar recurso.';
      onNotifyToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const eligibleSum = items
    .filter((i) => i.eligible && i.category !== 'nao_permitido')
    .reduce((acc, i) => acc + (Number(i.totalPrice) || 0), 0);
  const reimbursedPreview = Math.min(eligibleSum, settings.quotaAmount);
  const refundPreview = Math.max(0, settings.quotaAmount - reimbursedPreview);
  const excessPreview = Math.max(0, eligibleSum - settings.quotaAmount);

  const statusTone = (status: Submission['status']) => {
    switch (status) {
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

  const unreadNotifs = ownNotifications.filter((n) => !n.readByUser);

  return (
    <div className="space-y-8 max-w-5xl">
      {/* Unread In-App Notifications */}
      {unreadNotifs.length > 0 && (
        <section className="bg-white border border-amber-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-900 font-semibold text-sm">
              <Bell className="w-4 h-4 shrink-0 text-amber-600" />
              <span>Avisos importantes ({unreadNotifs.length})</span>
            </div>
          </div>
          <div className="divide-y divide-slate-100">
            {unreadNotifs.slice(0, 5).map((notif) => (
              <div key={notif.id} className="px-5 py-4 flex items-start justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <p className="text-sm font-semibold text-slate-900">{notif.subject}</p>
                  <p className="text-xs text-slate-600 whitespace-pre-line leading-relaxed">
                    {notif.bodySummary}
                  </p>
                  <p className="text-xs text-slate-400">
                    {notif.channel === 'gmail' ? 'Enviado via Gmail' : 'Notificação do sistema'} ·{' '}
                    {formatDateTimeBR(notif.createdAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void markNotificationAsRead(notif.id)}
                  className="text-xs font-medium text-faetec-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Marcar como lido
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Existing Submission Summary View */}
      {latestSubmission && !showAppealForm ? (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs text-slate-500">
                  Protocolo <span className="font-mono font-semibold text-slate-800">{latestSubmission.protocol}</span> · Enviado em {formatDateTimeBR(latestSubmission.createdAt)}
                </p>
                <h2 className="text-xl font-bold text-slate-900 mt-1">
                  Situação:{' '}
                  <span className={statusTone(latestSubmission.status)}>
                    {STATUS_LABELS[latestSubmission.status]}
                  </span>
                </h2>
              </div>

              {(latestSubmission.status === 'irregular' ||
                latestSubmission.status === 'recurso' ||
                latestSubmission.status === 'pendente') && (
                <button
                  type="button"
                  onClick={() => {
                    setShowAppealForm(true);
                    setAnalysis(null);
                    setAnalyzeError(null);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-faetec-700 text-white text-sm font-semibold rounded-lg hover:bg-faetec-800 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Enviar recurso / nova NF-e</span>
                </button>
              )}
            </div>

            {/* Appeal Deadline Notice */}
            {latestSubmission.status === 'irregular' && latestSubmission.appealDeadline && (
              <div className="px-6 py-3.5 bg-red-50 border-b border-red-200 flex items-center gap-3 text-sm text-red-900">
                <Clock className="w-4 h-4 shrink-0 text-red-600" />
                <span>
                  Prazo recursal (Art. 7º § 1º): apresente defesa ou documentação complementar até{' '}
                  <strong className="font-mono">{formatDateBR(latestSubmission.appealDeadline)}</strong>.
                </span>
              </div>
            )}

            {/* Manual Override Banner */}
            {latestSubmission.manualOverride && (
              <div className="px-6 py-4 bg-green-50 border-b border-green-200 flex items-start gap-3 text-sm text-green-900">
                <ShieldCheck className="w-5 h-5 shrink-0 text-green-600 mt-0.5" />
                <div>
                  <p className="font-semibold">
                    Regularizado manualmente por {latestSubmission.overrideByEmail}
                  </p>
                  <p className="text-xs text-green-800 mt-1">
                    Justificativa: {latestSubmission.overrideReason}
                  </p>
                </div>
              </div>
            )}

            {/* Financial KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 border-b border-slate-200">
              <div className="p-5">
                <p className="text-xs text-slate-500">Valor na NF-e</p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {formatBRL(latestSubmission.totalAmount)}
                </p>
              </div>
              <div className="p-5">
                <p className="text-xs text-slate-500">Valor atestado</p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {formatBRL(latestSubmission.reimbursementAmount)}
                </p>
              </div>
              <div className="p-5">
                <p className="text-xs text-slate-500">Diferença a restituir</p>
                <p
                  className={`text-lg font-bold font-mono tabular-nums mt-1 ${
                    latestSubmission.refundDue > 0 ? 'text-red-700' : 'text-green-700'
                  }`}
                >
                  {formatBRL(latestSubmission.refundDue)}
                </p>
              </div>
              <div className="p-5">
                <p className="text-xs text-slate-500">NF-e / Emissão</p>
                <p className="text-sm font-semibold font-mono tabular-nums text-slate-900 mt-1.5">
                  {latestSubmission.invoiceNumber} · {formatDateBR(latestSubmission.issueDate)}
                </p>
              </div>
            </div>

            {/* AI Summary & Issues */}
            <div className="p-6 space-y-5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 mb-1.5">Parecer da análise técnica (IA)</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {latestSubmission.aiAnalysis.summary}
                </p>
              </div>

              {latestSubmission.aiAnalysis.issues.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-red-800">Irregularidades sinalizadas</h4>
                  <ul className="space-y-1.5">
                    {latestSubmission.aiAnalysis.issues.map((issue, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2 text-sm text-red-800 bg-red-50 border border-red-100 rounded-lg px-3.5 py-2.5"
                      >
                        <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                        <span>{issue}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Items Table */}
              <div>
                <h3 className="text-sm font-bold text-slate-900 mb-2">Equipamentos identificados</h3>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                      <tr>
                        <th className="text-left px-4 py-2.5 font-semibold">Item / Modelo</th>
                        <th className="text-left px-4 py-2.5 font-semibold">Categoria</th>
                        <th className="text-left px-4 py-2.5 font-semibold">Especificações</th>
                        <th className="text-right px-4 py-2.5 font-semibold">Valor</th>
                        <th className="text-left px-4 py-2.5 font-semibold">Situação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {latestSubmission.items.map((it, i) => (
                        <tr key={i} className="hover:bg-slate-50/60">
                          <td className="px-4 py-3 font-medium text-slate-900">
                            {it.brandModel || it.description}
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            {CATEGORY_LABELS[it.category]}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600 max-w-xs">
                            {it.detectedSpecs || '—'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {formatBRL(it.totalPrice)}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {it.eligible ? (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Elegível
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
                                <XCircle className="w-3.5 h-3.5" /> Irregular
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {latestSubmission.previewThumbnail && (
                <div>
                  <h3 className="text-sm font-bold text-slate-900 mb-2">Prévia do comprovante anexado</h3>
                  <img
                    src={latestSubmission.previewThumbnail}
                    alt="Nota fiscal enviada"
                    className="max-h-72 rounded-lg border border-slate-200 object-contain bg-slate-50"
                  />
                </div>
              )}
            </div>
          </section>
        </div>
      ) : (
        /* New Submission Wizard OR Appeal Form */
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                {showAppealForm
                  ? `Recurso / Complementação — ${latestSubmission?.protocol ?? ''}`
                  : 'Nova Prestação de Contas'}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Cota de {formatBRL(settings.quotaAmount)} · Despesas elegíveis a partir de{' '}
                {formatDateBR(settings.eligibleStartDate)} até {formatDateBR(submissionEndDate)}
              </p>
            </div>
            {showAppealForm && (
              <button
                type="button"
                onClick={() => setShowAppealForm(false)}
                className="text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Voltar ao protocolo
              </button>
            )}
          </div>

          {!showAppealForm && (
            <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-6 text-xs font-medium overflow-x-auto">
              {[
                { n: 1, label: '01. Identificação e Termo' },
                { n: 2, label: '02. Upload da NF-e' },
                { n: 3, label: '03. Conferência e Envio' },
              ].map((s) => (
                <button
                  key={s.n}
                  type="button"
                  onClick={() => {
                    if (s.n === 1) setStep(1);
                    if (s.n === 2 && allTermAccepted && cpfDigits.length === 11) setStep(2);
                    if (s.n === 3 && analysis) setStep(3);
                  }}
                  className={`whitespace-nowrap pb-1 border-b-2 transition-colors cursor-pointer ${
                    step === s.n
                      ? 'border-faetec-700 text-faetec-700 font-semibold'
                      : 'border-transparent text-slate-500'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          <div className="p-6">
            {/* Step 1: Identity & Art. 5 Term */}
            {!showAppealForm && step === 1 && (
              <div className="space-y-6">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="cpf-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      CPF do servidor (mesmo constante na NF-e)
                    </label>
                    <input
                      id="cpf-input"
                      type="text"
                      placeholder="000.000.000-00"
                      value={cpf}
                      onChange={(e) => setCpf(formatCpf(e.target.value))}
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:border-faetec-700"
                    />
                  </div>
                  <div>
                    <label htmlFor="matricula-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Matrícula funcional (opcional)
                    </label>
                    <input
                      id="matricula-input"
                      type="text"
                      placeholder="Ex.: 1234567-8"
                      value={matricula}
                      onChange={(e) => setMatricula(e.target.value.slice(0, 30))}
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:border-faetec-700"
                    />
                  </div>
                </div>

                <div className="border-t border-slate-200 pt-5 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Termo de Responsabilidade e Adesão (Art. 5º do Decreto nº 50.585/2026)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Marque todas as declarações abaixo para prosseguir com o envio do comprovante.
                    </p>
                  </div>
                  {TERM_DECLARATIONS.map((text, idx) => (
                    <label
                      key={idx}
                      className={`flex items-start gap-3 p-3.5 rounded-lg border transition-colors cursor-pointer ${
                        acceptedChecks[idx]
                          ? 'border-faetec-700/40 bg-faetec-50/50'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={acceptedChecks[idx]}
                        onChange={() =>
                          setAcceptedChecks((prev) => prev.map((v, i) => (i === idx ? !v : v)))
                        }
                        className="mt-1 w-4 h-4 accent-faetec-700 shrink-0"
                      />
                      <span className="text-xs text-slate-700 leading-relaxed">{text}</span>
                    </label>
                  ))}
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    disabled={!allTermAccepted || cpfDigits.length !== 11}
                    onClick={() => setStep(2)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-faetec-700 text-white text-sm font-semibold rounded-lg hover:bg-faetec-800 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <span>Continuar para envio da NF-e</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Step 2 (or Appeal upload) */}
            {(showAppealForm || step === 2) && (
              <div className="space-y-6">
                {showAppealForm && (
                  <div>
                    <label htmlFor="appeal-notes" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Justificativa / razões do recurso (Art. 7º § 1º)
                    </label>
                    <textarea
                      id="appeal-notes"
                      rows={4}
                      value={appealNotes}
                      onChange={(e) => setAppealNotes(e.target.value)}
                      maxLength={1400}
                      placeholder="Explique as correções realizadas ou envie abaixo uma nova Nota Fiscal legível/substitutiva..."
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-faetec-700"
                    />
                  </div>
                )}

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleDrop}
                  onClick={() => !analyzing && fileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors cursor-pointer ${
                    dragOver
                      ? 'border-faetec-700 bg-faetec-50'
                      : 'border-slate-300 bg-slate-50/70 hover:border-faetec-600'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  {analyzing ? (
                    <div className="flex flex-col items-center gap-3 py-4">
                      <Loader2 className="w-9 h-9 text-faetec-700 animate-spin" />
                      <p className="text-sm font-semibold text-slate-900">
                        Analisando Nota Fiscal com Inteligência Artificial...
                      </p>
                      <p className="text-xs text-slate-500 max-w-md">
                        Verificando titularidade, data de emissão, valor, garantia e especificações mínimas do Anexo Único (incluindo RAM física mínima de {settings.tabletMinRamGb} GB para tablets).
                      </p>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-3 py-2">
                      <div className="w-12 h-12 rounded-xl bg-faetec-100 text-faetec-700 flex items-center justify-center">
                        <Upload className="w-6 h-6" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {showAppealForm
                            ? 'Anexe uma nova NF-e ou comprovante complementar (opcional)'
                            : 'Clique para selecionar ou arraste sua Nota Fiscal (NF-e / DANFE)'}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          Aceita PDF, JPG, PNG ou WEBP · Máximo 10 MB
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {analyzeError && (
                  <div className="flex items-start gap-2.5 p-4 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800">
                    <AlertTriangle className="w-5 h-5 shrink-0 text-red-600 mt-0.5" />
                    <span>{analyzeError}</span>
                  </div>
                )}

                {showAppealForm && analysis && (
                  <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 text-sm space-y-1.5">
                    <p className="font-semibold text-slate-900">
                      Nova NF-e analisada: {analysis.invoiceNumber || 'S/N'} · {formatBRL(analysis.totalAmount)}
                    </p>
                    <p className="text-xs text-slate-600">{analysis.summary}</p>
                  </div>
                )}

                <div className="flex items-center justify-between pt-2">
                  {!showAppealForm ? (
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="inline-flex items-center gap-2 px-4 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Voltar</span>
                    </button>
                  ) : (
                    <span />
                  )}

                  {showAppealForm && (
                    <button
                      type="button"
                      disabled={submitting || analyzing}
                      onClick={() => void handleAppealSubmit()}
                      className="inline-flex items-center gap-2 px-5 py-2.5 bg-faetec-700 text-white text-sm font-semibold rounded-lg hover:bg-faetec-800 disabled:opacity-50 cursor-pointer"
                    >
                      <span>{submitting ? 'Enviando...' : 'Protocolar recurso'}</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Step 3: Review AI Verification & Submit */}
            {!showAppealForm && step === 3 && analysis && (
              <div className="space-y-6">
                {duplicateWarning && (
                  <div className="flex items-start gap-3 p-4 rounded-lg border border-red-300 bg-red-50 text-red-900 text-sm">
                    <XCircle className="w-5 h-5 shrink-0 text-red-600 mt-0.5" />
                    <span>{duplicateWarning}</span>
                  </div>
                )}

                {/* Result Banner */}
                <div
                  className={`p-4 rounded-xl border flex items-start gap-3 ${
                    analysis.recommendedStatus === 'regular' && analysis.issues.length === 0
                      ? 'bg-green-50 border-green-200 text-green-900'
                      : analysis.recommendedStatus === 'em_analise'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  {analysis.recommendedStatus === 'regular' && analysis.issues.length === 0 ? (
                    <CheckCircle2 className="w-5 h-5 shrink-0 text-green-600 mt-0.5" />
                  ) : analysis.recommendedStatus === 'em_analise' ? (
                    <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600 mt-0.5" />
                  ) : (
                    <XCircle className="w-5 h-5 shrink-0 text-red-600 mt-0.5" />
                  )}
                  <div className="space-y-1">
                    <p className="text-sm font-bold">
                      {analysis.recommendedStatus === 'regular' && analysis.issues.length === 0
                        ? 'Pré-análise IA: Regular e conforme ao Decreto nº 50.585/2026'
                        : analysis.recommendedStatus === 'em_analise'
                          ? 'Pré-análise IA: Requer conferência complementar pela comissão'
                          : 'Pré-análise IA: Irregularidades encontradas na Nota Fiscal'}
                    </p>
                    <p className="text-xs leading-relaxed opacity-90">{analysis.summary}</p>
                  </div>
                </div>

                {/* Extracted Invoice Fields */}
                <div className="grid sm:grid-cols-3 gap-4 border border-slate-200 rounded-lg p-4 bg-slate-50/50 text-xs">
                  <div>
                    <span className="text-slate-500 block">Emitente</span>
                    <span className="font-semibold text-slate-900">{analysis.issuerName || '—'}</span>
                    <span className="font-mono text-slate-500 block mt-0.5">{analysis.issuerCnpj || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">NF-e / Data</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {analysis.invoiceNumber || 'S/N'} · {formatDateBR(analysis.issueDate)}
                    </span>
                    <span className="font-mono text-slate-500 block truncate mt-0.5">
                      {analysis.invoiceAccessKey || 'Chave não identificada'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Destinatário na NF-e</span>
                    <span className="font-semibold text-slate-900">{analysis.buyerNameOnInvoice || '—'}</span>
                    <span className="font-mono text-slate-500 block mt-0.5">{analysis.buyerCpfOnInvoice || '—'}</span>
                  </div>
                </div>

                {/* Financial Balance */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 border-y border-slate-200 py-4">
                  <div>
                    <p className="text-xs text-slate-500">Total elegível</p>
                    <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                      {formatBRL(eligibleSum)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Compensado pela cota</p>
                    <p className="text-base font-bold font-mono tabular-nums text-faetec-700">
                      {formatBRL(reimbursedPreview)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Excedente (servidor)</p>
                    <p className="text-base font-bold font-mono tabular-nums text-slate-700">
                      {formatBRL(excessPreview)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Diferença a restituir</p>
                    <p
                      className={`text-base font-bold font-mono tabular-nums ${
                        refundPreview > 0 ? 'text-red-700' : 'text-green-700'
                      }`}
                    >
                      {formatBRL(refundPreview)}
                    </p>
                  </div>
                </div>

                {/* Checked Rules Checklist */}
                <div className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">Checklist do Decreto nº 50.585/2026</h3>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                    {analysis.checkedRules.map((r, i) => (
                      <div key={i} className="px-4 py-2.5 flex items-start gap-3 text-xs bg-white">
                        {r.status === 'ok' ? (
                          <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0 mt-0.5" />
                        ) : r.status === 'alerta' ? (
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <span className="font-semibold text-slate-900">{r.rule}: </span>
                          <span className="text-slate-600">{r.detail}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="inline-flex items-center gap-2 px-4 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    <FileText className="w-4 h-4" />
                    <span>Trocar arquivo</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting || Boolean(duplicateWarning)}
                    onClick={() => void handleFinalSubmit()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-faetec-700 text-white text-sm font-semibold rounded-lg hover:bg-faetec-800 disabled:opacity-50 cursor-pointer"
                  >
                    {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{submitting ? 'Registrando protocolo...' : 'Confirmar e enviar prestação'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
