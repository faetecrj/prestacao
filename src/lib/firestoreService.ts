import type { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
  serverTimestamp,
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  onSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError } from './firebase';
import {
  DEFAULT_DECREE_SETTINGS,
  OperationType,
  PERMANENT_ADMIN_EMAIL,
  extractDomainUnit,
  type AccessLog,
  type AiAnalysisResult,
  type AuditLog,
  type DecreeSettings,
  type InvoiceItem,
  type NotificationRecord,
  type NotificationType,
  type Submission,
  type SubmissionStatus,
  type UserProfile,
  type UserRole,
} from '../types';

function clamp(str: string | undefined | null, max: number): string {
  if (!str) return '';
  return String(str).slice(0, max);
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

export function normalizeInvoiceKey(accessKey: string, issuerCnpj: string, invoiceNumber: string): string {
  const digitsOnly = (accessKey || '').replace(/\D/g, '');
  if (digitsOnly.length >= 20) {
    return `nfe_${digitsOnly}`.slice(0, 100);
  }
  const cnpj = (issuerCnpj || '').replace(/\D/g, '');
  const num = (invoiceNumber || '').replace(/\D/g, '');
  if (cnpj && num) {
    return `cnpj_${cnpj}_nf_${num}`.slice(0, 100);
  }
  if (num) {
    return `nf_${num}`.slice(0, 100);
  }
  return '';
}

export function makeProtocol(): string {
  const year = new Date().getFullYear();
  const suffix = Math.random().toString(36).toUpperCase().slice(2, 7);
  return `CT-${year}-${suffix}`;
}

export async function computeSha256(base64Data: string): Promise<string> {
  try {
    const encoded = new TextEncoder().encode(base64Data.slice(0, 200_000));
    const buffer = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(buffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 64);
  } catch {
    return `${Date.now()}`;
  }
}

export async function createThumbnailFromImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) return '';
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxWidth = 720;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve('');
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let quality = 0.65;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > 300_000 && quality > 0.25) {
          quality -= 0.1;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(dataUrl.length <= 340_000 ? dataUrl : '');
      };
      img.onerror = () => resolve('');
      img.src = typeof reader.result === 'string' ? reader.result : '';
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

export async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Não foi possível ler o arquivo selecionado.'));
      }
    };
    reader.onerror = () => reject(new Error('Erro ao ler o arquivo.'));
    reader.readAsDataURL(file);
  });
}

// ---------------------------------------------------------------------------
// Auto-registration & Access Logging
// ---------------------------------------------------------------------------
export async function syncUserOnSignIn(user: User): Promise<UserProfile> {
  const email = (user.email || '').toLowerCase();
  const isPermanentAdmin = email === PERMANENT_ADMIN_EMAIL.toLowerCase();
  const userRef = doc(db, 'users', user.uid);
  const unit = extractDomainUnit(email);

  let profile: UserProfile;

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      const initialRole: UserRole = isPermanentAdmin ? 'admin_master' : 'servidor';
      const newDoc = {
        uid: user.uid,
        email: clamp(email, 200),
        displayName: clamp(user.displayName || email.split('@')[0], 160),
        domainUnit: clamp(unit, 60),
        photoURL: clamp(user.photoURL || '', 500),
        cpf: '',
        matricula: '',
        role: initialRole,
        submissionStatus: 'nao_enviado' as const,
        loginCount: 1,
        firstLoginAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, newDoc);
      profile = {
        ...newDoc,
        firstLoginAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    } else {
      const existing = snap.data() as UserProfile;
      const nextLoginCount = (existing.loginCount || 0) + 1;
      await updateDoc(userRef, {
        displayName: clamp(user.displayName || existing.displayName, 160),
        photoURL: clamp(user.photoURL || existing.photoURL, 500),
        loginCount: nextLoginCount,
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      profile = {
        ...existing,
        displayName: user.displayName || existing.displayName,
        photoURL: user.photoURL || existing.photoURL,
        role: isPermanentAdmin ? 'admin_master' : existing.role,
        loginCount: nextLoginCount,
        lastLoginAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }

  // Record access log (append-only)
  try {
    const logId = makeSafeId('acc');
    await setDoc(doc(db, 'access_logs', logId), {
      id: logId,
      userId: user.uid,
      email: clamp(email, 200),
      displayName: clamp(profile.displayName, 160),
      domainUnit: clamp(unit, 60),
      role: profile.role,
      accessedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'access_logs');
  }

  return profile;
}

export async function updateOwnIdentityFields(
  uid: string,
  cpf: string,
  matricula: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      cpf: clamp(cpf, 14),
      matricula: clamp(matricula, 40),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export async function fetchDecreeSettings(): Promise<DecreeSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'decree_config'));
    if (snap.exists()) {
      return snap.data() as DecreeSettings;
    }
    return {
      ...DEFAULT_DECREE_SETTINGS,
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'settings/decree_config');
  }
}

export async function saveDecreeSettings(
  actor: UserProfile,
  next: Omit<DecreeSettings, 'updatedAt' | 'updatedByEmail'>
): Promise<void> {
  const path = 'settings/decree_config';
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'settings', 'decree_config'), {
      quotaAmount: Number(next.quotaAmount) || 5000,
      eligibleStartDate: clamp(next.eligibleStartDate, 20),
      submissionStartDate: clamp(next.submissionStartDate, 20),
      submissionDeadlineDays: Math.max(1, Math.min(730, Number(next.submissionDeadlineDays) || 120)),
      appealDays: Math.max(1, Math.min(180, Number(next.appealDays) || 10)),
      tabletMinRamGb: Math.max(4, Math.min(64, Number(next.tabletMinRamGb) || 6)),
      emailTemplateIrregular: clamp(next.emailTemplateIrregular, 2000),
      emailTemplatePending: clamp(next.emailTemplatePending, 2000),
      updatedByEmail: clamp(actor.email, 200),
      updatedAt: serverTimestamp(),
    });

    const auditId = makeSafeId('aud');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: actor.uid,
      actorEmail: clamp(actor.email, 200),
      actorRole: actor.role,
      actionType: 'SETTINGS_UPDATED',
      targetType: 'settings',
      targetId: 'decree_config',
      targetLabel: 'Parâmetros do Decreto nº 50.585/2026',
      previousState: 'Configuração anterior',
      newState: `Cota R$ ${next.quotaAmount} · RAM Tablet ${next.tabletMinRamGb} GB · Prazo ${next.submissionDeadlineDays}d · Recurso ${next.appealDays}d`,
      justification: 'Atualização administrativa das diretrizes do programa.',
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// Anti-duplicity check (Art. 6º § 6º)
// ---------------------------------------------------------------------------
export async function checkDuplicateInvoice(
  accessKey: string,
  issuerCnpj: string,
  invoiceNumber: string,
  currentUserId: string
): Promise<{ duplicate: boolean; keyId: string }> {
  const keyId = normalizeInvoiceKey(accessKey, issuerCnpj, invoiceNumber);
  if (!keyId) return { duplicate: false, keyId: '' };
  try {
    const snap = await getDoc(doc(db, 'invoice_registry', keyId));
    if (!snap.exists()) return { duplicate: false, keyId };
    const data = snap.data() as { ownerId?: string };
    return {
      duplicate: data.ownerId !== currentUserId,
      keyId,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `invoice_registry/${keyId}`);
  }
}

// ---------------------------------------------------------------------------
// Submission Creation & Appeal Resubmission
// ---------------------------------------------------------------------------
export interface CreateSubmissionPayload {
  user: UserProfile;
  cpf: string;
  matricula: string;
  analysis: AiAnalysisResult;
  items: InvoiceItem[];
  quotaAmount: number;
  previewThumbnail: string;
  fileName: string;
  fileHash: string;
}

export async function createSubmission(payload: CreateSubmissionPayload): Promise<Submission> {
  const { user, cpf, matricula, analysis, items, quotaAmount, previewThumbnail, fileName, fileHash } =
    payload;

  const keyId = normalizeInvoiceKey(
    analysis.invoiceAccessKey,
    analysis.issuerCnpj,
    analysis.invoiceNumber
  );

  // Double-check duplicate NF-e
  if (keyId) {
    const dup = await checkDuplicateInvoice(
      analysis.invoiceAccessKey,
      analysis.issuerCnpj,
      analysis.invoiceNumber,
      user.uid
    );
    if (dup.duplicate) {
      throw new Error(
        'Esta Nota Fiscal (chave de acesso/número) já foi utilizada em outra prestação de contas (vedação do Art. 6º § 6º do Decreto nº 50.585/2026).'
      );
    }
  }

  const eligibleAmount = items
    .filter((i) => i.eligible && i.category !== 'nao_permitido')
    .reduce((sum, i) => sum + (Number(i.totalPrice) || 0), 0);
  const totalAmount = Number(analysis.totalAmount) || eligibleAmount;
  const reimbursementAmount = Math.min(Math.max(0, eligibleAmount), quotaAmount);
  const refundDue = Math.max(0, quotaAmount - reimbursementAmount);

  const status: SubmissionStatus =
    analysis.recommendedStatus === 'regular' && analysis.issues.length === 0
      ? 'regular'
      : analysis.recommendedStatus === 'em_analise'
        ? 'em_analise'
        : 'irregular';

  const nowIso = new Date().toISOString();
  const monthKey = (analysis.issueDate && /^\d{4}-\d{2}/.test(analysis.issueDate))
    ? nowIso.slice(0, 7)
    : nowIso.slice(0, 7);

  const subId = makeSafeId('sub');
  const protocol = makeProtocol();
  const safeItems = items.slice(0, 10).map((it) => ({
    description: clamp(it.description, 240),
    category: it.category,
    brandModel: clamp(it.brandModel, 160),
    quantity: Math.max(1, Number(it.quantity) || 1),
    unitPrice: Math.max(0, Number(it.unitPrice) || 0),
    totalPrice: Math.max(0, Number(it.totalPrice) || 0),
    warrantyMonths: Math.max(0, Number(it.warrantyMonths) || 0),
    detectedSpecs: clamp(it.detectedSpecs, 400),
    eligible: Boolean(it.eligible),
    issues: (it.issues || []).slice(0, 10).map((s) => clamp(s, 240)),
  }));

  const docData = {
    id: subId,
    protocol,
    userId: user.uid,
    userEmail: clamp(user.email, 200),
    userName: clamp(user.displayName, 160),
    userCpf: clamp(cpf, 14),
    userMatricula: clamp(matricula, 40),
    domainUnit: clamp(user.domainUnit, 60),
    status,
    invoiceNumber: clamp(analysis.invoiceNumber || 'S/N', 40),
    invoiceAccessKey: clamp((analysis.invoiceAccessKey || '').replace(/\D/g, ''), 64),
    issuerName: clamp(analysis.issuerName || 'Não identificado', 200),
    issuerCnpj: clamp(analysis.issuerCnpj || '', 24),
    issueDate: clamp(analysis.issueDate || '', 20),
    buyerNameOnInvoice: clamp(analysis.buyerNameOnInvoice || '', 200),
    buyerCpfOnInvoice: clamp(analysis.buyerCpfOnInvoice || '', 24),
    totalAmount: Math.min(500000, Math.max(0, totalAmount)),
    eligibleAmount: Math.min(500000, Math.max(0, eligibleAmount)),
    reimbursementAmount: Math.min(5000, Math.max(0, reimbursementAmount)),
    refundDue: Math.min(5000, Math.max(0, refundDue)),
    items: safeItems,
    aiAnalysis: {
      compliant: Boolean(analysis.compliant && analysis.issues.length === 0),
      recommendedStatus: analysis.recommendedStatus,
      summary: clamp(analysis.summary, 1500),
      issues: (analysis.issues || []).slice(0, 30).map((s) => clamp(s, 300)),
      checkedRules: (analysis.checkedRules || []).slice(0, 30).map((r) => ({
        rule: clamp(r.rule, 160),
        status: r.status,
        detail: clamp(r.detail, 300),
      })),
      confidence: Math.min(100, Math.max(0, Number(analysis.confidence) || 0)),
      analyzedAt: nowIso,
    },
    termAccepted: true,
    termAcceptedAt: nowIso,
    manualOverride: false,
    overrideReason: '',
    overrideByEmail: '',
    overrideAt: '',
    notifiedAt: '',
    notifiedCount: 0,
    appealDeadline: '',
    appealNotes: '',
    previewThumbnail: clamp(previewThumbnail, 350000),
    fileName: clamp(fileName, 160),
    fileHash: clamp(fileHash, 80),
    monthKey,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'submissions', subId), docData);

    if (keyId) {
      batch.set(doc(db, 'invoice_registry', keyId), {
        keyId,
        submissionId: subId,
        ownerId: user.uid,
        invoiceNumber: clamp(analysis.invoiceNumber || 'S/N', 40),
        createdAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, 'users', user.uid), {
      cpf: clamp(cpf, 14),
      matricula: clamp(matricula, 40),
      submissionStatus: status,
      updatedAt: serverTimestamp(),
    });

    const auditId = makeSafeId('aud');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: user.uid,
      actorEmail: clamp(user.email, 200),
      actorRole: user.role,
      actionType: 'SUBMISSION_CREATED',
      targetType: 'submission',
      targetId: subId,
      targetLabel: `${protocol} · ${user.displayName}`,
      previousState: user.submissionStatus,
      newState: status,
      justification:
        status === 'irregular'
          ? clamp(`Irregularidades detectadas pela IA: ${analysis.issues.join(' | ')}`, 1000)
          : clamp(`Envio registrado com análise automática (${analysis.confidence}% legibilidade).`, 1000),
      createdAt: serverTimestamp(),
    });

    // Automatic in-app notification when new irregularity/pending item is flagged
    if (status === 'irregular' || status === 'em_analise') {
      const notifId = makeSafeId('ntf');
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        recipientId: user.uid,
        recipientEmail: clamp(user.email, 200),
        recipientName: clamp(user.displayName, 160),
        submissionId: subId,
        type: status === 'irregular' ? 'irregularidade' : 'pendencia',
        subject: clamp(
          status === 'irregular'
            ? `[${protocol}] Irregularidades detectadas na análise automática`
            : `[${protocol}] Prestação encaminhada para conferência técnica`,
          220
        ),
        bodySummary: clamp(
          analysis.issues.length > 0
            ? `Erros apontados pela IA:\n- ${analysis.issues.join('\n- ')}`
            : analysis.summary,
          2500
        ),
        channel: 'in_app',
        sentByUid: user.uid,
        sentByEmail: clamp(user.email, 200),
        deliveryStatus: 'registrado',
        readByUser: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `submissions/${subId}`);
  }

  return {
    ...docData,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function submitAppeal(
  user: UserProfile,
  submission: Submission,
  appealNotes: string,
  newAnalysis?: AiAnalysisResult,
  newItems?: InvoiceItem[],
  quotaAmount = 5000,
  previewThumbnail?: string,
  fileName?: string,
  fileHash?: string
): Promise<void> {
  const path = `submissions/${submission.id}`;
  try {
    const batch = writeBatch(db);
    const updatePayload: Record<string, unknown> = {
      status: 'recurso',
      appealNotes: clamp(appealNotes, 1500),
      updatedAt: serverTimestamp(),
    };

    if (newAnalysis && newItems) {
      const eligibleAmount = newItems
        .filter((i) => i.eligible && i.category !== 'nao_permitido')
        .reduce((sum, i) => sum + (Number(i.totalPrice) || 0), 0);
      const totalAmount = Number(newAnalysis.totalAmount) || eligibleAmount;
      const reimbursementAmount = Math.min(Math.max(0, eligibleAmount), quotaAmount);
      const refundDue = Math.max(0, quotaAmount - reimbursementAmount);
      updatePayload.invoiceNumber = clamp(newAnalysis.invoiceNumber || submission.invoiceNumber, 40);
      updatePayload.invoiceAccessKey = clamp(
        (newAnalysis.invoiceAccessKey || submission.invoiceAccessKey).replace(/\D/g, ''),
        64
      );
      updatePayload.issuerName = clamp(newAnalysis.issuerName || submission.issuerName, 200);
      updatePayload.issuerCnpj = clamp(newAnalysis.issuerCnpj || submission.issuerCnpj, 24);
      updatePayload.issueDate = clamp(newAnalysis.issueDate || submission.issueDate, 20);
      updatePayload.buyerNameOnInvoice = clamp(newAnalysis.buyerNameOnInvoice || '', 200);
      updatePayload.buyerCpfOnInvoice = clamp(newAnalysis.buyerCpfOnInvoice || '', 24);
      updatePayload.totalAmount = Math.min(500000, Math.max(0, totalAmount));
      updatePayload.eligibleAmount = Math.min(500000, Math.max(0, eligibleAmount));
      updatePayload.reimbursementAmount = Math.min(5000, Math.max(0, reimbursementAmount));
      updatePayload.refundDue = Math.min(5000, Math.max(0, refundDue));
      updatePayload.items = newItems.slice(0, 10);
      updatePayload.aiAnalysis = {
        compliant: Boolean(newAnalysis.compliant && newAnalysis.issues.length === 0),
        recommendedStatus: newAnalysis.recommendedStatus,
        summary: clamp(newAnalysis.summary, 1500),
        issues: (newAnalysis.issues || []).slice(0, 30).map((s) => clamp(s, 300)),
        checkedRules: (newAnalysis.checkedRules || []).slice(0, 30).map((r) => ({
          rule: clamp(r.rule, 160),
          status: r.status,
          detail: clamp(r.detail, 300),
        })),
        confidence: Math.min(100, Math.max(0, Number(newAnalysis.confidence) || 0)),
        analyzedAt: new Date().toISOString(),
      };
      if (previewThumbnail) updatePayload.previewThumbnail = clamp(previewThumbnail, 350000);
      if (fileName) updatePayload.fileName = clamp(fileName, 160);
      if (fileHash) updatePayload.fileHash = clamp(fileHash, 80);
    }

    batch.update(doc(db, 'submissions', submission.id), updatePayload);
    batch.update(doc(db, 'users', user.uid), {
      submissionStatus: 'recurso',
      updatedAt: serverTimestamp(),
    });

    const auditId = makeSafeId('aud');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: user.uid,
      actorEmail: clamp(user.email, 200),
      actorRole: user.role,
      actionType: 'APPEAL_SUBMITTED',
      targetType: 'submission',
      targetId: submission.id,
      targetLabel: `${submission.protocol} · ${user.displayName}`,
      previousState: submission.status,
      newState: 'recurso',
      justification: clamp(appealNotes || 'Documento complementar / recurso enviado (Art. 7º § 1º).', 1000),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Admin / Analyst Actions
// ---------------------------------------------------------------------------
export async function regularizeSubmissionWithJustification(
  actor: UserProfile,
  submission: Submission,
  justification: string,
  quotaAmount = 5000
): Promise<void> {
  const cleanReason = justification.trim();
  if (cleanReason.length < 15) {
    throw new Error('Informe uma justificativa técnica detalhada (mínimo 15 caracteres).');
  }
  const nowIso = new Date().toISOString();
  const reimbursementAmount = Math.min(quotaAmount, Math.max(submission.eligibleAmount, submission.totalAmount, 0));
  const refundDue = Math.max(0, quotaAmount - reimbursementAmount);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'submissions', submission.id), {
      status: 'regular',
      manualOverride: true,
      overrideReason: clamp(cleanReason, 1000),
      overrideByEmail: clamp(actor.email, 200),
      overrideAt: nowIso,
      reimbursementAmount: Math.min(5000, reimbursementAmount),
      refundDue: Math.min(5000, refundDue),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'users', submission.userId), {
      submissionStatus: 'regular',
      updatedAt: serverTimestamp(),
    });

    const auditId = makeSafeId('aud');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: actor.uid,
      actorEmail: clamp(actor.email, 200),
      actorRole: actor.role,
      actionType: 'STATUS_REGULARIZED',
      targetType: 'submission',
      targetId: submission.id,
      targetLabel: `${submission.protocol} · ${submission.userName}`,
      previousState: submission.status,
      newState: 'regular (override manual)',
      justification: clamp(cleanReason, 1000),
      createdAt: serverTimestamp(),
    });

    const notifId = makeSafeId('ntf');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      recipientId: submission.userId,
      recipientEmail: clamp(submission.userEmail, 200),
      recipientName: clamp(submission.userName, 160),
      submissionId: submission.id,
      type: 'regularizacao',
      subject: clamp(`[${submission.protocol}] Prestação de contas classificada como Regular`, 220),
      bodySummary: clamp(
        `Sua prestação foi deferida manualmente pela comissão (${actor.email}). Justificativa: ${cleanReason}`,
        2500
      ),
      channel: 'in_app',
      sentByUid: actor.uid,
      sentByEmail: clamp(actor.email, 200),
      deliveryStatus: 'registrado',
      readByUser: false,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `submissions/${submission.id}`);
  }
}

export async function recordNotificationDispatch(params: {
  actor: UserProfile;
  recipientId: string;
  recipientEmail: string;
  recipientName: string;
  submission?: Submission;
  type: NotificationType;
  subject: string;
  bodyText: string;
  channel: 'gmail' | 'in_app';
  deliveryStatus: 'enviado' | 'registrado' | 'falhou';
  appealDays?: number;
}): Promise<void> {
  const {
    actor,
    recipientId,
    recipientEmail,
    recipientName,
    submission,
    type,
    subject,
    bodyText,
    channel,
    deliveryStatus,
    appealDays = 10,
  } = params;

  try {
    const batch = writeBatch(db);
    const notifId = makeSafeId('ntf');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      recipientId,
      recipientEmail: clamp(recipientEmail, 200),
      recipientName: clamp(recipientName, 160),
      submissionId: clamp(submission?.id || '', 128),
      type,
      subject: clamp(subject, 220),
      bodySummary: clamp(bodyText, 2500),
      channel,
      sentByUid: actor.uid,
      sentByEmail: clamp(actor.email, 200),
      deliveryStatus,
      readByUser: false,
      createdAt: serverTimestamp(),
    });

    if (submission && deliveryStatus !== 'falhou') {
      const now = new Date();
      const deadline = new Date(now.getTime() + appealDays * 86_400_000).toISOString().slice(0, 10);
      batch.update(doc(db, 'submissions', submission.id), {
        notifiedAt: now.toISOString(),
        notifiedCount: (submission.notifiedCount || 0) + 1,
        appealDeadline: type === 'irregularidade' ? deadline : submission.appealDeadline || '',
        updatedAt: serverTimestamp(),
      });
    }

    const auditId = makeSafeId('aud');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: actor.uid,
      actorEmail: clamp(actor.email, 200),
      actorRole: actor.role,
      actionType: 'NOTIFICATION_SENT',
      targetType: 'notification',
      targetId: submission?.id || recipientId,
      targetLabel: `${recipientName} (${recipientEmail})`,
      previousState: deliveryStatus,
      newState: `${type} via ${channel}`,
      justification: clamp(subject, 1000),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'notifications');
  }
}

export async function updateUserRole(
  actor: UserProfile,
  targetUser: UserProfile,
  newRole: UserRole
): Promise<void> {
  if (targetUser.email.toLowerCase() === PERMANENT_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('O administrador principal flavio.nunes@vpa.faetec.rj.gov.br não pode ter o acesso reduzido.');
  }
  if (targetUser.role === newRole) return;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', targetUser.uid), {
      role: newRole,
      updatedAt: serverTimestamp(),
    });

    const auditId = makeSafeId('aud');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: actor.uid,
      actorEmail: clamp(actor.email, 200),
      actorRole: actor.role,
      actionType: 'ROLE_UPDATED',
      targetType: 'user',
      targetId: targetUser.uid,
      targetLabel: `${targetUser.displayName} (${targetUser.email})`,
      previousState: targetUser.role,
      newState: newRole,
      justification: `Permissão alterada de "${targetUser.role}" para "${newRole}" por ${actor.email}.`,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${targetUser.uid}`);
  }
}

export async function markNotificationAsRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      readByUser: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

// ---------------------------------------------------------------------------
// Subscriptions & Scoped Queries
// ---------------------------------------------------------------------------
export function subscribeOwnSubmissions(
  uid: string,
  onData: (rows: Submission[]) => void
): Unsubscribe {
  const path = 'submissions';
  const q = query(
    collection(db, path),
    where('userId', '==', uid),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as Submission);
      list.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeOwnNotifications(
  uid: string,
  onData: (rows: NotificationRecord[]) => void
): Unsubscribe {
  const path = 'notifications';
  const q = query(
    collection(db, path),
    where('recipientId', '==', uid),
    limit(40)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as NotificationRecord);
      list.sort((a, b) => {
        const ta = a.createdAt && typeof a.createdAt === 'object' && 'toMillis' in a.createdAt ? a.createdAt.toMillis() : 0;
        const tb = b.createdAt && typeof b.createdAt === 'object' && 'toMillis' in b.createdAt ? b.createdAt.toMillis() : 0;
        return tb - ta;
      });
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeAllSubmissions(onData: (rows: Submission[]) => void): Unsubscribe {
  const path = 'submissions';
  const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as Submission));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeAllUsers(onData: (rows: UserProfile[]) => void): Unsubscribe {
  const path = 'users';
  const q = query(collection(db, path), orderBy('lastLoginAt', 'desc'), limit(300));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as UserProfile));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function fetchAuditLogs(max = 200): Promise<AuditLog[]> {
  const path = 'audit_logs';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(max));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AuditLog);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAccessLogs(max = 200): Promise<AccessLog[]> {
  const path = 'access_logs';
  try {
    const q = query(collection(db, path), orderBy('accessedAt', 'desc'), limit(max));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AccessLog);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllNotifications(max = 200): Promise<NotificationRecord[]> {
  const path = 'notifications';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(max));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as NotificationRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
