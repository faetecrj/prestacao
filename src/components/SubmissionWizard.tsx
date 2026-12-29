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
  ExternalLink,
  FolderOpen,
  Download,
  Printer,
  Paperclip,
  Trash2,
  X,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  STATUS_LABELS,
  computeSubmissionEndDate,
  computeUserPortfolioSummary,
  formatBRL,
  formatCpf,
  formatDateBR,
  formatDateTimeBR,
  isPeripheralEligibleWithDesktop,
  safeExternalUrl,
  type AiAnalysisResult,
  type AuthorizedModel,
  type DecreeSettings,
  type DriveFileEntry,
  type InvoiceItem,
  type NotificationRecord,
  type Submission,
  type UserProfile,
} from '../types';
import { getAuthIdToken } from '../lib/firebase';
import {
  attachDriveFilesToSubmission,
  autoRegisterDatasheetModels,
  canUserDeleteSubmission,
  checkDuplicateInvoice,
  computeEligibleAmountWithTaxes,
  computeSha256,
  createSubmission,
  createThumbnailFromImage,
  deleteSubmissionAndReset,
  fileToBase64,
  markNotificationAsRead,
  submitAppeal,
} from '../lib/firestoreService';
import {
  DRIVE_ROOT_FOLDER_NAME,
  downloadDriveImageAsDataUrl,
  sanitizeCpfFolderName,
  uploadFileToUserDriveFolder,
} from '../lib/drive';
import { exportMySubmissionPdf } from '../lib/exportReports';

interface Props {
  user: UserProfile;
  settings: DecreeSettings;
  authorizedModels: AuthorizedModel[];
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
  authorizedModels,
  ownSubmissions,
  ownNotifications,
  onRefreshUser,
  onNotifyToast,
}: Props) {
  const [selectedSubId, setSelectedSubId] = useState<string | null>(null);
  const [addingAnother, setAddingAnother] = useState(false);

  const portfolio = computeUserPortfolioSummary(ownSubmissions, settings.quotaAmount);
  const latestSubmission =
    (selectedSubId ? ownSubmissions.find((s) => s.id === selectedSubId) : null) ??
    ownSubmissions[0] ??
    null;
  const activeBreakdown = latestSubmission
    ? portfolio.perSubmission.find((p) => p.submission.id === latestSubmission.id) ?? null
    : null;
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
  const [pendingInvoiceFile, setPendingInvoiceFile] = useState<File | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [uploadStatusMsg, setUploadStatusMsg] = useState<string | null>(null);
  const [showAppealForm, setShowAppealForm] = useState(false);
  const [appealNotes, setAppealNotes] = useState('');
  const [manufacturerInfo, setManufacturerInfo] = useState('');
  const [manufacturerDatasheetUrl, setManufacturerDatasheetUrl] = useState('');
  const [supplementFiles, setSupplementFiles] = useState<File[]>([]);
  const [uploadingExtraDrive, setUploadingExtraDrive] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deletingSub, setDeletingSub] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const supplementInputRef = useRef<HTMLInputElement>(null);
  const quickDriveInputRef = useRef<HTMLInputElement>(null);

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

      const activeCatalogPayload = authorizedModels
        .filter((m) => m.active)
        .slice(0, 300)
        .map((m) => ({
          id: m.id,
          manufacturer: m.manufacturer,
          model: m.model,
          normalizedKey: m.normalizedKey,
          category: m.category,
          specsSummary: m.specsSummary,
          datasheetUrl: m.datasheetUrl,
        }));

      const idToken = await getAuthIdToken();
      if (!idToken) {
        throw new Error('Sessão expirada. Faça login novamente para analisar a Nota Fiscal.');
      }

      const response = await fetch('/api/analyze-invoice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          fileBase64: base64,
          mimeType: file.type,
          expectedUserName: user.displayName,
          expectedUserCpf: cpf,
          eligibleStartDate: settings.eligibleStartDate,
          submissionEndDate,
          quotaAmount: settings.quotaAmount,
          tabletMinRamGb: settings.tabletMinRamGb,
          authorizedModels: activeCatalogPayload,
          hasExistingDesktop: portfolio.hasDesktop,
          existingEligibleAmount: portfolio.eligibleAmount,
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
      setPendingInvoiceFile(file);

      // Verify duplicate key immediately (blocks same NF-e even for same user on new upload)
      const dup = await checkDuplicateInvoice(
        ai.invoiceAccessKey,
        ai.issuerCnpj,
        ai.invoiceNumber,
        user.uid,
        showAppealForm ? latestSubmission?.id : undefined
      );
      if (dup.duplicate) {
        setDuplicateWarning(
          dup.sameUserDuplicate
            ? 'Atenção: você já enviou esta mesma Nota Fiscal em outra prestação. Envie uma NF-e diferente para somar o valor.'
            : 'Atenção: esta Nota Fiscal já consta registrada em outra prestação de contas (Art. 6º § 6º). O envio será bloqueado.'
        );
      }

      // Immediately persist validated datasheet models to Authorized Models catalog
      // even if the user does not complete the submission.
      if (ai.newlyAuthorizedModels && ai.newlyAuthorizedModels.length > 0) {
        try {
          const added = await autoRegisterDatasheetModels(user, ai.newlyAuthorizedModels);
          if (added > 0) {
            onNotifyToast(
              `${added} modelo(s) validado(s) via datasheet já foi(ram) adicionado(s) à lista de equipamentos autorizados.`,
              'info'
            );
          }
        } catch {
          // non-blocking
        }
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

  const isDrivePermissionOrAuthError = (err: unknown): boolean => {
    if (err && typeof err === 'object' && 'code' in err) {
      const code = (err as { code?: unknown }).code;
      if (
        code === 401 ||
        code === 403 ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/popup-blocked' ||
        code === 'auth/cancelled-popup-request'
      ) {
        return true;
      }
    }
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    return (
      msg.includes('permiss') ||
      msg.includes('403') ||
      msg.includes('401') ||
      msg.includes('unauthorized') ||
      msg.includes('autorização') ||
      msg.includes('popup')
    );
  };

  const handleFinalSubmit = async () => {
    if (!analysis) return;
    if (duplicateWarning) {
      onNotifyToast(duplicateWarning, 'error');
      return;
    }
    setSubmitting(true);
    setUploadStatusMsg(null);
    let driveFolderId = '';
    let driveFolderUrl = '';
    let driveFileId = '';
    let driveFileUrl = '';
    let driveFileMimeType = '';
    const driveFiles: DriveFileEntry[] = [];

    let driveErrorOccurred = false;

    try {
      if (pendingInvoiceFile) {
        try {
          setUploadStatusMsg(
            `Salvando NF-e no Google Drive (${DRIVE_ROOT_FOLDER_NAME}/${sanitizeCpfFolderName(cpf)})...`
          );
          const uploaded = await uploadFileToUserDriveFolder({
            file: pendingInvoiceFile,
            cpf,
            kind: 'nota_fiscal',
          });
          driveFolderId = uploaded.folderId;
          driveFolderUrl = uploaded.folderUrl;
          driveFileId = uploaded.fileEntry.id;
          driveFileUrl = uploaded.fileEntry.webViewLink;
          driveFileMimeType = uploaded.fileEntry.mimeType;
          driveFiles.push(uploaded.fileEntry);
        } catch (driveErr) {
          driveErrorOccurred = true;
          driveFolderId = '';
          driveFolderUrl = '';
          driveFileId = '';
          driveFileUrl = '';
          driveFileMimeType = '';
          const driveMsg = isDrivePermissionOrAuthError(driveErr)
            ? 'Sem permissão para gravar no Google Drive agora.'
            : driveErr instanceof Error
              ? driveErr.message
              : 'Não foi possível enviar o arquivo ao Google Drive agora.';
          onNotifyToast(
            `${driveMsg} A prestação será gravada mesmo assim no sistema.`,
            'info'
          );
        }
      }

      setUploadStatusMsg('Registrando protocolo no sistema...');
      const created = await createSubmission({
        user,
        cpf,
        matricula,
        analysis,
        items,
        quotaAmount: settings.quotaAmount,
        previewThumbnail: previewThumb,
        fileName,
        fileHash,
        driveFolderId,
        driveFolderUrl,
        driveFileId,
        driveFileUrl,
        driveFileMimeType,
        driveFiles,
        existingSubmissions: ownSubmissions,
      });
      onNotifyToast(
        driveFileId
          ? 'Nota Fiscal enviada, somada ao seu processo e salva no Google Drive!'
          : driveErrorOccurred
            ? 'Nota Fiscal gravada no sistema! O arquivo não pôde ser salvo no Google Drive agora e pode ser reenviado depois.'
            : 'Nota Fiscal enviada e contabilizada com sucesso!',
        'success'
      );
      onRefreshUser();
      setSelectedSubId(created.id);
      setAddingAnother(false);
      setAnalysis(null);
      setItems([]);
      setPreviewThumb('');
      setPendingInvoiceFile(null);
      setStep(1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível enviar a prestação.';
      onNotifyToast(msg, 'error');
    } finally {
      setSubmitting(false);
      setUploadStatusMsg(null);
    }
  };

  const handleAppealSubmit = async () => {
    if (!latestSubmission) return;
    const hasText =
      appealNotes.trim().length >= 5 ||
      manufacturerInfo.trim().length >= 5 ||
      manufacturerDatasheetUrl.trim().length >= 8;
    if (!hasText && !analysis && supplementFiles.length === 0) {
      onNotifyToast(
        'Reenvie a NF-e, anexe documentos do fabricante ou descreva as informações complementares.',
        'error'
      );
      return;
    }

    setSubmitting(true);
    setUploadStatusMsg(null);
    const targetCpf = latestSubmission.userCpf || cpf || user.cpf;
    let driveFolderId = latestSubmission.driveFolderId || '';
    let driveFolderUrl = latestSubmission.driveFolderUrl || '';
    let driveFileId = '';
    let driveFileUrl = '';
    let driveFileMimeType = '';
    const mergedDriveFiles: DriveFileEntry[] = [...(latestSubmission.driveFiles || [])];
    let driveErrorOccurred = false;
    let drivePermissionFailed = false;

    try {
      if (pendingInvoiceFile) {
        try {
          setUploadStatusMsg(
            `Salvando nova NF-e em ${DRIVE_ROOT_FOLDER_NAME}/${sanitizeCpfFolderName(targetCpf)}...`
          );
          const up = await uploadFileToUserDriveFolder({
            file: pendingInvoiceFile,
            cpf: targetCpf,
            kind: 'nota_fiscal',
            protocol: latestSubmission.protocol,
          });
          driveFolderId = up.folderId;
          driveFolderUrl = up.folderUrl;
          driveFileId = up.fileEntry.id;
          driveFileUrl = up.fileEntry.webViewLink;
          driveFileMimeType = up.fileEntry.mimeType;
          mergedDriveFiles.push(up.fileEntry);
        } catch (driveErr) {
          driveErrorOccurred = true;
          if (isDrivePermissionOrAuthError(driveErr)) {
            drivePermissionFailed = true;
          }
          onNotifyToast(
            isDrivePermissionOrAuthError(driveErr)
              ? 'Sem permissão no Google Drive agora — a atualização será gravada mesmo assim no sistema.'
              : driveErr instanceof Error
                ? `${driveErr.message} (a atualização será gravada mesmo assim no sistema).`
                : 'Falha temporária no envio da NF-e ao Google Drive. A atualização será salva mesmo assim.',
            'info'
          );
        }
      }

      if (!drivePermissionFailed) {
        for (const extraFile of supplementFiles.slice(0, 4)) {
          try {
            setUploadStatusMsg(`Enviando complemento "${extraFile.name}" ao Google Drive...`);
            const up = await uploadFileToUserDriveFolder({
              file: extraFile,
              cpf: targetCpf,
              kind: 'complemento_fabricante',
              protocol: latestSubmission.protocol,
            });
            driveFolderId = up.folderId;
            driveFolderUrl = up.folderUrl;
            mergedDriveFiles.push(up.fileEntry);
          } catch (driveErr) {
            driveErrorOccurred = true;
            if (isDrivePermissionOrAuthError(driveErr)) {
              drivePermissionFailed = true;
              onNotifyToast(
                'Sem permissão no Google Drive para anexos — a atualização será gravada mesmo assim no sistema.',
                'info'
              );
              break;
            }
            onNotifyToast(
              driveErr instanceof Error
                ? `Não foi possível enviar "${extraFile.name}" ao Google Drive: ${driveErr.message} (seguindo com a gravação no sistema).`
                : `Não foi possível enviar "${extraFile.name}" ao Google Drive (seguindo com a gravação no sistema).`,
              'info'
            );
          }
        }
      }

      setUploadStatusMsg('Salvando atualização do protocolo...');
      await submitAppeal(
        user,
        latestSubmission,
        appealNotes.trim(),
        analysis || undefined,
        analysis ? items : undefined,
        settings.quotaAmount,
        previewThumb || undefined,
        fileName || undefined,
        fileHash || undefined,
        {
          manufacturerInfo: manufacturerInfo.trim(),
          manufacturerDatasheetUrl: manufacturerDatasheetUrl.trim(),
          driveFolderId: driveFolderId || undefined,
          driveFolderUrl: driveFolderUrl || undefined,
          driveFileId: driveFileId || undefined,
          driveFileUrl: driveFileUrl || undefined,
          driveFileMimeType: driveFileMimeType || undefined,
          driveFiles: mergedDriveFiles,
        }
      );

      onNotifyToast(
        driveErrorOccurred
          ? 'Atualização gravada no sistema! Os arquivos que falharam no Google Drive podem ser reenviados depois.'
          : 'NF-e / informações do fabricante registradas com sucesso!',
        'success'
      );
      setShowAppealForm(false);
      setAppealNotes('');
      setManufacturerInfo('');
      setManufacturerDatasheetUrl('');
      setSupplementFiles([]);
      setPendingInvoiceFile(null);
      setAnalysis(null);
      setItems([]);
      onRefreshUser();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao enviar atualização.';
      onNotifyToast(msg, 'error');
    } finally {
      setSubmitting(false);
      setUploadStatusMsg(null);
    }
  };

  const handleQuickDriveUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !latestSubmission) return;
    if (file.size > 10 * 1024 * 1024) {
      onNotifyToast('O arquivo ultrapassa o limite de 10 MB.', 'error');
      return;
    }
    setUploadingExtraDrive(true);
    try {
      const targetCpf = latestSubmission.userCpf || cpf || user.cpf;
      const up = await uploadFileToUserDriveFolder({
        file,
        cpf: targetCpf,
        kind: latestSubmission.driveFileId ? 'complemento_fabricante' : 'nota_fiscal',
        protocol: latestSubmission.protocol,
      });
      await attachDriveFilesToSubmission(user, latestSubmission, {
        driveFolderId: up.folderId,
        driveFolderUrl: up.folderUrl,
        driveFileId: !latestSubmission.driveFileId ? up.fileEntry.id : undefined,
        driveFileUrl: !latestSubmission.driveFileId ? up.fileEntry.webViewLink : undefined,
        driveFileMimeType: !latestSubmission.driveFileId ? up.fileEntry.mimeType : undefined,
        newFiles: [up.fileEntry],
      });
      onNotifyToast(
        `Arquivo salvo em "${DRIVE_ROOT_FOLDER_NAME}/${sanitizeCpfFolderName(targetCpf)}" no Google Drive!`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao enviar arquivo ao Google Drive.';
      onNotifyToast(msg, 'error');
    } finally {
      setUploadingExtraDrive(false);
    }
  };

  const handleDownloadMyPdf = async () => {
    if (!latestSubmission) return;
    setExportingPdf(true);
    try {
      let fullImage: string | null = null;
      if (
        latestSubmission.driveFileId &&
        latestSubmission.driveFileMimeType?.startsWith('image/')
      ) {
        fullImage = await downloadDriveImageAsDataUrl(
          latestSubmission.driveFileId,
          latestSubmission.driveFileMimeType
        );
      }
      await exportMySubmissionPdf(
        latestSubmission,
        fullImage || latestSubmission.previewThumbnail || undefined
      );
      onNotifyToast('PDF gerado com "Minha Prestação" e a Nota Fiscal armazenada!', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao gerar PDF.';
      onNotifyToast(msg, 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const deletePermission = latestSubmission
    ? canUserDeleteSubmission(user, latestSubmission, settings)
    : null;

  const handleConfirmDeleteSubmission = async () => {
    if (!latestSubmission) return;
    setDeletingSub(true);
    try {
      await deleteSubmissionAndReset(
        user,
        latestSubmission,
        settings,
        deleteReason,
        ownSubmissions
      );
      onNotifyToast(
        ownSubmissions.length > 1
          ? 'Nota Fiscal excluída com sucesso! Os totais consolidados foram recalculados.'
          : 'Prestação excluída com sucesso! Agora você já pode enviar uma nova Nota Fiscal.',
        'success'
      );
      setShowDeleteModal(false);
      setDeleteReason('');
      setShowAppealForm(false);
      setAddingAnother(false);
      setSelectedSubId(null);
      setAnalysis(null);
      setItems([]);
      setPreviewThumb('');
      setPendingInvoiceFile(null);
      setStep(1);
      onRefreshUser();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível excluir a prestação.';
      onNotifyToast(msg, 'error');
    } finally {
      setDeletingSub(false);
    }
  };

  const previewHasDesktop = items.some((i) => i.category === 'desktop' && i.eligible);
  const previewDesktopSatisfied = previewHasDesktop || portfolio.hasDesktop;
  const eligibleSum = computeEligibleAmountWithTaxes(
    items,
    Number(analysis?.totalAmount) || 0,
    previewDesktopSatisfied
  );
  const hasPreviewPendingPeripheral =
    !previewDesktopSatisfied && items.some(isPeripheralEligibleWithDesktop);
  const hasPreviewUnlockedPeripheral =
    previewDesktopSatisfied && items.some(isPeripheralEligibleWithDesktop);
  const willUnlockPreviousPeripherals =
    previewHasDesktop && !portfolio.hasDesktop && portfolio.hasBlockedPeripherals;

  const projectedPreviousEligible = willUnlockPreviousPeripherals
    ? computeUserPortfolioSummary(
        [
          ...ownSubmissions,
          {
            ...(ownSubmissions[0] || {}),
            id: '__preview_desktop__',
            totalAmount: Number(analysis?.totalAmount) || 0,
            items,
          } as Submission,
        ],
        settings.quotaAmount
      ).eligibleAmount - eligibleSum
    : portfolio.eligibleAmount;

  const combinedEligiblePreview = Number((projectedPreviousEligible + eligibleSum).toFixed(2));
  const reimbursedPreview = Math.min(combinedEligiblePreview, settings.quotaAmount);
  const refundPreview = Math.max(0, settings.quotaAmount - reimbursedPreview);
  const excessPreview = Math.max(0, combinedEligiblePreview - settings.quotaAmount);
  const effectivePreviewStatus: 'regular' | 'em_analise' | 'irregular' = (() => {
    if (!analysis) return 'em_analise';
    const hasEligible = items.some((i) => {
      if (i.category === 'nao_permitido') return false;
      if (i.category === 'periferico_desktop') {
        return previewDesktopSatisfied && isPeripheralEligibleWithDesktop(i);
      }
      return Boolean(i.eligible);
    });
    const hasDisqualified = items.some(
      (i) => i.category !== 'nao_permitido' && !i.eligible && !i.peripheralPendingDesktop
    );
    const hasRuleFailure = (analysis.checkedRules || []).some((r) => r.status === 'falha');
    if (
      hasPreviewPendingPeripheral &&
      !hasEligible &&
      analysis.issues.length === 0 &&
      !hasRuleFailure
    ) {
      return 'em_analise';
    }
    if (
      analysis.issues.length === 0 &&
      hasEligible &&
      !hasDisqualified &&
      !hasRuleFailure &&
      (analysis.recommendedStatus === 'regular' ||
        hasPreviewUnlockedPeripheral ||
        (combinedEligiblePreview > settings.quotaAmount &&
          analysis.recommendedStatus !== 'irregular'))
    ) {
      return 'regular';
    }
    return analysis.recommendedStatus === 'em_analise' ? 'em_analise' : 'irregular';
  })();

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
        <section className="no-print bg-white border border-amber-200 rounded-xl overflow-hidden">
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
      {latestSubmission && !showAppealForm && !addingAnother ? (
        <div className="space-y-6">
          {/* Consolidated Portfolio Summary (supports multiple invoices summed + desktop rule) */}
          <section className="no-print bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs text-slate-500">
                  Resumo consolidado · {portfolio.submissionCount}{' '}
                  {portfolio.submissionCount === 1 ? 'Nota Fiscal enviada' : 'Notas Fiscais enviadas'}
                </p>
                <h2 className="text-base font-bold text-slate-900 mt-0.5">
                  Situação geral:{' '}
                  <span className={statusTone(portfolio.combinedStatus === 'nao_enviado' ? 'pendente' : portfolio.combinedStatus)}>
                    {STATUS_LABELS[portfolio.combinedStatus]}
                  </span>
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  const baseCpf = latestSubmission.userCpf || user.cpf || cpf;
                  const baseMatricula = latestSubmission.userMatricula || user.matricula || matricula;
                  setCpf(baseCpf);
                  setMatricula(baseMatricula);
                  setAcceptedChecks([true, true, true, true]);
                  setAnalysis(null);
                  setItems([]);
                  setPreviewThumb('');
                  setPendingInvoiceFile(null);
                  setAnalyzeError(null);
                  setDuplicateWarning(null);
                  setShowAppealForm(false);
                  setAddingAnother(true);
                  setStep(baseCpf.replace(/\D/g, '').length === 11 ? 2 : 1);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 bg-faetec-700 text-white text-xs font-semibold rounded-lg hover:bg-faetec-800 cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                <span>Adicionar outra Nota Fiscal</span>
              </button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
              <div className="p-4">
                <p className="text-xs text-slate-500">Total nas NF-es</p>
                <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatBRL(portfolio.totalInvoicesAmount)}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-500">Elegível somado (c/ impostos)</p>
                <p className="text-base font-bold font-mono tabular-nums text-faetec-700 mt-0.5">
                  {formatBRL(portfolio.eligibleAmount)}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-500">Compensado pela cota</p>
                <p className="text-base font-bold font-mono tabular-nums text-green-700 mt-0.5">
                  {formatBRL(portfolio.reimbursementAmount)}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-500">
                  {portfolio.excessAmount > 0 ? 'Excedente (servidor)' : 'Diferença a restituir'}
                </p>
                <p
                  className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                    portfolio.excessAmount > 0
                      ? 'text-slate-700'
                      : portfolio.refundDue > 0
                        ? 'text-red-700'
                        : 'text-green-700'
                  }`}
                >
                  {formatBRL(portfolio.excessAmount > 0 ? portfolio.excessAmount : portfolio.refundDue)}
                </p>
              </div>
            </div>

            {portfolio.hasBlockedPeripherals && !portfolio.hasDesktop && (
              <div className="px-6 py-3 bg-amber-50 border-t border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Desktop obrigatório para periféricos:</strong> identificamos periférico(s) elegível(is) (ex.: monitor, teclado, mouse), mas eles <strong>não são elegíveis sozinhos</strong>. Clique em &ldquo;Adicionar outra Nota Fiscal&rdquo; e envie a NF-e de um computador <strong>Desktop</strong> para liberar e somar o valor.
                </span>
              </div>
            )}

            {portfolio.hasAnyPeripherals && portfolio.hasDesktop && (
              <div className="px-6 py-3 bg-green-50 border-t border-green-200 flex items-start gap-2.5 text-xs text-green-900">
                <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Periféricos liberados:</strong> computador Desktop identificado! Os periféricos elegíveis foram liberados e somados automaticamente ao valor da sua prestação.
                </span>
              </div>
            )}

            {ownSubmissions.length > 1 && (
              <div className="border-t border-slate-200 divide-y divide-slate-100">
                {portfolio.perSubmission.map((entry) => {
                  const isSelected = entry.submission.id === latestSubmission.id;
                  return (
                    <button
                      key={entry.submission.id}
                      type="button"
                      onClick={() => setSelectedSubId(entry.submission.id)}
                      className={`w-full px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-left text-xs transition-colors cursor-pointer ${
                        isSelected ? 'bg-faetec-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-slate-900">
                          {entry.submission.protocol}
                        </span>
                        <span className="text-slate-500 ml-2">
                          NF-e {entry.submission.invoiceNumber} · {formatDateBR(entry.submission.issueDate)}
                        </span>
                        {entry.hasDesktop && (
                          <span className="ml-2 text-faetec-700 font-semibold">· Desktop</span>
                        )}
                        {entry.hasBlockedPeripherals && (
                          <span className="ml-2 text-amber-700 font-semibold">
                            · Aguardando Desktop
                          </span>
                        )}
                        {entry.hasUnlockedPeripherals && (
                          <span className="ml-2 text-green-700 font-semibold">
                            · Periféricos somados
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-4 shrink-0">
                        <span className="font-mono tabular-nums text-slate-600">
                          Elegível: <strong className="text-slate-900">{formatBRL(entry.effectiveEligibleAmount)}</strong>
                        </span>
                        <span className={`font-semibold ${statusTone(entry.effectiveStatus)}`}>
                          {STATUS_LABELS[entry.effectiveStatus]}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden print-card">
            {/* Print-only Official Header */}
            <div className="hidden print:flex print:items-center print:gap-4 px-6 py-4 bg-faetec-700 text-white border-b border-faetec-800">
              <div className="bg-white rounded-lg px-2.5 py-1.5 shrink-0">
                <img
                  src="/assets/aistudio/Faetec-2021_00088532_0_7cafa2af.jpg"
                  alt="FAETEC"
                  className="w-28 h-8 object-cover object-center"
                />
              </div>
              <div>
                <p className="text-xs uppercase tracking-wider opacity-90">
                  Governo do Estado do Rio de Janeiro · FAETEC
                </p>
                <h1 className="text-lg font-bold mt-0.5">
                  MINHA PRESTAÇÃO DE CONTAS — COTA TECNOLÓGICA
                </h1>
                <p className="text-xs opacity-90 mt-0.5">
                  Decreto Estadual nº 50.585/2026 · Servidor: {latestSubmission.userName} · CPF:{' '}
                  {latestSubmission.userCpf || '—'} · Unidade: {latestSubmission.domainUnit}
                </p>
              </div>
            </div>

            <div className="px-6 py-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs text-slate-500">
                  Protocolo <span className="font-mono font-semibold text-slate-800">{latestSubmission.protocol}</span> · Enviado em {formatDateTimeBR(latestSubmission.createdAt)}
                </p>
                <h2 className="text-xl font-bold text-slate-900 mt-1">
                  Situação:{' '}
                  <span className={statusTone(activeBreakdown?.effectiveStatus ?? latestSubmission.status)}>
                    {STATUS_LABELS[activeBreakdown?.effectiveStatus ?? latestSubmission.status]}
                  </span>
                </h2>
              </div>

              <div className="no-print flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleDownloadMyPdf()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {exportingPdf ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4 text-faetec-700" />
                  )}
                  <span>Baixar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-4 h-4 text-slate-600" />
                  <span>Imprimir</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAppealForm(true);
                    setAnalysis(null);
                    setAnalyzeError(null);
                    setPendingInvoiceFile(null);
                    setManufacturerInfo(latestSubmission.manufacturerInfo || '');
                    setManufacturerDatasheetUrl(latestSubmission.manufacturerDatasheetUrl || '');
                    setAppealNotes('');
                    setSupplementFiles([]);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-faetec-700 text-white text-xs font-semibold rounded-lg hover:bg-faetec-800 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Reenviar NF-e / Complementar fabricante</span>
                </button>
                {deletePermission?.allowed && (
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteReason('');
                      setShowDeleteModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-red-200 bg-white text-red-700 text-xs font-semibold rounded-lg hover:bg-red-50 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Excluir e enviar nova</span>
                  </button>
                )}
              </div>
            </div>

            {/* 48h Deletion Window Info */}
            {deletePermission && (
              <div className="no-print px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                {deletePermission.allowed ? (
                  <span>
                    {deletePermission.isAdmin
                      ? `Como Administrador Master, você pode excluir esta prestação a qualquer momento para liberar novo envio${
                          deletePermission.isWithinDeadline
                            ? ` (prazo do Decreto: ${formatDateBR(deletePermission.submissionEndDate)}).`
                            : ` (atenção: prazo do Decreto encerrado em ${formatDateBR(deletePermission.submissionEndDate)}).`
                        }`
                      : `Você pode excluir esta prestação e enviar uma nova em até ${deletePermission.remainingHours}h (prazo de 48h após o envio, respeitando o prazo do Decreto até ${formatDateBR(deletePermission.submissionEndDate)}).`}
                  </span>
                ) : (
                  <span>
                    {deletePermission.reason} Para ajustes adicionais, utilize &ldquo;Reenviar NF-e / Complementar fabricante&rdquo; ou acione a administração.
                  </span>
                )}
              </div>
            )}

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
                <p className="text-xs text-slate-500">Elegível desta NF-e</p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {formatBRL(activeBreakdown?.effectiveEligibleAmount ?? latestSubmission.eligibleAmount)}
                </p>
              </div>
              <div className="p-5">
                <p className="text-xs text-slate-500">Compensado (total geral)</p>
                <p className="text-lg font-bold font-mono tabular-nums text-faetec-700 mt-1">
                  {formatBRL(portfolio.reimbursementAmount)}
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
                          <td className="px-4 py-3 text-slate-900">
                            <p className="font-medium">
                              {it.manufacturer && it.model
                                ? `${it.manufacturer} ${it.model}`
                                : it.brandModel || it.description}
                            </p>
                            {it.approvedByCatalog && (
                              <span className="block text-[11px] font-medium text-faetec-700 mt-0.5">
                                Aprovado pela lista oficial
                              </span>
                            )}
                            {!it.approvedByCatalog && it.datasheetChecked && (
                              <span
                                className={`block text-[11px] font-medium mt-0.5 ${
                                  it.datasheetCompliant ? 'text-green-700' : 'text-amber-700'
                                }`}
                              >
                                {it.datasheetCompliant
                                  ? 'Datasheet oficial conforme'
                                  : 'Datasheet sem confirmação integral'}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            {CATEGORY_LABELS[it.category]}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600 max-w-xs">
                            <p>{it.datasheetSpecs || it.detectedSpecs || '—'}</p>
                            {(() => {
                              const safeUrl = safeExternalUrl(it.datasheetUrl);
                              return safeUrl ? (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-faetec-700 hover:underline font-medium mt-1"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Datasheet</span>
                                </a>
                              ) : null;
                            })()}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {formatBRL(it.totalPrice)}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {it.category === 'periferico_desktop' ? (
                              portfolio.hasDesktop && isPeripheralEligibleWithDesktop(it) ? (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Liberado com Desktop
                                </span>
                              ) : it.peripheralPendingDesktop ? (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                                  <AlertTriangle className="w-3.5 h-3.5" /> Aguardando Desktop
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
                                  <XCircle className="w-3.5 h-3.5" /> Irregular
                                </span>
                              )
                            ) : it.eligible ? (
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

              {/* Manufacturer Supplemental Info */}
              {(latestSubmission.manufacturerInfo || latestSubmission.manufacturerDatasheetUrl) && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                  <h3 className="font-bold text-slate-900">Informações complementares do fabricante</h3>
                  {latestSubmission.manufacturerInfo && (
                    <p className="text-slate-700 whitespace-pre-line leading-relaxed">
                      {latestSubmission.manufacturerInfo}
                    </p>
                  )}
                  {(() => {
                    const safeMfrUrl = safeExternalUrl(latestSubmission.manufacturerDatasheetUrl);
                    return safeMfrUrl ? (
                      <a
                        href={safeMfrUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-faetec-700 hover:underline font-medium"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Abrir datasheet / página oficial do fabricante</span>
                      </a>
                    ) : null;
                  })()}
                </div>
              )}

              {/* Google Drive Folder & Stored Files */}
              <div className="p-4 rounded-lg bg-faetec-50/60 border border-faetec-700/20 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-faetec-900 font-semibold">
                    <FolderOpen className="w-4 h-4 text-faetec-700 shrink-0" />
                    <span>
                      Google Drive · {DRIVE_ROOT_FOLDER_NAME}/{sanitizeCpfFolderName(latestSubmission.userCpf || cpf)}
                    </span>
                  </div>
                  <div className="no-print flex flex-wrap items-center gap-2">
                    <input
                      ref={quickDriveInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={(e) => void handleQuickDriveUpload(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingExtraDrive}
                      onClick={() => quickDriveInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-faetec-700/30 bg-white text-faetec-700 font-semibold hover:bg-faetec-50 cursor-pointer disabled:opacity-50"
                    >
                      {uploadingExtraDrive ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Paperclip className="w-3.5 h-3.5" />
                      )}
                      <span>Salvar arquivo no Drive</span>
                    </button>
                    {(() => {
                      const safeFolderUrl = safeExternalUrl(latestSubmission.driveFolderUrl);
                      return safeFolderUrl ? (
                        <a
                          href={safeFolderUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-faetec-700 hover:underline font-semibold"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Abrir pasta</span>
                        </a>
                      ) : null;
                    })()}
                  </div>
                </div>

                {latestSubmission.driveFiles && latestSubmission.driveFiles.length > 0 ? (
                  <ul className="divide-y divide-faetec-700/10 bg-white border border-faetec-700/15 rounded-lg overflow-hidden">
                    {latestSubmission.driveFiles.map((f) => {
                      const safeFileUrl = safeExternalUrl(f.webViewLink);
                      return (
                        <li key={f.id} className="px-3.5 py-2 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">{f.name}</p>
                            <p className="text-[11px] text-slate-500">
                              {f.kind === 'nota_fiscal' ? 'Nota Fiscal' : 'Complemento do fabricante'} ·{' '}
                              {formatDateTimeBR(f.uploadedAt)}
                            </p>
                          </div>
                          {safeFileUrl && (
                            <a
                              href={safeFileUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-faetec-700 hover:underline font-semibold shrink-0"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>Abrir</span>
                            </a>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-slate-600">
                    Nenhum arquivo enviado ao Google Drive ainda para este protocolo. Use &ldquo;Salvar arquivo no Drive&rdquo; ou reenvie a NF-e para arquivar na pasta do seu CPF.
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Dedicated Stored Invoice Section (also prints as Page 2) */}
          <section className="print-page-break bg-white border border-slate-200 rounded-xl overflow-hidden print-card">
            <div className="px-6 py-4 bg-slate-50 print:bg-faetec-700 print:text-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">
                  Nota Fiscal Armazenada — {latestSubmission.protocol}
                </h3>
                <p className="text-xs text-slate-500 print:text-white/90 mt-0.5">
                  Arquivo: {latestSubmission.fileName || 'nota-fiscal'} · Pasta: {DRIVE_ROOT_FOLDER_NAME}/{sanitizeCpfFolderName(latestSubmission.userCpf || cpf)}
                </p>
              </div>
              {(() => {
                const safeDriveUrl = safeExternalUrl(latestSubmission.driveFileUrl);
                return safeDriveUrl ? (
                  <a
                    href={safeDriveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="no-print inline-flex items-center gap-1 text-xs font-semibold text-faetec-700 hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Abrir NF-e no Google Drive</span>
                  </a>
                ) : null;
              })()}
            </div>

            <div className="p-6">
              {latestSubmission.previewThumbnail ? (
                <div className="flex flex-col items-center gap-3">
                  <img
                    src={latestSubmission.previewThumbnail}
                    alt="Nota fiscal armazenada"
                    className="max-h-[680px] w-auto rounded-lg border border-slate-200 object-contain bg-slate-50"
                  />
                  <p className="text-[11px] font-mono text-slate-500">
                    Hash SHA-256: {latestSubmission.fileHash || '—'}
                  </p>
                </div>
              ) : (
                <div className="p-8 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-center space-y-2 text-xs text-slate-600">
                  <FileText className="w-8 h-8 text-faetec-700 mx-auto" />
                  <p className="font-semibold text-slate-800">
                    Comprovante armazenado em formato PDF ou sem prévia de imagem local.
                  </p>
                  <p>
                    Arquivo: <span className="font-mono">{latestSubmission.fileName || 'nota-fiscal.pdf'}</span> · Hash:{' '}
                    <span className="font-mono">{(latestSubmission.fileHash || '—').slice(0, 32)}</span>
                  </p>
                  {(() => {
                    const safeDriveUrl = safeExternalUrl(latestSubmission.driveFileUrl);
                    return safeDriveUrl ? (
                      <p className="pt-1">
                        <a
                          href={safeDriveUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-faetec-700 font-semibold hover:underline"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Visualizar arquivo completo no Google Drive</span>
                        </a>
                      </p>
                    ) : null;
                  })()}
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
                  : addingAnother
                    ? 'Adicionar outra Nota Fiscal'
                    : 'Nova Prestação de Contas'}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Cota de {formatBRL(settings.quotaAmount)} · Você pode enviar mais de uma NF-e (periféricos exigem computador Desktop) · Prazo até {formatDateBR(submissionEndDate)}
              </p>
            </div>
            {(showAppealForm || addingAnother) && (
              <button
                type="button"
                onClick={() => {
                  setShowAppealForm(false);
                  setAddingAnother(false);
                  setAnalysis(null);
                  setItems([]);
                  setPendingInvoiceFile(null);
                }}
                className="text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Voltar às minhas notas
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
                  <div className="space-y-4 p-4 rounded-xl border border-slate-200 bg-slate-50/60">
                    <div>
                      <label htmlFor="mfr-info" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Informações complementares do fabricante (modelo exato, part number, RAM física, garantia, nº série)
                      </label>
                      <textarea
                        id="mfr-info"
                        rows={3}
                        value={manufacturerInfo}
                        onChange={(e) => setManufacturerInfo(e.target.value)}
                        maxLength={1450}
                        placeholder="Ex.: Samsung Galaxy Tab S9 FE Wi-Fi (SM-X510), 6 GB RAM física, 128 GB armazenamento, tela 10.9 polegadas, garantia nacional 12 meses..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-faetec-700"
                      />
                    </div>

                    <div>
                      <label htmlFor="mfr-url" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Link oficial do datasheet / site do fabricante (opcional)
                      </label>
                      <input
                        id="mfr-url"
                        type="url"
                        value={manufacturerDatasheetUrl}
                        onChange={(e) => setManufacturerDatasheetUrl(e.target.value)}
                        maxLength={480}
                        placeholder="https://www.fabricante.com.br/..."
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:border-faetec-700"
                      />
                    </div>

                    <div>
                      <label htmlFor="appeal-notes" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Observações / justificativa do reenvio ou recurso (Art. 7º § 1º)
                      </label>
                      <textarea
                        id="appeal-notes"
                        rows={3}
                        value={appealNotes}
                        onChange={(e) => setAppealNotes(e.target.value)}
                        maxLength={1400}
                        placeholder="Explique o motivo do reenvio da nota fiscal ou esclarecimentos adicionais..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-faetec-700"
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-700">
                          Documentos complementares do fabricante (salvos em {DRIVE_ROOT_FOLDER_NAME}/{sanitizeCpfFolderName(latestSubmission?.userCpf || cpf)})
                        </span>
                        <input
                          ref={supplementInputRef}
                          type="file"
                          multiple
                          accept="image/jpeg,image/png,image/webp,application/pdf"
                          onChange={(e) => {
                            const picked = Array.from(e.target.files || []).filter(
                              (f) => f.size <= 10 * 1024 * 1024
                            );
                            setSupplementFiles((prev) => [...prev, ...picked].slice(0, 4));
                            e.target.value = '';
                          }}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => supplementInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 cursor-pointer"
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                          <span>Anexar ficha / PDF</span>
                        </button>
                      </div>
                      {supplementFiles.length > 0 && (
                        <ul className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white text-xs">
                          {supplementFiles.map((f, idx) => (
                            <li key={`${f.name}-${idx}`} className="px-3 py-2 flex items-center justify-between gap-2">
                              <span className="truncate text-slate-800">{f.name}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setSupplementFiles((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-red-700 hover:underline font-medium shrink-0 cursor-pointer"
                              >
                                Remover
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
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
                        Extraindo fabricante e modelo, conferindo lista de autorizados, pesquisando datasheet e validando as especificações do Anexo Único (incluindo RAM física mínima de {settings.tabletMinRamGb} GB para tablets).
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
                      {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>
                        {submitting
                          ? uploadStatusMsg || 'Salvando...'
                          : 'Salvar complementação / reenvio'}
                      </span>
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
                    effectivePreviewStatus === 'regular'
                      ? 'bg-green-50 border-green-200 text-green-900'
                      : effectivePreviewStatus === 'em_analise'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  {effectivePreviewStatus === 'regular' ? (
                    <CheckCircle2 className="w-5 h-5 shrink-0 text-green-600 mt-0.5" />
                  ) : effectivePreviewStatus === 'em_analise' ? (
                    <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600 mt-0.5" />
                  ) : (
                    <XCircle className="w-5 h-5 shrink-0 text-red-600 mt-0.5" />
                  )}
                  <div className="space-y-1">
                    <p className="text-sm font-bold">
                      {effectivePreviewStatus === 'regular'
                        ? 'Pré-análise IA: Regular e conforme ao Decreto nº 50.585/2026'
                        : effectivePreviewStatus === 'em_analise'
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
                    <p className="text-xs text-slate-500">Elegível nesta NF-e</p>
                    <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                      {formatBRL(eligibleSum)}
                    </p>
                    {ownSubmissions.length > 0 && (
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Anterior: {formatBRL(projectedPreviousEligible)}
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">
                      {ownSubmissions.length > 0 ? 'Total somado (c/ impostos)' : 'Compensado pela cota'}
                    </p>
                    <p className="text-base font-bold font-mono tabular-nums text-faetec-700">
                      {formatBRL(ownSubmissions.length > 0 ? combinedEligiblePreview : reimbursedPreview)}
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

                {hasPreviewPendingPeripheral && (
                  <div className="p-4 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      Esta NF-e contém periférico(s) de desktop elegível(is), mas <strong>não há computador Desktop</strong> registrado nesta nota nem em envios anteriores. Você pode gravá-la agora (ficará com valor elegível R$ 0,00 aguardando Desktop) e enviar a NF-e do Desktop em seguida para liberar e somar o valor.
                    </span>
                  </div>
                )}

                {willUnlockPreviousPeripherals && (
                  <div className="p-4 rounded-lg border border-green-200 bg-green-50 text-xs text-green-900 flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0 mt-0.5" />
                    <span>
                      <strong>Desktop identificado!</strong> Ao confirmar este envio, seus periféricos elegíveis enviados anteriormente serão <strong>liberados e somados automaticamente</strong> (total projetado: {formatBRL(combinedEligiblePreview)}).
                    </span>
                  </div>
                )}

                {/* Newly Authorized Models Notice */}
                {analysis.newlyAuthorizedModels && analysis.newlyAuthorizedModels.length > 0 && (
                  <div className="p-4 rounded-lg border border-faetec-700/25 bg-faetec-50/70 text-xs text-slate-800 space-y-1">
                    <p className="font-semibold text-faetec-800">
                      Modelos incluídos na Lista de Equipamentos Autorizados
                    </p>
                    <p className="text-slate-600">
                      Os equipamentos abaixo tiveram o datasheet validado conforme o Anexo Único e já foram incluídos automaticamente no catálogo (mesmo que esta prestação não seja concluída agora):
                    </p>
                    <ul className="list-disc pl-5 font-medium text-slate-800 pt-0.5">
                      {analysis.newlyAuthorizedModels.map((nm, i) => (
                        <li key={i}>
                          {nm.manufacturer} {nm.model} ({CATEGORY_LABELS[nm.category]})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Extracted Equipment Details & Datasheet Verification */}
                {items.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      Equipamentos identificados e validação de datasheet
                    </h3>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden bg-white">
                      {items.map((it, idx) => (
                        <div key={idx} className="px-4 py-3 text-xs flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0 flex-1">
                            <p className="font-semibold text-slate-900">
                              {it.manufacturer && it.model
                                ? `${it.manufacturer} ${it.model}`
                                : it.brandModel || it.description}{' '}
                              <span className="font-normal text-slate-500">
                                · {CATEGORY_LABELS[it.category]}
                              </span>
                            </p>
                            <p className="text-slate-600 leading-relaxed">
                              {it.datasheetSpecs || it.detectedSpecs || 'Sem especificações detalhadas'}
                            </p>
                            <div className="flex flex-wrap items-center gap-3 pt-0.5">
                              {it.approvedByCatalog && (
                                <span className="text-faetec-700 font-semibold">
                                  Aprovado automaticamente pela lista oficial
                                </span>
                              )}
                              {!it.approvedByCatalog && it.datasheetChecked && (
                                <span
                                  className={`font-semibold ${
                                    it.datasheetCompliant ? 'text-green-700' : 'text-amber-700'
                                  }`}
                                >
                                  {it.datasheetCompliant
                                    ? 'Datasheet oficial atende ao Decreto'
                                    : 'Datasheet não confirmou conformidade integral'}
                                </span>
                              )}
                              {(() => {
                                const safeItemUrl = safeExternalUrl(it.datasheetUrl);
                                return safeItemUrl ? (
                                  <a
                                    href={safeItemUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-faetec-700 hover:underline font-medium"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    <span>Ver datasheet</span>
                                  </a>
                                ) : null;
                              })()}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono tabular-nums font-semibold text-slate-900">
                              {formatBRL(it.totalPrice)}
                            </p>
                            <p
                              className={`font-semibold mt-0.5 ${
                                it.category === 'periferico_desktop'
                                  ? previewDesktopSatisfied && isPeripheralEligibleWithDesktop(it)
                                    ? 'text-green-700'
                                    : it.peripheralPendingDesktop
                                      ? 'text-amber-700'
                                      : 'text-red-700'
                                  : it.eligible
                                    ? 'text-green-700'
                                    : 'text-red-700'
                              }`}
                            >
                              {it.category === 'periferico_desktop'
                                ? previewDesktopSatisfied && isPeripheralEligibleWithDesktop(it)
                                  ? 'Elegível (com Desktop)'
                                  : it.peripheralPendingDesktop
                                    ? 'Aguardando Desktop'
                                    : 'Irregular'
                                : it.eligible
                                  ? 'Elegível'
                                  : 'Irregular'}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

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
                    <span>
                      {submitting
                        ? uploadStatusMsg || 'Registrando protocolo...'
                        : 'Confirmar e enviar prestação'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Delete & Resubmit Confirmation Modal */}
      {showDeleteModal && latestSubmission && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Excluir prestação e enviar nova
              </h3>
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm text-slate-700">
              <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                <span>
                  O protocolo <strong className="font-mono">{latestSubmission.protocol}</strong> será removido permanentemente, a chave da NF-e será liberada e você retornará à etapa inicial para enviar uma nova prestação de contas. Esta ação fica registrada na auditoria.
                </span>
              </div>
              <div>
                <label htmlFor="delete-sub-reason" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Motivo da exclusão (opcional, registrado na auditoria)
                </label>
                <textarea
                  id="delete-sub-reason"
                  rows={3}
                  maxLength={500}
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Ex.: Enviei a nota fiscal errada / arquivo cortado e vou enviar a NF-e correta."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:border-faetec-700"
                />
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={deletingSub}
                onClick={() => setShowDeleteModal(false)}
                className="px-4 py-2 border border-slate-300 bg-white text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingSub}
                onClick={() => void handleConfirmDeleteSubmission()}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-red-600 text-white text-xs font-semibold rounded-lg hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {deletingSub && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{deletingSub ? 'Excluindo...' : 'Confirmar exclusão'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
