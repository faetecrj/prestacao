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

export type EquipmentCategory =
  | 'notebook'
  | 'desktop'
  | 'tablet'
  | 'periferico_desktop'
  | 'nao_permitido';

export type DesktopComponentRole =
  | 'complete'
  | 'cpu'
  | 'motherboard'
  | 'ram'
  | 'storage'
  | 'psu'
  | 'case'
  | 'gpu'
  | 'cooler'
  | 'network_adapter';

export const DESKTOP_COMPONENT_LABELS: Record<DesktopComponentRole, string> = {
  complete: 'Desktop completo',
  cpu: 'Processador (CPU)',
  motherboard: 'Placa-mãe',
  ram: 'Memória RAM',
  storage: 'Armazenamento (SSD/HD)',
  psu: 'Fonte de alimentação',
  case: 'Gabinete',
  gpu: 'Placa de vídeo',
  cooler: 'Cooler / Refrigeração',
  network_adapter: 'Placa de rede / Wi-Fi',
};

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
  peripheralPendingDesktop?: boolean;
  componentRole?: DesktopComponentRole;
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
  periferico_desktop: 'Periférico de Desktop',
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

const VALID_COMPONENT_ROLES: ReadonlyArray<DesktopComponentRole> = [
  'complete',
  'cpu',
  'motherboard',
  'ram',
  'storage',
  'psu',
  'case',
  'gpu',
  'cooler',
  'network_adapter',
];

export function inferDesktopComponentRole(
  item: Pick<InvoiceItem, 'category' | 'componentRole' | 'description' | 'brandModel'>
): DesktopComponentRole | null {
  if (item.category !== 'desktop') return null;
  if (item.componentRole && VALID_COMPONENT_ROLES.includes(item.componentRole)) {
    return item.componentRole;
  }

  const text = `${item.description || ''} ${item.brandModel || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  // Check explicit complete desktop systems first
  if (
    /\b(computador\s+desktop|desktop\s+completo|pc\s+completo|pc\s+montado|all[\s-]*in[\s-]*one|mini[\s-]*pc|\bsff\b|optiplex|thinkcentre|prodesk|vostro\s+desktop|ideacentre)\b/.test(
      text
    )
  ) {
    return 'complete';
  }

  // If a single line item describes CPU + RAM + storage together, it's a complete PC
  const mentionsCpu = /\b(core\s*i[3579]|ryzen\s*[3579]|processador|intel\s+i[3579]|athlon|xeon)\b/.test(text);
  const mentionsRam = /\b(\d+\s*gb\s*(?:de\s*)?(?:ram|ddr[345])|ddr[345]|memoria\s+ram)\b/.test(text);
  const mentionsStorage = /\b(\d+\s*(?:gb|tb)\s*(?:ssd|nvme|hdd)|ssd\s*\d+|nvme\s*\d+|hd\s*\d+\s*tb)\b/.test(text);
  if (mentionsCpu && mentionsRam && mentionsStorage) {
    return 'complete';
  }

  if (/\b(placa[\s-]*mae|motherboard|mainboard|mobo)\b/.test(text)) return 'motherboard';
  if (/\b(placa\s+de\s+video|gpu|geforce|rtx\s*\d{3,4}|gtx\s*\d{3,4}|radeon\s*rx|vga\s+pci)\b/.test(text)) return 'gpu';
  if (/\b(fonte\s+(?:de\s+alimenta|atx|modular|real|pfc|80\s*plus|\d{3,4}\s*w)|psu|fonte\s+\d{3,4}w)\b/.test(text)) return 'psu';
  if (/\b(gabinete|chassis|mid[\s-]*tower|full[\s-]*tower|mini[\s-]*tower)\b/.test(text)) return 'case';
  if (/\b(water[\s-]*cooler|air[\s-]*cooler|cooler\s+para\s+processador|cooler\s+cpu|ventoinha|fan\s+\d{2,3}\s*mm)\b/.test(text)) return 'cooler';
  if (/\b(placa\s+de\s+rede|adaptador\s*(?:wi[\s-]*fi|ethernet|pci[\s-]*e))\b/.test(text)) return 'network_adapter';
  if (/\b(ssd|nvme|m\.2|hdd|disco\s+rigido|hd\s+interno|hd\s+sata)\b/.test(text)) return 'storage';
  if (/\b(memoria\s*(?:ram|ddr[345])?|ddr[345]\b|udimm|dimm)\b/.test(text) && !mentionsCpu) return 'ram';
  if (/\b(processador|cpu\b|core\s*i[3579]|ryzen\s*[3579]|athlon|celeron|pentium|xeon)\b/.test(text)) return 'cpu';

  return 'complete';
}

export type EssentialDesktopPart = 'cpu' | 'motherboard' | 'ram' | 'storage';

export interface DesktopBuildEvaluation {
  hasCompleteDesktop: boolean;
  isCustomBuild: boolean;
  hasCpu: boolean;
  hasMotherboard: boolean;
  hasRam: boolean;
  hasStorage: boolean;
  hasPsu: boolean;
  hasCase: boolean;
  hasGpu: boolean;
  missingEssential: EssentialDesktopPart[];
  missingEssentialLabels: string[];
  optionalWarnings: string[];
  isFunctional: boolean;
}

const ESSENTIAL_PART_LABELS: Record<EssentialDesktopPart, string> = {
  cpu: 'Processador (CPU)',
  motherboard: 'Placa-mãe',
  ram: 'Memória RAM',
  storage: 'Armazenamento (SSD/HD)',
};

export function evaluateDesktopBuildCompleteness(items: InvoiceItem[]): DesktopBuildEvaluation {
  let hasCompleteDesktop = false;
  let componentCount = 0;
  let hasCpu = false;
  let hasMotherboard = false;
  let hasRam = false;
  let hasStorage = false;
  let hasPsu = false;
  let hasCase = false;
  let hasGpu = false;

  for (const item of items || []) {
    if (item.category !== 'desktop') continue;
    const role = inferDesktopComponentRole(item);
    if (!role) continue;
    if (role === 'complete') {
      if (item.eligible) hasCompleteDesktop = true;
      continue;
    }
    componentCount += 1;
    if (role === 'cpu') hasCpu = true;
    else if (role === 'motherboard') hasMotherboard = true;
    else if (role === 'ram') hasRam = true;
    else if (role === 'storage') hasStorage = true;
    else if (role === 'psu') hasPsu = true;
    else if (role === 'case') hasCase = true;
    else if (role === 'gpu') hasGpu = true;
  }

  const isCustomBuild = !hasCompleteDesktop && componentCount > 0;
  const missingEssential: EssentialDesktopPart[] = [];
  if (isCustomBuild) {
    if (!hasCpu) missingEssential.push('cpu');
    if (!hasMotherboard) missingEssential.push('motherboard');
    if (!hasRam) missingEssential.push('ram');
    if (!hasStorage) missingEssential.push('storage');
  }

  const optionalWarnings: string[] = [];
  if (isCustomBuild && missingEssential.length === 0) {
    if (!hasPsu) {
      optionalWarnings.push('Fonte de alimentação não consta nesta NF-e (confirme compatibilidade/posse).');
    }
    if (!hasCase) {
      optionalWarnings.push('Gabinete não consta nesta NF-e (confirme compatibilidade/posse).');
    }
  }

  const isFunctional = hasCompleteDesktop || (isCustomBuild && missingEssential.length === 0);

  return {
    hasCompleteDesktop,
    isCustomBuild,
    hasCpu,
    hasMotherboard,
    hasRam,
    hasStorage,
    hasPsu,
    hasCase,
    hasGpu,
    missingEssential,
    missingEssentialLabels: missingEssential.map((k) => ESSENTIAL_PART_LABELS[k]),
    optionalWarnings,
    isFunctional,
  };
}

export function isPeripheralEligibleWithDesktop(item: InvoiceItem): boolean {
  if (item.category !== 'periferico_desktop') return false;
  return Boolean(item.eligible || item.peripheralPendingDesktop);
}

export function computeInvoiceEligibleWithTaxes(
  items: InvoiceItem[],
  invoiceTotalAmount: number,
  allowPeripherals: boolean
): number {
  const totalInv = Math.max(0, Number(invoiceTotalAmount) || 0);
  const isItemCounted = (i: InvoiceItem) => {
    if (i.category === 'nao_permitido') return false;
    if (i.category === 'periferico_desktop') {
      return allowPeripherals && isPeripheralEligibleWithDesktop(i);
    }
    return Boolean(i.eligible);
  };

  const eligibleItems = items.filter(isItemCounted);
  const eligibleSum = eligibleItems.reduce((sum, i) => sum + (Number(i.totalPrice) || 0), 0);
  const allItemsSum = items.reduce((sum, i) => sum + (Number(i.totalPrice) || 0), 0);
  const hasDisallowed = items.some((i) => !isItemCounted(i));

  if (eligibleItems.length === 0) return 0;
  // When all items are eligible, never drop ICMS/IPI/ST/taxes included in the NF-e total
  if (!hasDisallowed && totalInv > eligibleSum) {
    return totalInv;
  }
  // When mixed with non-eligible items, proportionally keep taxes on eligible items
  if (totalInv > allItemsSum && allItemsSum > 0) {
    const taxDelta = totalInv - allItemsSum;
    return Number((eligibleSum + taxDelta * (eligibleSum / allItemsSum)).toFixed(2));
  }
  return Number(eligibleSum.toFixed(2));
}

export interface SubmissionPortfolioBreakdown {
  submission: Submission;
  effectiveEligibleAmount: number;
  effectiveStatus: SubmissionStatus;
  hasUnlockedPeripherals: boolean;
  hasBlockedPeripherals: boolean;
  hasDesktop: boolean;
}

export interface UserPortfolioSummary {
  submissionCount: number;
  hasDesktop: boolean;
  hasPrimaryEquipment: boolean;
  hasAnyPeripherals: boolean;
  hasBlockedPeripherals: boolean;
  totalInvoicesAmount: number;
  eligibleAmount: number;
  reimbursementAmount: number;
  refundDue: number;
  excessAmount: number;
  combinedStatus: UserSubmissionStatus;
  perSubmission: SubmissionPortfolioBreakdown[];
}

export function computeUserPortfolioSummary(
  submissions: Submission[],
  quotaAmount = 5000
): UserPortfolioSummary {
  const safeQuota = Math.min(100000, Math.max(0, Number(quotaAmount) || 5000));
  if (!submissions || submissions.length === 0) {
    return {
      submissionCount: 0,
      hasDesktop: false,
      hasPrimaryEquipment: false,
      hasAnyPeripherals: false,
      hasBlockedPeripherals: false,
      totalInvoicesAmount: 0,
      eligibleAmount: 0,
      reimbursementAmount: 0,
      refundDue: safeQuota,
      excessAmount: 0,
      combinedStatus: 'nao_enviado',
      perSubmission: [],
    };
  }

  const hasDesktop = submissions.some((s) => {
    const items = s.items || [];
    const evalDesktop = evaluateDesktopBuildCompleteness(items);
    if (!evalDesktop.isFunctional) return false;
    // For custom builds, require at least one eligible desktop component
    return items.some((it) => it.category === 'desktop' && it.eligible);
  });
  const hasPrimaryEquipment = submissions.some((s) => {
    const items = s.items || [];
    const evalDesktop = evaluateDesktopBuildCompleteness(items);
    const hasValidDesktop =
      evalDesktop.isFunctional && items.some((it) => it.category === 'desktop' && it.eligible);
    return (
      hasValidDesktop ||
      items.some(
        (it) => (it.category === 'notebook' || it.category === 'tablet') && it.eligible
      )
    );
  });

  let hasAnyPeripherals = false;
  let hasBlockedPeripherals = false;
  let totalInvoicesAmount = 0;
  let eligibleAmount = 0;

  const perSubmission: SubmissionPortfolioBreakdown[] = submissions.map((sub) => {
    const subItems = sub.items || [];
    const subEval = evaluateDesktopBuildCompleteness(subItems);
    const subHasDesktop =
      subEval.isFunctional && subItems.some((it) => it.category === 'desktop' && it.eligible);
    const subHasEligiblePeripheral = subItems.some(isPeripheralEligibleWithDesktop);
    if (subHasEligiblePeripheral) hasAnyPeripherals = true;

    const hasBlocked = subHasEligiblePeripheral && !hasDesktop;
    if (hasBlocked) hasBlockedPeripherals = true;

    const hasUnlocked = subHasEligiblePeripheral && hasDesktop;
    const effEligible = computeInvoiceEligibleWithTaxes(
      subItems,
      Number(sub.totalAmount) || 0,
      hasDesktop
    );

    totalInvoicesAmount += Math.max(0, Number(sub.totalAmount) || 0);
    eligibleAmount += effEligible;

    // Effective display status for each invoice in portfolio context
    let effStatus: SubmissionStatus = sub.status;
    if (!sub.manualOverride) {
      if (hasBlocked && effEligible === 0) {
        effStatus = 'em_analise';
      } else if (hasUnlocked && sub.status !== 'irregular' && !sub.aiAnalysis?.issues?.some((iss) => !/desktop/i.test(iss))) {
        effStatus = 'regular';
      }
    }

    return {
      submission: sub,
      effectiveEligibleAmount: effEligible,
      effectiveStatus: effStatus,
      hasUnlockedPeripherals: hasUnlocked,
      hasBlockedPeripherals: hasBlocked,
      hasDesktop: subHasDesktop,
    };
  });

  totalInvoicesAmount = Number(totalInvoicesAmount.toFixed(2));
  eligibleAmount = Number(eligibleAmount.toFixed(2));
  const reimbursementAmount = Number(Math.min(eligibleAmount, safeQuota).toFixed(2));
  const refundDue = Number(Math.max(0, safeQuota - reimbursementAmount).toFixed(2));
  const excessAmount = Number(Math.max(0, eligibleAmount - safeQuota).toFixed(2));

  const anyManualRegular = submissions.some((s) => s.manualOverride && s.status === 'regular');
  const anyAppeal = submissions.some((s) => s.status === 'recurso');
  const anyHardIrregular = submissions.some(
    (s) =>
      s.status === 'irregular' &&
      !(
        hasDesktop &&
        (s.items || []).some(isPeripheralEligibleWithDesktop) &&
        (s.aiAnalysis?.issues || []).every((iss) => /desktop|perif[eé]ric/i.test(iss))
      )
  );
  const anyInReview = perSubmission.some((p) => p.effectiveStatus === 'em_analise');

  let combinedStatus: UserSubmissionStatus;
  if (anyHardIrregular) {
    combinedStatus = 'irregular';
  } else if (anyAppeal) {
    combinedStatus = 'recurso';
  } else if (hasBlockedPeripherals && !hasPrimaryEquipment) {
    combinedStatus = 'em_analise';
  } else if (anyManualRegular) {
    combinedStatus = 'regular';
  } else if (anyInReview && !hasPrimaryEquipment) {
    combinedStatus = 'em_analise';
  } else if (hasPrimaryEquipment && !anyInReview && eligibleAmount > 0) {
    combinedStatus = 'regular';
  } else if (hasPrimaryEquipment && eligibleAmount >= safeQuota) {
    combinedStatus = 'regular';
  } else if (anyInReview) {
    combinedStatus = 'em_analise';
  } else {
    combinedStatus = submissions[0].status;
  }

  return {
    submissionCount: submissions.length,
    hasDesktop,
    hasPrimaryEquipment,
    hasAnyPeripherals,
    hasBlockedPeripherals,
    totalInvoicesAmount,
    eligibleAmount,
    reimbursementAmount,
    refundDue,
    excessAmount,
    combinedStatus,
    perSubmission,
  };
}


