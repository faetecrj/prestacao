import type { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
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
  computeInvoiceEligibleWithTaxes,
  computeSubmissionEndDate,
  computeUserPortfolioSummary,
  evaluateDesktopBuildCompleteness,
  extractDomainUnit,
  inferDesktopComponentRole,
  isPeripheralEligibleWithDesktop,
  makeModelDocId,
  normalizeModelKey,
  type AccessLog,
  type AiAnalysisResult,
  type AuditLog,
  type AuthorizedModel,
  type AuthorizedModelSource,
  type DecreeSettings,
  type DriveFileEntry,
  type InvoiceItem,
  type NotificationRecord,
  type NotificationType,
  type Submission,
  type SubmissionStatus,
  type UserProfile,
  type UserRole,
  type UserSubmissionStatus,
} from '../types';

const utf8Encoder = new TextEncoder();

function clamp(str: string | undefined | null, max: number): string {
  if (!str) return '';
  let result = String(str).slice(0, max);
  while (result.length > 0 && utf8Encoder.encode(result).length > max) {
    result = result.slice(0, -1);
  }
  return result;
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

function sanitizeSubmissionItem(it: InvoiceItem): InvoiceItem {
  return {
    description: clamp(it.description, 240),
    category: it.category,
    manufacturer: clamp(it.manufacturer, 100),
    model: clamp(it.model, 160),
    brandModel: clamp(it.brandModel, 160),
    quantity: Math.max(1, Number(it.quantity) || 1),
    unitPrice: Math.max(0, Number(it.unitPrice) || 0),
    totalPrice: Math.max(0, Number(it.totalPrice) || 0),
    warrantyMonths: Math.max(0, Number(it.warrantyMonths) || 0),
    detectedSpecs: clamp(it.detectedSpecs, 400),
    eligible: Boolean(it.eligible),
    issues: (it.issues || []).slice(0, 10).map((s) => clamp(s, 240)),
    approvedByCatalog: Boolean(it.approvedByCatalog),
    catalogMatchId: clamp(it.catalogMatchId, 128),
    datasheetChecked: Boolean(it.datasheetChecked),
    datasheetCompliant: Boolean(it.datasheetCompliant),
    datasheetUrl: clamp(it.datasheetUrl, 500),
    datasheetSpecs: clamp(it.datasheetSpecs, 950),
    newlyApprovedForCatalog: Boolean(it.newlyApprovedForCatalog),
    peripheralPendingDesktop: Boolean(it.peripheralPendingDesktop),
    ...(it.category === 'desktop'
      ? { componentRole: inferDesktopComponentRole(it) ?? 'complete' }
      : {}),
  };
}

function sanitizeDriveFiles(list?: DriveFileEntry[]): DriveFileEntry[] {
  if (!list || !Array.isArray(list)) return [];
  return list.slice(0, 12).map((f) => ({
    id: clamp(f.id, 128),
    name: clamp(f.name, 160),
    mimeType: clamp(f.mimeType, 80),
    webViewLink: clamp(f.webViewLink, 500),
    kind: f.kind === 'complemento_fabricante' ? 'complemento_fabricante' : 'nota_fiscal',
    uploadedAt: clamp(f.uploadedAt || new Date().toISOString(), 40),
    sizeBytes: Math.max(0, Number(f.sizeBytes) || 0),
  }));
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
  currentUserId: string,
  excludeSubmissionId?: string
): Promise<{ duplicate: boolean; sameUserDuplicate: boolean; keyId: string }> {
  const keyId = normalizeInvoiceKey(accessKey, issuerCnpj, invoiceNumber);
  if (!keyId) return { duplicate: false, sameUserDuplicate: false, keyId: '' };
  try {
    const snap = await getDoc(doc(db, 'invoice_registry', keyId));
    if (!snap.exists()) return { duplicate: false, sameUserDuplicate: false, keyId };
    const data = snap.data() as { ownerId?: string; submissionId?: string };
    if (excludeSubmissionId && data.submissionId === excludeSubmissionId) {
      return { duplicate: false, sameUserDuplicate: false, keyId };
    }
    const isSameOwner = data.ownerId === currentUserId;
    // Always block duplicate NF-e keys on new submissions so the same invoice is never summed twice
    return {
      duplicate: true,
      sameUserDuplicate: isSameOwner,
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
  driveFolderId?: string;
  driveFolderUrl?: string;
  driveFileId?: string;
  driveFileUrl?: string;
  driveFileMimeType?: string;
  driveFiles?: DriveFileEntry[];
  manufacturerInfo?: string;
  manufacturerDatasheetUrl?: string;
  existingSubmissions?: Submission[];
}

export function computeEligibleAmountWithTaxes(
  items: InvoiceItem[],
  invoiceTotalAmount: number,
  allowPeripherals?: boolean
): number {
  const hasDesktopInInvoice = items.some((i) => i.category === 'desktop' && i.eligible);
  const canCountPeripherals = allowPeripherals ?? hasDesktopInInvoice;
  return computeInvoiceEligibleWithTaxes(items, invoiceTotalAmount, canCountPeripherals);
}

export async function createSubmission(payload: CreateSubmissionPayload): Promise<Submission> {
  const {
    user,
    cpf,
    matricula,
    analysis,
    items,
    quotaAmount,
    previewThumbnail,
    fileName,
    fileHash,
    driveFolderId = '',
    driveFolderUrl = '',
    driveFileId = '',
    driveFileUrl = '',
    driveFileMimeType = '',
    driveFiles = [],
    manufacturerInfo = '',
    manufacturerDatasheetUrl = '',
    existingSubmissions = [],
  } = payload;

  const keyId = normalizeInvoiceKey(
    analysis.invoiceAccessKey,
    analysis.issuerCnpj,
    analysis.invoiceNumber
  );

  // Double-check duplicate NF-e (blocks both cross-user and same-user duplicate NF-e on new uploads)
  if (keyId) {
    const dup = await checkDuplicateInvoice(
      analysis.invoiceAccessKey,
      analysis.issuerCnpj,
      analysis.invoiceNumber,
      user.uid
    );
    if (dup.duplicate) {
      throw new Error(
        dup.sameUserDuplicate
          ? 'Você já enviou esta mesma Nota Fiscal em outra prestação. Envie uma NF-e diferente para somar o valor.'
          : 'Esta Nota Fiscal (chave de acesso/número) já foi utilizada em outra prestação de contas (vedação do Art. 6º § 6º do Decreto nº 50.585/2026).'
      );
    }
  }

  const safeQuota = Math.min(5000, Math.max(0, Number(quotaAmount) || 5000));
  const existingHasDesktop = existingSubmissions.some((s) => {
    const subItems = s.items || [];
    return (
      evaluateDesktopBuildCompleteness(subItems).isFunctional &&
      subItems.some((it) => it.category === 'desktop' && it.eligible)
    );
  });
  const invoiceDesktopEval = evaluateDesktopBuildCompleteness(items);
  const invoiceHasDesktop =
    invoiceDesktopEval.isFunctional &&
    items.some((i) => i.category === 'desktop' && i.eligible);
  const desktopSatisfied = invoiceHasDesktop || existingHasDesktop;

  // Normalize desktop component & peripheral flags cleanly
  const reconciledItems = items.map((it) => {
    if (it.category === 'desktop' && invoiceDesktopEval.isCustomBuild && !invoiceDesktopEval.isFunctional) {
      return {
        ...it,
        eligible: false,
        componentRole: inferDesktopComponentRole(it) ?? 'complete',
      };
    }
    if (it.category !== 'periferico_desktop') return it;
    if (isPeripheralEligibleWithDesktop(it)) {
      if (desktopSatisfied) {
        return {
          ...it,
          eligible: true,
          peripheralPendingDesktop: false,
          issues: (it.issues || []).filter((s) => !/desktop|sozinho|isolad/i.test(s)),
        };
      }
      return {
        ...it,
        eligible: false,
        peripheralPendingDesktop: true,
      };
    }
    return it;
  });

  const eligibleAmount = computeEligibleAmountWithTaxes(
    reconciledItems,
    Number(analysis.totalAmount) || 0,
    desktopSatisfied
  );
  const totalAmount = Math.max(Number(analysis.totalAmount) || 0, eligibleAmount);
  const reimbursementAmount = Math.min(Math.max(0, eligibleAmount), safeQuota);
  const refundDue = Math.max(0, safeQuota - reimbursementAmount);

  const hasEligibleItem = reconciledItems.some((i) => i.eligible && i.category !== 'nao_permitido');
  const hasPendingPeripheral = reconciledItems.some(
    (i) => i.category === 'periferico_desktop' && i.peripheralPendingDesktop
  );
  const hasDisqualifiedEquipment = reconciledItems.some(
    (i) => i.category !== 'nao_permitido' && !i.eligible && !i.peripheralPendingDesktop
  );
  const hasRuleFailure = (analysis.checkedRules || []).some((r) => r.status === 'falha');
  const existingEligibleSum = computeUserPortfolioSummary(
    existingSubmissions,
    safeQuota
  ).eligibleAmount;
  const combinedEligibleSum = eligibleAmount + existingEligibleSum;

  const status: SubmissionStatus =
    hasPendingPeripheral && !hasEligibleItem && analysis.issues.length === 0 && !hasRuleFailure
      ? 'em_analise'
      : analysis.issues.length === 0 &&
          hasEligibleItem &&
          !hasDisqualifiedEquipment &&
          !hasRuleFailure &&
          (analysis.recommendedStatus === 'regular' ||
            (combinedEligibleSum > safeQuota && analysis.recommendedStatus !== 'irregular'))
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
  const safeItems = reconciledItems.slice(0, 30).map(sanitizeSubmissionItem);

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
    driveFolderId: clamp(driveFolderId, 128),
    driveFolderUrl: clamp(driveFolderUrl, 500),
    driveFileId: clamp(driveFileId, 128),
    driveFileUrl: clamp(driveFileUrl, 500),
    driveFileMimeType: clamp(driveFileMimeType, 80),
    driveFiles: sanitizeDriveFiles(driveFiles),
    manufacturerInfo: clamp(manufacturerInfo, 1500),
    manufacturerDatasheetUrl: clamp(manufacturerDatasheetUrl, 500),
    resubmissionCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  // Step 1: Create submission document
  let savedWithoutOptionalDriveFields = false;
  try {
    await setDoc(doc(db, 'submissions', subId), docData);
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error);
    const isPermErr =
      rawMsg.toLowerCase().includes('permission') ||
      (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'permission-denied');

    if (isPermErr) {
      const {
        driveFolderId: _dfi,
        driveFolderUrl: _dfu,
        driveFileId: _fid,
        driveFileUrl: _furl,
        driveFileMimeType: _fmime,
        driveFiles: _dfiles,
        manufacturerInfo: _minfo,
        manufacturerDatasheetUrl: _murl,
        resubmissionCount: _rcnt,
        ...coreDocData
      } = docData;
      try {
        await setDoc(doc(db, 'submissions', subId), coreDocData);
        savedWithoutOptionalDriveFields = true;
        console.warn(
          'Submission saved using 38 core fields (deployed rules rejected optional Drive/resubmission fields):',
          { subId, keyCount: Object.keys(coreDocData).length }
        );
      } catch (coreError) {
        const byteLen = (v: string) => utf8Encoder.encode(v).length;
        const isId = (v: string) => v.length >= 1 && v.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(v);
        const isStr = (v: unknown, max: number) => typeof v === 'string' && byteLen(v) <= max;
        const isNum = (v: unknown, min: number, max: number) =>
          typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
        const failedChecks: string[] = [];
        if (!isId(docData.id)) failedChecks.push(`id:${docData.id}`);
        if (!isStr(docData.protocol, 40)) failedChecks.push(`protocol:${byteLen(docData.protocol)}`);
        if (!isId(docData.userId)) failedChecks.push(`userId:${docData.userId}`);
        if (!isStr(docData.userEmail, 200)) failedChecks.push(`userEmail:${byteLen(docData.userEmail)}`);
        if (!isStr(docData.userName, 160)) failedChecks.push(`userName:${byteLen(docData.userName)}`);
        if (!isStr(docData.userCpf, 14)) failedChecks.push(`userCpf:${byteLen(docData.userCpf)}`);
        if (!isStr(docData.userMatricula, 40)) failedChecks.push(`userMatricula:${byteLen(docData.userMatricula)}`);
        if (!isStr(docData.domainUnit, 60)) failedChecks.push(`domainUnit:${byteLen(docData.domainUnit)}`);
        if (!isStr(docData.invoiceNumber, 40)) failedChecks.push(`invoiceNumber:${byteLen(docData.invoiceNumber)}`);
        if (!isStr(docData.invoiceAccessKey, 64)) failedChecks.push(`invoiceAccessKey:${byteLen(docData.invoiceAccessKey)}`);
        if (!isStr(docData.issuerName, 200)) failedChecks.push(`issuerName:${byteLen(docData.issuerName)}`);
        if (!isStr(docData.issuerCnpj, 24)) failedChecks.push(`issuerCnpj:${byteLen(docData.issuerCnpj)}`);
        if (!isStr(docData.issueDate, 20)) failedChecks.push(`issueDate:${byteLen(docData.issueDate)}`);
        if (!isStr(docData.buyerNameOnInvoice, 200)) failedChecks.push(`buyerNameOnInvoice:${byteLen(docData.buyerNameOnInvoice)}`);
        if (!isStr(docData.buyerCpfOnInvoice, 24)) failedChecks.push(`buyerCpfOnInvoice:${byteLen(docData.buyerCpfOnInvoice)}`);
        if (!isNum(docData.totalAmount, 0, 500000)) failedChecks.push(`totalAmount:${docData.totalAmount}`);
        if (!isNum(docData.eligibleAmount, 0, 500000)) failedChecks.push(`eligibleAmount:${docData.eligibleAmount}`);
        if (!isNum(docData.reimbursementAmount, 0, 5000)) failedChecks.push(`reimbursementAmount:${docData.reimbursementAmount}`);
        if (!isNum(docData.refundDue, 0, 5000)) failedChecks.push(`refundDue:${docData.refundDue}`);
        if (!isStr(docData.fileName, 160)) failedChecks.push(`fileName:${byteLen(docData.fileName)}`);
        if (!isStr(docData.fileHash, 80)) failedChecks.push(`fileHash:${byteLen(docData.fileHash)}`);
        if (!isStr(docData.monthKey, 10)) failedChecks.push(`monthKey:${byteLen(docData.monthKey)}`);
        if (!isStr(docData.termAcceptedAt, 40)) failedChecks.push(`termAcceptedAt:${byteLen(docData.termAcceptedAt)}`);
        if (!Array.isArray(docData.items) || docData.items.length > 10) failedChecks.push(`itemsLen:${docData.items?.length}`);
        if (typeof docData.aiAnalysis !== 'object' || docData.aiAnalysis === null) failedChecks.push('aiAnalysisNotMap');
        console.error('Submission payload diagnostics (core-38 also failed):', {
          subId,
          status,
          keyId,
          fullKeyCount: Object.keys(docData).length,
          coreKeyCount: Object.keys(coreDocData).length,
          failedChecks,
          userId: user.uid,
          userEmail: user.email,
          userCpf: docData.userCpf,
          protocol: docData.protocol,
          itemsCount: safeItems.length,
          driveFilesCount: docData.driveFiles.length,
          thumbLen: byteLen(docData.previewThumbnail),
          rawError: rawMsg,
          coreError: coreError instanceof Error ? coreError.message : String(coreError),
        });
        handleFirestoreError(coreError, OperationType.CREATE, `submissions/${subId}`);
      }
    } else {
      handleFirestoreError(error, OperationType.CREATE, `submissions/${subId}`);
    }
  }
  void savedWithoutOptionalDriveFields;

  // Step 2: Register anti-duplicity invoice key (rollback submission on failure)
  if (keyId) {
    try {
      await setDoc(doc(db, 'invoice_registry', keyId), {
        keyId,
        submissionId: subId,
        ownerId: user.uid,
        invoiceNumber: clamp(analysis.invoiceNumber || 'S/N', 40),
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      await deleteDoc(doc(db, 'submissions', subId)).catch(() => undefined);
      handleFirestoreError(error, OperationType.WRITE, `invoice_registry/${keyId}`);
    }
  }

  // Step 3: Sync user profile CPF/matrícula/status (respecting Firestore rules self-promotion guard)
  const canSelfPromoteRegular =
    user.submissionStatus === 'nao_enviado' || user.role === 'admin_master';
  const nextUserStatus: UserSubmissionStatus =
    status === 'regular' && !canSelfPromoteRegular
      ? user.submissionStatus === 'regular'
        ? 'regular'
        : 'em_analise'
      : status;
  try {
    await updateDoc(doc(db, 'users', user.uid), {
      cpf: clamp(cpf, 14),
      matricula: clamp(matricula, 40),
      submissionStatus: nextUserStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
  }

  // Step 4: Append immutable audit log
  const auditId = makeSafeId('aud');
  try {
    await setDoc(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: user.uid,
      actorEmail: clamp(user.email, 200),
      actorRole: user.role,
      actionType: 'SUBMISSION_CREATED',
      targetType: 'submission',
      targetId: subId,
      targetLabel: clamp(`${protocol} · ${user.displayName}`, 200),
      previousState: user.submissionStatus,
      newState: status,
      justification:
        status === 'irregular'
          ? clamp(`Irregularidades detectadas pela IA: ${analysis.issues.join(' | ')}`, 1000)
          : clamp(`Envio registrado com análise automática (${analysis.confidence}% legibilidade).`, 1000),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `audit_logs/${auditId}`);
  }

  // Step 5: Automatic in-app notification when new irregularity/pending item is flagged
  if (status === 'irregular' || status === 'em_analise') {
    const notifId = makeSafeId('ntf');
    try {
      await setDoc(doc(db, 'notifications', notifId), {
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
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `notifications/${notifId}`);
    }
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
  fileHash?: string,
  extras?: {
    manufacturerInfo?: string;
    manufacturerDatasheetUrl?: string;
    driveFolderId?: string;
    driveFolderUrl?: string;
    driveFileId?: string;
    driveFileUrl?: string;
    driveFileMimeType?: string;
    driveFiles?: DriveFileEntry[];
  }
): Promise<void> {
  const path = `submissions/${submission.id}`;
  try {
    const batch = writeBatch(db);
    const nextResubCount = Math.min(100, (submission.resubmissionCount || 0) + 1);
    const updatePayload: Record<string, unknown> = {
      status: 'recurso',
      appealNotes: clamp(appealNotes, 1500),
      resubmissionCount: nextResubCount,
      updatedAt: serverTimestamp(),
    };

    if (extras?.manufacturerInfo !== undefined) {
      updatePayload.manufacturerInfo = clamp(extras.manufacturerInfo, 1500);
    }
    if (extras?.manufacturerDatasheetUrl !== undefined) {
      updatePayload.manufacturerDatasheetUrl = clamp(extras.manufacturerDatasheetUrl, 500);
    }
    if (extras?.driveFolderId) {
      updatePayload.driveFolderId = clamp(extras.driveFolderId, 128);
    }
    if (extras?.driveFolderUrl) {
      updatePayload.driveFolderUrl = clamp(extras.driveFolderUrl, 500);
    }
    if (extras?.driveFileId) {
      updatePayload.driveFileId = clamp(extras.driveFileId, 128);
    }
    if (extras?.driveFileUrl) {
      updatePayload.driveFileUrl = clamp(extras.driveFileUrl, 500);
    }
    if (extras?.driveFileMimeType) {
      updatePayload.driveFileMimeType = clamp(extras.driveFileMimeType, 80);
    }
    if (extras?.driveFiles) {
      updatePayload.driveFiles = sanitizeDriveFiles(extras.driveFiles);
    }

    if (newAnalysis && newItems) {
      const eligibleAmount = computeEligibleAmountWithTaxes(
        newItems,
        Number(newAnalysis.totalAmount) || 0
      );
      const totalAmount = Math.max(Number(newAnalysis.totalAmount) || 0, eligibleAmount);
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
      updatePayload.items = newItems.slice(0, 30).map(sanitizeSubmissionItem);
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
      justification: clamp(
        appealNotes ||
          extras?.manufacturerInfo ||
          'Reenvio de Nota Fiscal / complementação de informações do fabricante.',
        1000
      ),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function attachDriveFilesToSubmission(
  user: UserProfile,
  submission: Submission,
  payload: {
    driveFolderId: string;
    driveFolderUrl: string;
    driveFileId?: string;
    driveFileUrl?: string;
    driveFileMimeType?: string;
    newFiles: DriveFileEntry[];
  }
): Promise<void> {
  const path = `submissions/${submission.id}`;
  try {
    const merged = sanitizeDriveFiles([...(submission.driveFiles || []), ...payload.newFiles]);
    const updatePayload: Record<string, unknown> = {
      driveFolderId: clamp(payload.driveFolderId, 128),
      driveFolderUrl: clamp(payload.driveFolderUrl, 500),
      driveFiles: merged,
      updatedAt: serverTimestamp(),
    };
    if (payload.driveFileId) updatePayload.driveFileId = clamp(payload.driveFileId, 128);
    if (payload.driveFileUrl) updatePayload.driveFileUrl = clamp(payload.driveFileUrl, 500);
    if (payload.driveFileMimeType) {
      updatePayload.driveFileMimeType = clamp(payload.driveFileMimeType, 80);
    }

    const batch = writeBatch(db);
    batch.update(doc(db, 'submissions', submission.id), updatePayload);

    const auditId = makeSafeId('aud');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: user.uid,
      actorEmail: clamp(user.email, 200),
      actorRole: user.role,
      actionType: 'DRIVE_FILES_ATTACHED',
      targetType: 'submission',
      targetId: submission.id,
      targetLabel: `${submission.protocol} · ${user.displayName}`,
      previousState: submission.status,
      newState: submission.status,
      justification: clamp(
        `Arquivos salvos na pasta Google Drive (${payload.newFiles.map((f) => f.name).join(', ')}).`,
        1000
      ),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface DeleteSubmissionPermission {
  allowed: boolean;
  isAdmin: boolean;
  isWithin48h: boolean;
  isWithinDeadline: boolean;
  remainingHours: number;
  submissionEndDate: string;
  reason?: string;
}

export function canUserDeleteSubmission(
  user: UserProfile,
  submission: Submission,
  settings: DecreeSettings
): DeleteSubmissionPermission {
  const submissionEndDate = computeSubmissionEndDate(
    settings.submissionStartDate,
    settings.submissionDeadlineDays
  );
  const todayIso = new Date().toISOString().slice(0, 10);
  const isWithinDeadline = todayIso <= submissionEndDate;
  const isAdmin = user.role === 'admin_master';
  const isOwner = user.uid === submission.userId;

  let createdMs = 0;
  const rawCreated = submission.createdAt;
  if (rawCreated) {
    if (typeof rawCreated === 'string') {
      const parsed = new Date(rawCreated).getTime();
      if (!Number.isNaN(parsed)) createdMs = parsed;
    } else if (typeof rawCreated === 'object' && 'toMillis' in rawCreated && typeof rawCreated.toMillis === 'function') {
      createdMs = rawCreated.toMillis();
    } else if (typeof rawCreated === 'object' && 'toDate' in rawCreated && typeof rawCreated.toDate === 'function') {
      createdMs = rawCreated.toDate().getTime();
    }
  } else if (isOwner) {
    createdMs = Date.now();
  }

  const maxMs = 48 * 3600 * 1000;
  const elapsedMs = createdMs > 0 ? Math.max(0, Date.now() - createdMs) : maxMs + 1;
  const isWithin48h = createdMs > 0 && elapsedMs <= maxMs;
  const remainingHours = isWithin48h
    ? Math.max(0, Math.ceil((maxMs - elapsedMs) / 3600000))
    : 0;

  if (isAdmin) {
    return {
      allowed: true,
      isAdmin: true,
      isWithin48h,
      isWithinDeadline,
      remainingHours,
      submissionEndDate,
    };
  }

  if (!isOwner) {
    return {
      allowed: false,
      isAdmin: false,
      isWithin48h,
      isWithinDeadline,
      remainingHours,
      submissionEndDate,
      reason: 'Apenas o próprio servidor ou um administrador pode excluir esta prestação.',
    };
  }

  if (!isWithinDeadline) {
    return {
      allowed: false,
      isAdmin: false,
      isWithin48h,
      isWithinDeadline,
      remainingHours,
      submissionEndDate,
      reason: 'O prazo estabelecido pelo Decreto para novas prestações já foi encerrado.',
    };
  }

  if (!isWithin48h) {
    return {
      allowed: false,
      isAdmin: false,
      isWithin48h,
      isWithinDeadline,
      remainingHours,
      submissionEndDate,
      reason: 'O prazo de 48 horas para exclusão pelo próprio servidor expirou.',
    };
  }

  return {
    allowed: true,
    isAdmin: false,
    isWithin48h,
    isWithinDeadline,
    remainingHours,
    submissionEndDate,
  };
}

export async function deleteSubmissionAndReset(
  actor: UserProfile,
  submission: Submission,
  settings: DecreeSettings,
  reason = '',
  remainingSubmissions: Submission[] = []
): Promise<void> {
  const perm = canUserDeleteSubmission(actor, submission, settings);
  if (!perm.allowed) {
    throw new Error(perm.reason || 'Não é permitido excluir esta prestação neste momento.');
  }

  const keyId = normalizeInvoiceKey(
    submission.invoiceAccessKey,
    submission.issuerCnpj,
    submission.invoiceNumber
  );

  let shouldDeleteRegistry = false;
  if (keyId) {
    try {
      const regSnap = await getDoc(doc(db, 'invoice_registry', keyId));
      if (regSnap.exists()) {
        const regData = regSnap.data() as { submissionId?: string; ownerId?: string };
        if (
          regData.submissionId === submission.id ||
          regData.ownerId === submission.userId ||
          actor.role === 'admin_master'
        ) {
          shouldDeleteRegistry = true;
        }
      }
    } catch {
      // Non-blocking: proceed with submission deletion
    }
  }

  const others = remainingSubmissions.filter((s) => s.id !== submission.id);
  let nextUserStatus: UserSubmissionStatus = 'nao_enviado';
  if (others.length > 0) {
    const portfolio = computeUserPortfolioSummary(others, settings.quotaAmount);
    const computed = portfolio.combinedStatus;
    if (computed === 'regular' && actor.role !== 'admin_master' && actor.submissionStatus !== 'nao_enviado' && actor.submissionStatus !== 'regular') {
      nextUserStatus = 'em_analise';
    } else {
      nextUserStatus = computed;
    }
  }

  const path = `submissions/${submission.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'submissions', submission.id));

    if (shouldDeleteRegistry && keyId) {
      batch.delete(doc(db, 'invoice_registry', keyId));
    }

    batch.update(doc(db, 'users', submission.userId), {
      submissionStatus: nextUserStatus,
      updatedAt: serverTimestamp(),
    });

    const auditId = makeSafeId('aud');
    const defaultReason =
      actor.role === 'admin_master' && actor.uid !== submission.userId
        ? `Exclusão administrativa realizada por ${actor.email} para permitir novo envio.`
        : 'Exclusão realizada pelo próprio servidor dentro do prazo de 48 horas para enviar nova prestação.';
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: actor.uid,
      actorEmail: clamp(actor.email, 200),
      actorRole: actor.role,
      actionType: 'SUBMISSION_DELETED',
      targetType: 'submission',
      targetId: submission.id,
      targetLabel: clamp(`${submission.protocol} · ${submission.userName}`, 200),
      previousState: submission.status,
      newState: 'excluído (novo envio liberado)',
      justification: clamp(reason.trim() || defaultReason, 1000),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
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

// ---------------------------------------------------------------------------
// Authorized Manufacturers & Models Catalog
// ---------------------------------------------------------------------------
export function subscribeAuthorizedModels(
  onData: (rows: AuthorizedModel[]) => void
): Unsubscribe {
  const path = 'authorized_models';
  const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(300));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as AuthorizedModel));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function upsertAuthorizedModel(
  actor: UserProfile,
  input: {
    id?: string;
    manufacturer: string;
    model: string;
    category: 'notebook' | 'desktop' | 'tablet';
    specsSummary: string;
    datasheetUrl: string;
    sourceType?: AuthorizedModelSource;
    active?: boolean;
  }
): Promise<AuthorizedModel> {
  const manufacturer = clamp(input.manufacturer.trim(), 100);
  const model = clamp(input.model.trim(), 160);
  if (!manufacturer || !model) {
    throw new Error('Fabricante e modelo são obrigatórios.');
  }
  const normalizedKey = normalizeModelKey(manufacturer, model);
  const docId = input.id && input.id.trim() ? input.id.trim() : makeModelDocId(manufacturer, model);
  const ref = doc(db, 'authorized_models', docId);
  const nowIso = new Date().toISOString();

  try {
    const snap = await getDoc(ref);
    const batch = writeBatch(db);
    const active = input.active !== undefined ? Boolean(input.active) : true;
    const sourceType: AuthorizedModelSource = input.sourceType || 'admin_manual';

    if (snap.exists()) {
      const existing = snap.data() as AuthorizedModel;
      batch.update(ref, {
        id: existing.id,
        manufacturer,
        model,
        normalizedKey,
        category: input.category,
        specsSummary: clamp(input.specsSummary.trim(), 1000),
        datasheetUrl: clamp(input.datasheetUrl.trim(), 500),
        sourceType: existing.sourceType === 'admin_manual' ? 'admin_manual' : sourceType,
        addedByUid: existing.addedByUid,
        addedByEmail: existing.addedByEmail,
        active,
        createdAt: existing.createdAt,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(ref, {
        id: docId,
        manufacturer,
        model,
        normalizedKey,
        category: input.category,
        specsSummary: clamp(input.specsSummary.trim(), 1000),
        datasheetUrl: clamp(input.datasheetUrl.trim(), 500),
        sourceType,
        addedByUid: actor.uid,
        addedByEmail: clamp(actor.email, 200),
        active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const auditId = makeSafeId('aud');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: actor.uid,
      actorEmail: clamp(actor.email, 200),
      actorRole: actor.role,
      actionType: snap.exists() ? 'AUTHORIZED_MODEL_UPDATED' : 'AUTHORIZED_MODEL_CREATED',
      targetType: 'authorized_model',
      targetId: docId,
      targetLabel: clamp(`${manufacturer} ${model}`, 200),
      previousState: snap.exists() ? 'Modelo existente' : 'Não cadastrado',
      newState: active ? `${input.category} · ativo (${sourceType})` : `${input.category} · inativo`,
      justification: clamp(input.specsSummary.trim() || 'Cadastro na lista oficial de modelos autorizados.', 1000),
      createdAt: serverTimestamp(),
    });

    await batch.commit();

    return {
      id: docId,
      manufacturer,
      model,
      normalizedKey,
      category: input.category,
      specsSummary: clamp(input.specsSummary.trim(), 1000),
      datasheetUrl: clamp(input.datasheetUrl.trim(), 500),
      sourceType,
      addedByUid: actor.uid,
      addedByEmail: actor.email,
      active,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `authorized_models/${docId}`);
  }
}

export async function toggleAuthorizedModelActive(
  actor: UserProfile,
  entry: AuthorizedModel,
  active: boolean
): Promise<void> {
  const ref = doc(db, 'authorized_models', entry.id);
  try {
    const batch = writeBatch(db);
    batch.update(ref, {
      id: entry.id,
      manufacturer: clamp(entry.manufacturer, 100),
      model: clamp(entry.model, 160),
      normalizedKey: clamp(entry.normalizedKey, 180),
      category: entry.category,
      specsSummary: clamp(entry.specsSummary, 1000),
      datasheetUrl: clamp(entry.datasheetUrl, 500),
      sourceType: entry.sourceType,
      addedByUid: entry.addedByUid,
      addedByEmail: clamp(entry.addedByEmail, 200),
      active,
      createdAt: entry.createdAt,
      updatedAt: serverTimestamp(),
    });

    const auditId = makeSafeId('aud');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: actor.uid,
      actorEmail: clamp(actor.email, 200),
      actorRole: actor.role,
      actionType: 'AUTHORIZED_MODEL_TOGGLED',
      targetType: 'authorized_model',
      targetId: entry.id,
      targetLabel: clamp(`${entry.manufacturer} ${entry.model}`, 200),
      previousState: entry.active ? 'ativo' : 'inativo',
      newState: active ? 'ativo' : 'inativo',
      justification: active
        ? 'Reativação do modelo para aprovação automática.'
        : 'Desativação administrativa do modelo na lista autorizada.',
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `authorized_models/${entry.id}`);
  }
}

export async function deleteAuthorizedModel(
  actor: UserProfile,
  entry: AuthorizedModel
): Promise<void> {
  const ref = doc(db, 'authorized_models', entry.id);
  try {
    await deleteDoc(ref);
    const auditId = makeSafeId('aud');
    await setDoc(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorId: actor.uid,
      actorEmail: clamp(actor.email, 200),
      actorRole: actor.role,
      actionType: 'AUTHORIZED_MODEL_DELETED',
      targetType: 'authorized_model',
      targetId: entry.id,
      targetLabel: clamp(`${entry.manufacturer} ${entry.model}`, 200),
      previousState: `${entry.category} (${entry.sourceType})`,
      newState: 'removido',
      justification: 'Remoção administrativa da lista de modelos autorizados.',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `authorized_models/${entry.id}`);
  }
}

export async function autoRegisterDatasheetModels(
  actor: UserProfile,
  models: Array<{
    manufacturer: string;
    model: string;
    category: 'notebook' | 'desktop' | 'tablet';
    specsSummary: string;
    datasheetUrl: string;
  }>
): Promise<number> {
  if (!models || models.length === 0) return 0;
  let addedCount = 0;

  for (const m of models.slice(0, 5)) {
    const manufacturer = clamp(m.manufacturer.trim(), 100);
    const model = clamp(m.model.trim(), 160);
    if (!manufacturer || !model) continue;

    const docId = makeModelDocId(manufacturer, model);
    const ref = doc(db, 'authorized_models', docId);
    try {
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) continue;

      const batch = writeBatch(db);
      batch.set(ref, {
        id: docId,
        manufacturer,
        model,
        normalizedKey: normalizeModelKey(manufacturer, model),
        category: m.category,
        specsSummary: clamp(m.specsSummary || '', 1000),
        datasheetUrl: clamp(m.datasheetUrl || '', 500),
        sourceType: 'datasheet_ia',
        addedByUid: actor.uid,
        addedByEmail: clamp(actor.email, 200),
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const auditId = makeSafeId('aud');
      batch.set(doc(db, 'audit_logs', auditId), {
        id: auditId,
        actorId: actor.uid,
        actorEmail: clamp(actor.email, 200),
        actorRole: actor.role,
        actionType: 'AUTHORIZED_MODEL_AUTO_ADDED',
        targetType: 'authorized_model',
        targetId: docId,
        targetLabel: clamp(`${manufacturer} ${model}`, 200),
        previousState: 'Não cadastrado',
        newState: `${m.category} · aprovado via datasheet IA`,
        justification: clamp(
          m.specsSummary || 'Inclusão automática após verificação de datasheet conforme Anexo Único.',
          1000
        ),
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      addedCount += 1;
    } catch (err) {
      // Non-blocking: do not fail user submission if catalog registration races or is rejected
      console.warn('Could not auto-register datasheet model:', docId, err);
    }
  }

  return addedCount;
}

