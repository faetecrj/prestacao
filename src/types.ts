import type { Timestamp } from 'firebase/firestore';

export const PERMANENT_ADMIN_EMAIL = 'flavio.nunes@vpa.faetec.rj.gov.br';
export const FAETEC_EMAIL_REGEX = /^[^@\s]+@([a-z0-9-]+\.)*faetec\.rj\.gov\.br$/i;

export type UserRole = 'servidor' | 'analista' | 'admin_master';

export type SubmissionStatus =
  | 'pendente'
  | 'em_analise'
  | 'regular'
  | 'irregular'
  | 'recurso';

export type UserSubmissionStatus = 'nao_enviado' | SubmissionStatus;

export type EquipmentCategory = 'notebook' | 'desktop' | 'tablet' | 'nao_permitido';

export type NotificationType =
  | 'irregularidade'
  | 'pendencia'
  | 'regularizacao'
  | 'recurso'
  | 'lembrete';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  domainUnit: string;
  photoURL: string;
  cpf: string;
  matricula: string;
  role: UserRole;
  submissionStatus: UserSubmissionStatus;
  loginCount: number;
  firstLoginAt: Timestamp | string | null;
  lastLoginAt: Timestamp | string | null;
  updatedAt: Timestamp | string | null;
}

export interface InvoiceItem {
  description: string;
  category: EquipmentCategory;
  manufacturer?: string;
  model?: string;
  brandModel: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  warrantyMonths: number;
  detectedSpecs: string;
  eligible: boolean;
  issues: string[];
  approvedByCatalog?: boolean;
  catalogMatchId?: string;
  datasheetChecked?: boolean;
  datasheetCompliant?: boolean;
  datasheetUrl?: string;
  datasheetSpecs?: string;
  newlyApprovedForCatalog?: boolean;
}

export interface CheckedRule {
  rule: string;
  status: 'ok' | 'alerta' | 'falha';
  detail: string;
}

export interface AiAnalysisResult {
  invoiceNumber: string;
  invoiceAccessKey: string;
  issuerName: string;
  issuerCnpj: string;
  issueDate: string;
  buyerNameOnInvoice: string;
  buyerCpfOnInvoice: string;
  totalAmount: number;
  items: InvoiceItem[];
  compliant: boolean;
  recommendedStatus: 'regular' | 'irregular' | 'em_analise';
  summary: string;
  issues: string[];
  checkedRules: CheckedRule[];
  confidence: number;
  analyzedAt?: string;
  datasheetSearchUsed?: boolean;
  newlyAuthorizedModels?: Array<{
    manufacturer: string;
    model: string;
    category: 'notebook' | 'desktop' | 'tablet';
    specsSummary: string;
    datasheetUrl: string;
  }>;
}

export type AuthorizedModelSource = 'admin_manual' | 'datasheet_ia';

export interface AuthorizedModel {
  id: string;
  manufacturer: string;
  model: string;
  normalizedKey: string;
  category: 'notebook' | 'desktop' | 'tablet';
  specsSummary: string;
  datasheetUrl: string;
  sourceType: AuthorizedModelSource;
  addedByUid: string;
  addedByEmail: string;
  active: boolean;
  createdAt: Timestamp | string | null;
  updatedAt: Timestamp | string | null;
}

export interface DatasheetResearchResult {
  manufacturer: string;
  model: string;
  category: 'notebook' | 'desktop' | 'tablet';
  compliant: boolean;
  specsSummary: string;
  datasheetUrl: string;
  issues: string[];
  sourceFound: boolean;
}

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  webViewLink: string;
  kind: 'nota_fiscal' | 'complemento_fabricante';
  uploadedAt: string;
  sizeBytes?: number;
}

export interface Submission {
  id: string;
  protocol: string;
  userId: string;
  userEmail: string;
  userName: string;
  userCpf: string;
  userMatricula: string;
  domainUnit: string;
  status: SubmissionStatus;
  invoiceNumber: string;
  invoiceAccessKey: string;
  issuerName: string;
  issuerCnpj: string;
  issueDate: string;
  buyerNameOnInvoice: string;
  buyerCpfOnInvoice: string;
  totalAmount: number;
  eligibleAmount: number;
  reimbursementAmount: number;
  refundDue: number;
  items: InvoiceItem[];
  aiAnalysis: {
    compliant: boolean;
    recommendedStatus: 'regular' | 'irregular' | 'em_analise';
    summary: string;
    issues: string[];
    checkedRules: CheckedRule[];
    confidence: number;
    analyzedAt: string;
  };
  termAccepted: boolean;
  termAcceptedAt: string;
  manualOverride: boolean;
  overrideReason: string;
  overrideByEmail: string;
  overrideAt: string;
  notifiedAt: string;
  notifiedCount: number;
  appealDeadline: string;
  appealNotes: string;
  previewThumbnail: string;
  fileName: string;
  fileHash: string;
  monthKey: string;
  driveFolderId?: string;
  driveFolderUrl?: string;
  driveFileId?: string;
  driveFileUrl?: string;
  driveFileMimeType?: string;
  driveFiles?: DriveFileEntry[];
  manufacturerInfo?: string;
  manufacturerDatasheetUrl?: string;
  resubmissionCount?: number;
  createdAt: Timestamp | string | null;
  updatedAt: Timestamp | string | null;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorEmail: string;
  actorRole: UserRole;
  actionType: string;
  targetType: string;
  targetId: string;
  targetLabel: string;
  previousState: string;
  newState: string;
  justification: string;
  createdAt: Timestamp | string | null;
}

export interface NotificationRecord {
  id: string;
  recipientId: string;
  recipientEmail: string;
  recipientName: string;
  submissionId: string;
  type: NotificationType;
  subject: string;
  bodySummary: string;
  channel: 'gmail' | 'in_app';
  sentByUid: string;
  sentByEmail: string;
  deliveryStatus: 'enviado' | 'registrado' | 'falhou';
  readByUser: boolean;
  createdAt: Timestamp | string | null;
}

export interface AccessLog {
  id: string;
  userId: string;
  email: string;
  displayName: string;
  domainUnit: string;
  role: UserRole;
  accessedAt: Timestamp | string | null;
}

export interface DecreeSettings {
  quotaAmount: number;
  eligibleStartDate: string;
  submissionStartDate: string;
  submissionDeadlineDays: number;
  appealDays: number;
  tabletMinRamGb: number;
  emailTemplateIrregular: string;
  emailTemplatePending: string;
  updatedByEmail: string;
  updatedAt: Timestamp | string | null;
}

export const DEFAULT_DECREE_SETTINGS: Omit<DecreeSettings, 'updatedAt'> = {
  quotaAmount: 5000,
  eligibleStartDate: '2026-01-01',
  submissionStartDate: '2027-01-01',
  submissionDeadlineDays: 120,
  appealDays: 10,
  tabletMinRamGb: 6,
  emailTemplateIrregular:
    'Prezado(a) {nome},\n\nSua prestação de contas referente à Cota Tecnológica FAETEC (Protocolo {protocolo} — Decreto Estadual nº 50.585/2026) apresentou irregularidades na análise técnica:\n\n{erros}\n\nConforme o Art. 7º § 1º do Decreto nº 50.585/2026, V.Sa. dispõe do prazo de {prazo_recurso} dias corridos (até {data_limite}) para acessar o sistema, apresentar recurso ou enviar documentação complementar.\n\nAtenciosamente,\nComissão Gestora — Cota Tecnológica FAETEC',
  emailTemplatePending:
    'Prezado(a) {nome},\n\nIdentificamos que sua prestação de contas referente à Cota Tecnológica FAETEC (Decreto Estadual nº 50.585/2026 — R$ 5.000,00) encontra-se PENDENTE de envio.\n\nAcesse o portal com sua conta Google institucional (*.faetec.rj.gov.br), aceite o Termo de Responsabilidade e Adesão (Art. 5º) e envie a Nota Fiscal Eletrônica (NF-e) emitida em seu nome e CPF até o prazo legal.\n\nAtenciosamente,\nComissão Gestora — Cota Tecnológica FAETEC',
  updatedByEmail: PERMANENT_ADMIN_EMAIL,
};

export const ROLE_LABELS: Record<UserRole, string> = {
  admin_master: 'Admin Master',
  analista: 'Analista',
  servidor: 'Servidor',
};

export const STATUS_LABELS: Record<UserSubmissionStatus, string> = {
  nao_enviado: 'Não enviado',
  pendente: 'Pendente',
  em_analise: 'Em análise',
  regular: 'Regular',
  irregular: 'Irregular',
  recurso: 'Em recurso',
};

export const CATEGORY_LABELS: Record<EquipmentCategory, string> = {
  notebook: 'Notebook',
  desktop: 'Desktop',
  tablet: 'Tablet',
  nao_permitido: 'Não permitido',
};

export function isFaetecEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return FAETEC_EMAIL_REGEX.test(email.trim().toLowerCase());
}

export function extractDomainUnit(email: string): string {
  const parts = email.toLowerCase().split('@');
  if (parts.length !== 2) return 'faetec';
  const domain = parts[1];
  const suffix = '.faetec.rj.gov.br';
  if (domain === 'faetec.rj.gov.br') return 'sede';
  if (domain.endsWith(suffix)) {
    const sub = domain.slice(0, -suffix.length);
    return sub.toUpperCase() || 'SEDE';
  }
  return 'FAETEC';
}

export function formatBRL(value: number | undefined | null): string {
  const safe = Number.isFinite(value) ? Number(value) : 0;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(safe);
}

export function formatDateBR(input: Timestamp | string | Date | null | undefined): string {
  if (!input) return '—';
  let date: Date;
  if (typeof input === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
      const [y, m, d] = input.split('-');
      return `${d}/${m}/${y}`;
    }
    date = new Date(input);
  } else if (input instanceof Date) {
    date = input;
  } else if (typeof input === 'object' && 'toDate' in input && typeof input.toDate === 'function') {
    date = input.toDate();
  } else {
    return '—';
  }
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function formatDateTimeBR(input: Timestamp | string | Date | null | undefined): string {
  if (!input) return '—';
  let date: Date;
  if (typeof input === 'string') {
    date = new Date(input);
  } else if (input instanceof Date) {
    date = input;
  } else if (typeof input === 'object' && 'toDate' in input && typeof input.toDate === 'function') {
    date = input.toDate();
  } else {
    return '—';
  }
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatCpf(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

export function computeSubmissionEndDate(startDate: string, days: number): string {
  const base = new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return '2027-05-01';
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export function normalizeModelKey(manufacturer: string, model: string): string {
  return `${manufacturer} ${model}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 160);
}

export function makeModelDocId(manufacturer: string, model: string): string {
  const slug = normalizeModelKey(manufacturer, model)
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 110);
  return `mod_${slug || Date.now()}`;
}

export function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

