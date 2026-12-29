import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const OPENROUTER_API_KEY =
  process.env.openrouter || process.env.OPENROUTER || process.env.OPENROUTER_API_KEY;
const OPENROUTER_MODEL =
  process.env.OPENROUTER_MODEL || 'nvidia/nemotron-3.5-super-vl:free';

const GEMINI_API_KEY =
  process.env.prestacao || process.env.PRESTACAO || process.env.GEMINI_API_KEY;

function resolveFirebaseProjectId(): string {
  const fromEnv = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { projectId?: unknown };
      if (typeof cfg.projectId === 'string' && cfg.projectId.trim()) {
        return cfg.projectId.trim();
      }
    }
  } catch {
    // Fallback below
  }
  return '';
}

const FIREBASE_PROJECT_ID = resolveFirebaseProjectId();
const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const FAETEC_EMAIL_REGEX = /^[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)*faetec\.rj\.gov\.br$/i;

interface JwkEntry {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
  use?: string;
}

let cachedJwks: { keys: Map<string, crypto.KeyObject>; expiresAt: number } = {
  keys: new Map(),
  expiresAt: 0,
};

async function getFirebasePublicKey(kid: string, forceRefresh = false): Promise<crypto.KeyObject | null> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks.expiresAt > now && cachedJwks.keys.has(kid)) {
    return cachedJwks.keys.get(kid) ?? null;
  }

  const resp = await fetch(GOOGLE_JWKS_URL);
  if (!resp.ok) {
    throw new Error('Falha ao consultar chaves públicas de autenticação.');
  }

  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;

  const body = (await resp.json()) as { keys?: JwkEntry[] };
  const map = new Map<string, crypto.KeyObject>();
  for (const jwk of body.keys || []) {
    if (jwk.kid && jwk.kty === 'RSA' && jwk.n && jwk.e) {
      const keyObj = crypto.createPublicKey({
        key: { kty: 'RSA', n: jwk.n, e: jwk.e },
        format: 'jwk',
      });
      map.set(jwk.kid, keyObj);
    }
  }
  cachedJwks = { keys: map, expiresAt: now + ttlMs };
  return map.get(kid) ?? null;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf-8')) as T;
}

function decodeBase64UrlBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

interface VerifiedTokenPayload {
  iss?: string;
  aud?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  email?: string;
  email_verified?: boolean;
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedTokenPayload> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Token de autenticação malformado.');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Algoritmo ou identificador de chave inválido.');
  }

  let pubKey = await getFirebasePublicKey(header.kid);
  if (!pubKey) {
    pubKey = await getFirebasePublicKey(header.kid, true);
  }
  if (!pubKey) {
    throw new Error('Chave de assinatura do token não encontrada.');
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf-8');
  const signature = decodeBase64UrlBuffer(signatureB64);
  const validSig = crypto.verify('RSA-SHA256', signingInput, pubKey, signature);
  if (!validSig) {
    throw new Error('Assinatura do token inválida.');
  }

  const payload = decodeBase64UrlJson<VerifiedTokenPayload>(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('FIREBASE_PROJECT_ID não configurado no servidor.');
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Emissor do token inválido.');
  }
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Audiência do token inválida.');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error('Identificador de usuário inválido.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Sessão expirada. Faça login novamente.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new Error('Token ainda não válido.');
  }
  return payload;
}

async function requireFaetecAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Autenticação obrigatória. Faça login com sua conta FAETEC.' });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Token de autenticação ausente.' });
    return;
  }
  try {
    const claims = await verifyFirebaseIdToken(idToken);
    if (claims.email_verified !== true || !claims.email || !FAETEC_EMAIL_REGEX.test(claims.email)) {
      res.status(403).json({
        error: 'Acesso restrito a contas verificadas do domínio *.faetec.rj.gov.br.',
      });
      return;
    }
    next();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Token inválido.';
    res.status(401).json({ error: sanitizeErrorMessage(msg) });
  }
}

function sanitizeErrorMessage(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_KEY]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_KEY]')
    .slice(0, 280);
}

const ai = new GoogleGenAI({
  apiKey: GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const AuthorizedModelInputSchema = z.object({
  id: z.string().min(1).max(128),
  manufacturer: z.string().min(1).max(100),
  model: z.string().min(1).max(160),
  normalizedKey: z.string().max(180).optional(),
  category: z.enum(['notebook', 'desktop', 'tablet']),
  specsSummary: z.string().max(1000).optional(),
  datasheetUrl: z.string().max(500).optional(),
});

const AnalyzeRequestSchema = z.object({
  fileBase64: z.string().min(10).max(16_000_000),
  mimeType: z.literal('application/pdf', {
    message: 'Formato inválido. Envie apenas a Nota Fiscal em formato PDF.',
  }),
  expectedUserName: z.string().max(200).optional(),
  expectedUserCpf: z.string().max(20).optional(),
  eligibleStartDate: z.string().max(20).optional(),
  submissionEndDate: z.string().max(20).optional(),
  quotaAmount: z.number().min(1).max(100000).optional(),
  tabletMinRamGb: z.number().min(4).max(64).optional(),
  authorizedModels: z.array(AuthorizedModelInputSchema).max(300).optional(),
  hasExistingDesktop: z.boolean().optional(),
  existingEligibleAmount: z.number().min(0).max(500000).optional(),
});

const DatasheetResearchRequestSchema = z.object({
  manufacturer: z.string().min(1).max(100),
  model: z.string().min(1).max(160),
  category: z.enum(['notebook', 'desktop', 'tablet']),
  tabletMinRamGb: z.number().min(4).max(64).optional(),
});

type AuthorizedModelInput = z.infer<typeof AuthorizedModelInputSchema>;

interface DatasheetResearchResult {
  manufacturer: string;
  model: string;
  category: 'notebook' | 'desktop' | 'tablet';
  compliant: boolean;
  specsSummary: string;
  datasheetUrl: string;
  issues: string[];
  sourceFound: boolean;
}

const ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    invoiceNumber: { type: 'string', description: 'Número da Nota Fiscal / NF-e (ex.: 000123456). Vazio se ilegível.' },
    invoiceAccessKey: { type: 'string', description: 'Chave de acesso da NF-e (44 dígitos numéricos sem espaços). Vazio se não encontrada.' },
    issuerName: { type: 'string', description: 'Razão social ou nome fantasia do emitente/loja.' },
    issuerCnpj: { type: 'string', description: 'CNPJ do emitente formatado.' },
    issueDate: { type: 'string', description: 'Data de emissão no formato YYYY-MM-DD.' },
    buyerNameOnInvoice: { type: 'string', description: 'Nome do destinatário/comprador constante na NF-e.' },
    buyerCpfOnInvoice: { type: 'string', description: 'CPF do destinatário/comprador constante na NF-e.' },
    totalAmount: { type: 'number', description: 'Valor total da nota fiscal em BRL.' },
    items: {
      type: 'array',
      description: 'Lista de produtos/serviços identificados na nota fiscal.',
      items: {
        type: 'object',
        properties: {
          description: { type: 'string' },
          category: {
            type: 'string',
            enum: ['notebook', 'desktop', 'tablet', 'periferico_desktop', 'nao_permitido'],
          },
          componentRole: {
            type: 'string',
            enum: [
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
            ],
            description:
              'Apenas quando category="desktop": "complete" para PC pronto/All-in-One/Mini PC, ou o papel da peça em desktop montado (cpu, motherboard, ram, storage, psu, case, gpu, cooler, network_adapter).',
          },
          manufacturer: { type: 'string', description: 'Fabricante/marca do equipamento (ex.: Dell, Lenovo, Samsung, Apple, Acer, HP, Asus, AMD, Intel, Kingston). Vazio se não identificável.' },
          model: { type: 'string', description: 'Modelo exato ou código comercial/part number do equipamento (ex.: Inspiron 15 3520, Galaxy Tab S9 FE SM-X510). Vazio se não identificável.' },
          brandModel: { type: 'string' },
          quantity: { type: 'number' },
          unitPrice: { type: 'number' },
          totalPrice: { type: 'number' },
          warrantyMonths: { type: 'number', description: 'Meses de garantia informados na nota (0 se não informado).' },
          detectedSpecs: { type: 'string', description: 'Resumo técnico encontrado na NF-e (CPU, RAM física, SSD, tela, resolução, portas, bateria, câmeras, teclado ABNT, SO, etc.).' },
          eligible: { type: 'boolean' },
          issues: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: [
          'description',
          'category',
          'manufacturer',
          'model',
          'brandModel',
          'quantity',
          'unitPrice',
          'totalPrice',
          'warrantyMonths',
          'detectedSpecs',
          'eligible',
          'issues',
        ],
      },
    },
    compliant: { type: 'boolean', description: 'Verdadeiro apenas se a nota fiscal e todos os itens elegíveis atenderem integralmente ao Decreto nº 50.585/2026.' },
    recommendedStatus: {
      type: 'string',
      enum: ['regular', 'irregular', 'em_analise'],
    },
    summary: { type: 'string', description: 'Parecer técnico conciso em português do Brasil.' },
    issues: {
      type: 'array',
      description: 'Lista objetiva de irregularidades encontradas (vazio se totalmente regular).',
      items: { type: 'string' },
    },
    checkedRules: {
      type: 'array',
      description: 'Checklist das regras verificadas do Decreto nº 50.585/2026.',
      items: {
        type: 'object',
        properties: {
          rule: { type: 'string' },
          status: { type: 'string', enum: ['ok', 'alerta', 'falha'] },
          detail: { type: 'string' },
        },
        required: ['rule', 'status', 'detail'],
      },
    },
    confidence: { type: 'number', description: 'Grau de legibilidade/confiança na leitura do documento (0 a 100).' },
  },
  required: [
    'invoiceNumber',
    'invoiceAccessKey',
    'issuerName',
    'issuerCnpj',
    'issueDate',
    'buyerNameOnInvoice',
    'buyerCpfOnInvoice',
    'totalAmount',
    'items',
    'compliant',
    'recommendedStatus',
    'summary',
    'issues',
    'checkedRules',
    'confidence',
  ],
};

function buildSystemInstruction(params: {
  eligibleStartDate: string;
  submissionEndDate: string;
  quotaAmount: number;
  tabletMinRamGb: number;
  expectedUserName: string;
  expectedUserCpf: string;
  hasExistingDesktop?: boolean;
  existingEligibleAmount?: number;
}) {
  const existingNote = params.hasExistingDesktop
    ? `\n   - CONTEXTO DO SERVIDOR: Este servidor JÁ possui NF-e válida de computador DESKTOP registrada anteriormente (valor elegível já acumulado: R$ ${(params.existingEligibleAmount || 0).toFixed(2)}). Portanto, periféricos elegíveis de desktop (monitor, teclado ABNT/ABNT2, mouse, webcam, áudio, adaptadores) nesta NF-e SÃO ELEGÍVEIS para compor/somar o valor da cota!`
    : params.existingEligibleAmount && params.existingEligibleAmount > 0
      ? `\n   - CONTEXTO DO SERVIDOR: Este servidor já possui R$ ${params.existingEligibleAmount.toFixed(2)} em NF-e(s) anterior(es), porém ainda SEM computador Desktop confirmado.`
      : '';

  return `Você é um auditor técnico-administrativo oficial da FAETEC (Fundação de Apoio à Escola Técnica do Estado do Rio de Janeiro), especializado na conferência de Notas Fiscais (NF-e / DANFE) da Cota de Compensação de Despesas Tecnológicas regida pelo Decreto Estadual nº 50.585, de 18 de dezembro de 2026 (Anexo Único).

Analise o documento enviado com extremo rigor técnico e jurídico, respondendo exclusivamente em Português do Brasil no esquema JSON solicitado.

REGRAS OFICIAIS DO DECRETO Nº 50.585/2026:
1. VALOR DA COTA (Art. 1º e Art. 2º § 5º): R$ ${params.quotaAmount.toFixed(2)}.
   - O servidor PODE enviar **mais de uma Nota Fiscal** (NF-e) e os valores elegíveis serão **somados** até o limite da cota de R$ ${params.quotaAmount.toFixed(2)}.${existingNote}
   - **INCLUA SEMPRE OS IMPOSTOS NO VALOR TOTAL E NOS ITENS**: NÃO exclua ICMS, ICMS-ST, IPI, PIS, COFINS, FCP, DIFAL, tributos destacados ou frete destacado na NF-e. O campo "totalAmount" deve refletir o **Valor Total da Nota Fiscal (vNF, com todos os impostos inclusos)**. Da mesma forma, inclua os impostos incidentes nos campos "unitPrice" e "totalPrice" dos itens elegíveis.
   - Se o valor total elegível (com impostos inclusos) for **maior ou igual a R$ ${params.quotaAmount.toFixed(2)}** e as especificações e demais regras estiverem corretas, a cota é integralmente quitada (excedente por conta do servidor): **classifique obrigatoriamente como recommendedStatus: "regular" e compliant: true**. NUNCA gere erro, pendência, alerta ou falha pelo fato de o valor ultrapassar R$ ${params.quotaAmount.toFixed(2)} ou por haver impostos destacados.
   - Se o valor elegível (com impostos inclusos) for < R$ ${params.quotaAmount.toFixed(2)}, NÃO marque como irregular apenas por ser menor que a cota (pois o servidor pode complementar com outra NF-e elegível ou restituir a diferença ao erário).
2. DATA DE EMISSÃO (Art. 6º § 2º): Despesas elegíveis a partir de ${params.eligibleStartDate} até ${params.submissionEndDate}. Datas anteriores a ${params.eligibleStartDate} ou posteriores ao prazo são IRREGULARES.
3. TITULARIDADE (Art. 6º § 3º): A NF-e deve estar emitida em nome e CPF do servidor beneficiário.
   ${params.expectedUserName ? `- Nome esperado do servidor: "${params.expectedUserName}".` : ''}
   ${params.expectedUserCpf ? `- CPF esperado do servidor: "${params.expectedUserCpf}". Compare apenas dígitos.` : ''}
   - Se o CPF/nome na NF-e for claramente de terceiro diferente, marque como irregularidade grave.
4. CATEGORIAS PERMITIDAS (Art. 2º e § 2º):
   - "notebook": Notebooks (equipamento principal completo)
   - "desktop": Computadores Desktop / Torre / SFF / Mini PC / All-in-One (componentRole: "complete") **OU peças de um desktop montado na mesma NF-e** (componentRole: "cpu", "motherboard", "ram", "storage", "psu", "case", "gpu", "cooler", "network_adapter").
     * **REGRA DO DESKTOP MONTADO (PEÇAS NA MESMA NF-e)**: Quando a nota fiscal trouxer diversos itens de hardware para montar um desktop (CPU/processador, placa-mãe, memória RAM, SSD/HD, placa de vídeo, fonte, gabinete, cooler, placa de rede), classifique cada peça elegível com category: "desktop" e seu respectivo componentRole.
       - **ITENS ESSENCIAIS OBRIGATÓRIOS** para o funcionamento do desktop montado: **Processador (CPU)** + **Placa-mãe** + **Memória RAM** + **Armazenamento (SSD/NVMe/HD)**.
       - Se a NF-e contiver TODOS os 4 itens essenciais (ex.: CPU + placa-mãe + RAM + SSD/HD), o desktop montado é **funcional e aceito**: marque todas as peças elegíveis do computador (inclusive placa de vídeo/GPU, fonte, gabinete, cooler, placa Wi-Fi) como eligible: true (sem rejeitar nenhuma peça individual por "não ter teclado/SO/monitor/SSD" isoladamente!).
       - Se **FALTAR** qualquer item essencial que inviabilize o funcionamento (ex.: não ter CPU, não ter placa-mãe, não ter memória RAM ou não ter armazenamento HD/SSD), **NÃO aceite** o desktop montado: marque recommendedStatus: "irregular" e explique exatamente qual(is) componente(s) essencial(is) está(ão) faltando.
       - Caso fonte ("psu") ou gabinete ("case") não constem na NF-e, mas os 4 itens essenciais estejam presentes, gere apenas um alerta ("alerta") informativo, mantendo os itens aceitos.
   - "tablet": Tablets (equipamento principal completo)
   - "periferico_desktop": Periféricos elegíveis OPCIONAIS de Desktop que compõem o conjunto do Anexo Único: **monitor LED/LCD (>= 21,5" Full HD ou compatível), teclado (preferencialmente ABNT/ABNT2), mouse, webcam HD, headset/microfone/alto-falantes, adaptador Ethernet RJ-45 ou Wi-Fi USB/PCIe, cabos de vídeo HDMI/DisplayPort/USB-C necessários à ligação do desktop**.
     * **REGRA OBRIGATÓRIA DO DESKTOP**: Periféricos de desktop ("periferico_desktop") **NÃO são elegíveis sozinhos**! Eles só passam a ser elegíveis para soma quando o servidor apresentar um computador **Desktop completo ou desktop montado funcional** (na mesma NF-e ou em outra NF-e já enviada). Caso esta NF-e contenha periférico elegível mas não haja Desktop confirmado, classifique o item como category: "periferico_desktop", eligible: true (o sistema verificará a obrigatoriedade do Desktop e aguardará o envio da NF-e de Desktop).
   - "nao_permitido": celulares/smartphones, impressoras, scanners, roteadores avulsos, licenças de software, antivírus, garantias estendidas separadas, serviços, mobiliário, cadeiras, fones Bluetooth de uso pessoal/entretenimento, eletrônicos sem relação com desktop/notebook/tablet. Classifique-os como "nao_permitido" e eligible: false.
5. ESPECIFICAÇÕES TÉCNICAS MÍNIMAS (ANEXO ÚNICO OFICIAL DO DECRETO):
   - NOTEBOOK: Processador Intel Core i3, AMD Ryzen 3 ou equivalente em comercialização/suporte ativo; RAM >= 8 GB; SSD >= 256 GB; Tela >= 14" Full HD (1920x1080); Wi-Fi 802.11ac+ e Bluetooth; mín. 2 USB (1 USB 3.0+), HDMI/DisplayPort/USB-C; microfone e alto-falantes; webcam HD 720p; teclado ABNT/ABNT2 e touchpad; carregador bivolt 110-240V; SO Windows/Linux/ChromeOS vigente; garantia mínima de 12 meses.
   - DESKTOP (completo ou montado): Processador Intel Core i3, AMD Ryzen 3 ou equivalente; RAM >= 8 GB (no desktop montado, **some** múltiplos pentes de memória!); SSD >= 256 GB (no desktop montado, aceite SSD/NVMe >= 256 GB; se houver apenas HD mecânico sem SSD, sinalize alerta/issue conforme o caso); formato Torre/compacto/SFF/mini/All-in-One; Ethernet RJ-45 (nativa ou adaptador) e Wi-Fi 802.11ac+; vídeo HDMI/DP/USB-C; mín. 4 USB (2 USB 3.0+); áudio; teclado ABNT/ABNT2 e mouse (podem constar na mesma NF-e ou em NF-e complementar de periféricos); Monitor LED mín. 21,5" Full HD (1920x1080) (pode constar na mesma NF-e ou em NF-e complementar de periféricos); SO vigente; garantia mínima de 12 meses.
   - PERIFÉRICO DE DESKTOP ("periferico_desktop"): Se for monitor, verificar tela mín. 21,5" Full HD (1920x1080) (se for claramente inferior, ex.: 18.5" HD, sinalize issue técnica). Para teclado, mouse, webcam, áudio e adaptadores, verifique compatibilidade com computador desktop e garantia.
   - TABLET (ATENÇÃO — REGRA OFICIAL DO DECRETO): Tela sensível ao toque mín. 10,5"; Processador mín. 8 núcleos (ou arquitetura equivalente em suporte ativo); Memória RAM FÍSICA mínima de ${params.tabletMinRamGb} GB (memória RAM virtual/expandida NÃO é computada!); Armazenamento interno mín. 128 GB; Wi-Fi 802.11ac+ e Bluetooth 5.0+; porta USB-C ou equiv.; microfone e alto-falantes; câmera traseira mín. 8 MP e frontal mín. 5 MP; bateria mín. 8h de uso ou 7.000 mAh; SO Android/iPadOS/Windows com suporte vigente; garantia mínima de 12 meses.
6. AVALIAÇÃO PRUDENTE:
   - Se o documento NÃO for uma Nota Fiscal (ou estiver ilegível/cortado), marque recommendedStatus: "irregular" e explique claramente.
   - Se a especificação na descrição abreviada da NF-e comprovar claramente que NÃO atende ao mínimo (ex.: "4GB RAM" no total, "128GB em notebook", "tela 13.3", "smartphone"), marque como "irregular" citando o item do Anexo Único descumprido.
   - Para peças individuais de um desktop montado (componentRole != "complete"), NUNCA rejeite uma peça isolada apenas porque ela não possui os outros componentes do computador — valide se o CONJUNTO da nota fiscal possui os 4 itens essenciais (CPU, placa-mãe, memória RAM e armazenamento).
   - Se a NF-e não detalhar sub-especificações secundárias (como Bluetooth ou webcam), não invente erro fatal — registre um alerta de conferência ("alerta") e use "em_analise" se houver dúvida técnica relevante ou "regular" se o modelo conhecido e os dados principais (categoria, data, CPF, valor, CPU/RAM/SSD/tela) estiverem conformes.
   - Sempre extraia separadamente o campo "manufacturer" (fabricante/marca) e o campo "model" (modelo comercial ou código exato do fabricante) de cada item elegível para conferência de datasheet e lista de modelos autorizados.
   - Jamais invente números de CPF, CNPJ ou chave de acesso que não estejam visíveis no documento.
   - NUNCA exclua impostos (ICMS, IPI, ST, PIS, COFINS, etc.) do valor total da NF-e e NUNCA marque como irregular ou em_analise apenas porque o valor total ultrapassa R$ ${params.quotaAmount.toFixed(2)}.`;
}

function extractJsonObject(rawText: string): unknown {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('A resposta do modelo não retornou um JSON válido.');
  }
}

function normalizeModelKeyServer(manufacturer: string, model: string): string {
  return `${manufacturer} ${model}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 160);
}

function inferManufacturerAndModel(manufacturerRaw: string, modelRaw: string, brandModel: string, description: string) {
  let manufacturer = manufacturerRaw.trim();
  let model = modelRaw.trim();
  const fallback = (brandModel || description || '').trim();

  if (!manufacturer && fallback) {
    const knownBrands = [
      'Samsung',
      'Apple',
      'Dell',
      'Lenovo',
      'Acer',
      'Asus',
      'HP',
      'LG',
      'Positivo',
      'Vaio',
      'Multilaser',
      'Multi',
      'Xiaomi',
      'Motorola',
      'Huawei',
      'Microsoft',
      'Avell',
      'MSI',
      'Gigabyte',
      'Intel',
    ];
    const lowerFallback = fallback.toLowerCase();
    const hit = knownBrands.find((b) => new RegExp(`\\b${b.toLowerCase()}\\b`).test(lowerFallback));
    if (hit) {
      manufacturer = hit;
      if (!model) {
        model = fallback.replace(new RegExp(`\\b${hit}\\b`, 'i'), '').trim().replace(/^[-–—:/\s]+/, '');
      }
    } else {
      const parts = fallback.split(/\s+/);
      if (parts.length >= 2) {
        manufacturer = parts[0];
        if (!model) model = parts.slice(1).join(' ');
      }
    }
  }

  if (manufacturer && !model && fallback) {
    model = fallback.replace(new RegExp(`^${manufacturer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'), '').trim().replace(/^[-–—:/\s]+/, '');
  }

  return {
    manufacturer: manufacturer.slice(0, 100),
    model: model.slice(0, 160),
  };
}

function findAuthorizedCatalogMatch(
  item: {
    category: 'notebook' | 'desktop' | 'tablet' | 'periferico_desktop' | 'nao_permitido';
    manufacturer: string;
    model: string;
    brandModel: string;
    description: string;
  },
  authorizedModels: AuthorizedModelInput[]
): AuthorizedModelInput | null {
  if (item.category === 'nao_permitido' || item.category === 'periferico_desktop' || authorizedModels.length === 0) return null;

  const itemKey = normalizeModelKeyServer(item.manufacturer, item.model);
  const fullTextKey = normalizeModelKeyServer('', `${item.brandModel} ${item.description}`);

  for (const entry of authorizedModels) {
    if (entry.category !== item.category) continue;
    const entryKey = entry.normalizedKey || normalizeModelKeyServer(entry.manufacturer, entry.model);
    if (!entryKey) continue;

    if (itemKey && (itemKey === entryKey || itemKey.includes(entryKey) || entryKey.includes(itemKey))) {
      return entry;
    }

    const entryTokens = entryKey.split(' ').filter((t) => t.length >= 2);
    if (entryTokens.length >= 2 && entryTokens.every((tok) => fullTextKey.includes(tok))) {
      return entry;
    }
  }

  return null;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const NON_SPEC_EXCLUSION_REGEX =
  /\b(cpf|cnpj|nome|titular|destinat[aá]ri[oa]|terceir[oa]|data|emiss[aã]o|prazo|chave|acesso|n[uú]mero|duplic|nota\s+fiscal|danfe|ileg[ií]vel|cortad[oa]|documento|inv[aá]lid[oa]|cota|valor|restitu|excedente|saldo|n[aã]o\s+permitid[oa]|celular|smartphone|impressora|monitor\s+avulso|perif[eé]ric[oa]|acess[oó]ri[oa]|licen[cç]a|software|antiv[ií]rus|servi[cç]o|cabo)\b/i;

const SPEC_KEYWORDS_REGEX =
  /\b(especifica[cç][aãõoe]s?|anexo\s+[uú]nico|datasheet|ficha\s+t[eé]cnica|ram|mem[oó]ria|ssd|hd|armazenamento|processador|cpu|core|ryzen|n[uú]cleos?|octa|tela|display|full\s*hd|1920|polegadas?|resolu[cç][aã]o|wi-?fi|802\.11|bluetooth|usb|hdmi|displayport|webcam|c[aâ]mera|bateria|mah|teclado|abnt|bivolt|carregador|sistema\s+operacional|windows|linux|chromeos|android|ipados|garantia|configura[cç][aã]o|hardware|requisitos?\s+t[eé]cnic[oa]s?|sub-?especifica|secund[aá]ri[oa]s?|ethernet|rj-?45|mouse|[aá]udio|microfone|alto-?falante|touch)\b/i;

function isTechnicalSpecIssue(text: string): boolean {
  if (!text) return false;
  if (NON_SPEC_EXCLUSION_REGEX.test(text)) return false;
  return SPEC_KEYWORDS_REGEX.test(text);
}

function isTechnicalSpecRule(rule: string, detail: string): boolean {
  const combined = `${rule} ${detail}`;
  if (/\b(cpf|cnpj|titular|destinat|data|emiss|prazo|chave|duplic|valor|cota|restitu|excedente|categoria|permitid|legib|autentic|documento)\b/i.test(rule)) {
    return false;
  }
  if (NON_SPEC_EXCLUSION_REGEX.test(detail) && !SPEC_KEYWORDS_REGEX.test(rule)) {
    return false;
  }
  return SPEC_KEYWORDS_REGEX.test(combined);
}

const TAX_OR_EXCESS_BLOCK_REGEX =
  /\b(cpf|cnpj|titular|destinat[aá]ri[oa]|terceir[oa]|data|emiss[aã]o|prazo|chave|acesso|duplic|ileg[ií]vel|cortad[oa]|documento\s+inv[aá]lid|n[aã]o\s+permitid[oa]|celular|smartphone|impressora|monitor\s+avulso|perif[eé]ric[oa]|acess[oó]ri[oa]|licen[cç]a|software|antiv[ií]rus|servi[cç]o|inferior|abaixo\s+d[aeo]|menor\s+que|restitu[ií]r|restitui[cç][aã]o|devolu[cç][aã]o|diferen[cç]a\s+a\s+devolver)\b/i;

const TAX_OR_EXCESS_REGEX =
  /\b(imposto|tributo|icms|icms-?st|ipi|pis|cofins|fcp|difal|al[ií]quota|valor\s+l[ií]quido|sem\s+impostos?|excedente|ultrapassa|excede|acima\s+d[aeo]\s+(?:cota|teto|limite|r\$\s*5)|superior\s+[aà]\s+(?:cota|teto|limite|r\$\s*5)|maior\s+que\s+(?:a\s+cota|o\s+teto|r\$\s*5)|teto\s+d[aeo]\s+(?:cota|programa|decreto)|valor\s+acima)\b/i;

function isTaxOrExceedingQuotaIssue(text: string): boolean {
  if (!text) return false;
  if (TAX_OR_EXCESS_BLOCK_REGEX.test(text)) return false;
  return TAX_OR_EXCESS_REGEX.test(text);
}

function isTaxOrExceedingQuotaRule(rule: string, detail: string): boolean {
  const combined = `${rule} ${detail}`;
  if (TAX_OR_EXCESS_BLOCK_REGEX.test(combined)) return false;
  return TAX_OR_EXCESS_REGEX.test(combined);
}

function computeEligibleWithTaxesServer(
  items: Array<{ eligible: boolean; category: string; totalPrice: number }>,
  invoiceTotalAmount: number
): number {
  const totalInv = Math.max(0, Number(invoiceTotalAmount) || 0);
  const eligibleItems = items.filter((i) => i.eligible && i.category !== 'nao_permitido');
  const eligibleSum = eligibleItems.reduce((sum, i) => sum + (Number(i.totalPrice) || 0), 0);
  const allItemsSum = items.reduce((sum, i) => sum + (Number(i.totalPrice) || 0), 0);
  const hasDisallowed = items.some((i) => !i.eligible || i.category === 'nao_permitido');

  if (eligibleItems.length === 0) return 0;
  if (!hasDisallowed && totalInv > eligibleSum) {
    return totalInv;
  }
  if (totalInv > allItemsSum && allItemsSum > 0) {
    const taxDelta = totalInv - allItemsSum;
    return Number((eligibleSum + taxDelta * (eligibleSum / allItemsSum)).toFixed(2));
  }
  return eligibleSum;
}

const VALID_COMPONENT_ROLES_SERVER = [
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
] as const;

type ServerComponentRole = (typeof VALID_COMPONENT_ROLES_SERVER)[number];

function inferDesktopComponentRoleServer(item: {
  category: string;
  componentRole?: string;
  description: string;
  brandModel: string;
}): ServerComponentRole | null {
  if (item.category !== 'desktop') return null;
  const rawRole = String(item.componentRole || '').toLowerCase();
  if (VALID_COMPONENT_ROLES_SERVER.includes(rawRole as ServerComponentRole)) {
    return rawRole as ServerComponentRole;
  }

  const text = `${item.description || ''} ${item.brandModel || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (
    /\b(computador\s+desktop|desktop\s+completo|pc\s+completo|pc\s+montado|all[\s-]*in[\s-]*one|mini[\s-]*pc|\bsff\b|optiplex|thinkcentre|prodesk|vostro\s+desktop|ideacentre)\b/.test(
      text
    )
  ) {
    return 'complete';
  }

  const mentionsCpu = /\b(core\s*i[3579]|ryzen\s*[3579]|processador|intel\s+i[3579]|athlon|xeon)\b/.test(text);
  const mentionsRam = /\b(\d+\s*gb\s*(?:de\s*)?(?:ram|ddr[345])|ddr[345]|memoria\s+ram)\b/.test(text);
  const mentionsStorage = /\b(\d+\s*(?:gb|tb)\s*(?:ssd|nvme|hdd)|ssd\s*\d+|nvme\s*\d+|hd\s*\d+\s*tb)\b/.test(text);
  if (mentionsCpu && mentionsRam && mentionsStorage) return 'complete';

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

function normalizeAnalysisResult(raw: unknown) {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const validCategories = ['notebook', 'desktop', 'tablet', 'periferico_desktop', 'nao_permitido'] as const;
  const validRecommended = ['regular', 'irregular', 'em_analise'] as const;
  const validRuleStatus = ['ok', 'alerta', 'falha'] as const;

  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items = rawItems.slice(0, 30).map((it) => {
    const obj = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
    const cat = String(obj.category || 'nao_permitido').toLowerCase();
    const description = String(obj.description || '');
    const brandModel = String(obj.brandModel || description || '');
    const inferred = inferManufacturerAndModel(
      String(obj.manufacturer || ''),
      String(obj.model || ''),
      brandModel,
      description
    );
    const resolvedCategory = validCategories.includes(cat as (typeof validCategories)[number])
      ? (cat as (typeof validCategories)[number])
      : 'nao_permitido';
    const resolvedRole =
      resolvedCategory === 'desktop'
        ? inferDesktopComponentRoleServer({
            category: resolvedCategory,
            componentRole: String(obj.componentRole || ''),
            description,
            brandModel,
          }) ?? 'complete'
        : undefined;
    return {
      description,
      category: resolvedCategory,
      componentRole: resolvedRole,
      manufacturer: inferred.manufacturer,
      model: inferred.model,
      brandModel: brandModel || `${inferred.manufacturer} ${inferred.model}`.trim(),
      quantity: Math.max(1, Number(obj.quantity) || 1),
      unitPrice: Math.max(0, Number(obj.unitPrice) || 0),
      totalPrice: Math.max(0, Number(obj.totalPrice) || Number(obj.unitPrice) || 0),
      warrantyMonths: Math.max(0, Number(obj.warrantyMonths) || 0),
      detectedSpecs: String(obj.detectedSpecs || ''),
      eligible: Boolean(obj.eligible),
      issues: Array.isArray(obj.issues) ? obj.issues.map(String) : [],
      approvedByCatalog: false,
      catalogMatchId: '',
      datasheetChecked: false,
      datasheetCompliant: false,
      datasheetUrl: '',
      datasheetSpecs: '',
      newlyApprovedForCatalog: false,
      peripheralPendingDesktop: false,
    };
  });

  const rawIssues = Array.isArray(data.issues) ? data.issues.map(String) : [];
  const rawRules = Array.isArray(data.checkedRules) ? data.checkedRules : [];
  const checkedRules = rawRules.slice(0, 30).map((r) => {
    const obj = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    const st = String(obj.status || 'alerta').toLowerCase();
    return {
      rule: String(obj.rule || 'Regra do Decreto'),
      status: validRuleStatus.includes(st as (typeof validRuleStatus)[number])
        ? (st as (typeof validRuleStatus)[number])
        : 'alerta',
      detail: String(obj.detail || ''),
    };
  });

  const rec = String(data.recommendedStatus || '').toLowerCase();
  const recommendedStatus = validRecommended.includes(rec as (typeof validRecommended)[number])
    ? (rec as (typeof validRecommended)[number])
    : rawIssues.length > 0
      ? 'irregular'
      : 'em_analise';

  return {
    invoiceNumber: String(data.invoiceNumber || ''),
    invoiceAccessKey: String(data.invoiceAccessKey || '').replace(/\D/g, ''),
    issuerName: String(data.issuerName || ''),
    issuerCnpj: String(data.issuerCnpj || ''),
    issueDate: String(data.issueDate || ''),
    buyerNameOnInvoice: String(data.buyerNameOnInvoice || ''),
    buyerCpfOnInvoice: String(data.buyerCpfOnInvoice || ''),
    totalAmount: Math.max(0, Number(data.totalAmount) || 0),
    items,
    compliant: Boolean(data.compliant && rawIssues.length === 0),
    recommendedStatus,
    summary: String(data.summary || 'Análise concluída pelo modelo de IA.'),
    issues: rawIssues,
    checkedRules,
    confidence: Math.min(100, Math.max(0, Number(data.confidence) || 0)),
    datasheetSearchUsed: false,
    newlyAuthorizedModels: [] as Array<{
      manufacturer: string;
      model: string;
      category: 'notebook' | 'desktop' | 'tablet';
      specsSummary: string;
      datasheetUrl: string;
    }>,
  };
}

async function analyzeWithOpenRouter(params: {
  dataUrl: string;
  mimeType: string;
  systemInstruction: string;
}) {
  const jsonTemplateInstruction = `${params.systemInstruction}

FORMATO DE RESPOSTA OBRIGATÓRIO:
Responda APENAS com um objeto JSON válido (sem texto extra antes ou depois), seguindo exatamente esta estrutura:
{
  "invoiceNumber": "string",
  "invoiceAccessKey": "string (44 dígitos sem espaços ou vazio)",
  "issuerName": "string",
  "issuerCnpj": "string",
  "issueDate": "YYYY-MM-DD",
  "buyerNameOnInvoice": "string",
  "buyerCpfOnInvoice": "string",
  "totalAmount": number,
  "items": [
    {
      "description": "string",
      "category": "notebook" | "desktop" | "tablet" | "periferico_desktop" | "nao_permitido",
      "componentRole": "complete" | "cpu" | "motherboard" | "ram" | "storage" | "psu" | "case" | "gpu" | "cooler" | "network_adapter",
      "manufacturer": "string",
      "model": "string",
      "brandModel": "string",
      "quantity": number,
      "unitPrice": number,
      "totalPrice": number,
      "warrantyMonths": number,
      "detectedSpecs": "string",
      "eligible": boolean,
      "issues": ["string"]
    }
  ],
  "compliant": boolean,
  "recommendedStatus": "regular" | "irregular" | "em_analise",
  "summary": "string",
  "issues": ["string"],
  "checkedRules": [
    { "rule": "string", "status": "ok" | "alerta" | "falha", "detail": "string" }
  ],
  "confidence": number
}`;

  const userContent =
    params.mimeType === 'application/pdf'
      ? [
          {
            type: 'text',
            text: 'Analise esta Nota Fiscal (NF-e / DANFE) em conformidade integral com o Decreto Estadual nº 50.585/2026 e seu Anexo Único. Extraia os dados fiscais, classifique cada item e retorne exclusivamente o JSON solicitado.',
          },
          {
            type: 'file',
            file: {
              filename: 'nota-fiscal.pdf',
              file_data: params.dataUrl,
            },
          },
        ]
      : [
          {
            type: 'text',
            text: 'Analise esta Nota Fiscal (NF-e / DANFE) em conformidade integral com o Decreto Estadual nº 50.585/2026 e seu Anexo Único. Extraia os dados fiscais, classifique cada item e retorne exclusivamente o JSON solicitado.',
          },
          {
            type: 'image_url',
            image_url: {
              url: params.dataUrl,
            },
          },
        ];

  const payload: Record<string, unknown> = {
    model: OPENROUTER_MODEL,
    messages: [
      { role: 'system', content: jsonTemplateInstruction },
      { role: 'user', content: userContent },
    ],
    temperature: 0.1,
  };

  if (params.mimeType === 'application/pdf') {
    payload.plugins = [{ id: 'file-parser', pdf: { engine: 'pdf-text' } }];
  }

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
      'X-Title': 'Cota Tecnológica FAETEC',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errBody = await response.text().catch(() => '');
    throw new Error(`OpenRouter (${response.status}): ${errBody.slice(0, 400)}`);
  }

  const json = (await response.json()) as {
    choices?: Array<{
      message?: { content?: string | Array<{ type?: string; text?: string }> };
    }>;
  };

  const content = json.choices?.[0]?.message?.content;
  const outputText =
    typeof content === 'string'
      ? content.trim()
      : Array.isArray(content)
        ? content
            .map((part) => (part?.type === 'text' && part.text ? part.text : ''))
            .join('')
            .trim()
        : '';

  if (!outputText) {
    throw new Error('O OpenRouter não retornou conteúdo para este documento.');
  }

  return normalizeAnalysisResult(extractJsonObject(outputText));
}

function buildDatasheetPrompt(params: {
  manufacturer: string;
  model: string;
  category: 'notebook' | 'desktop' | 'tablet';
  tabletMinRamGb: number;
}): string {
  const categorySpec =
    params.category === 'notebook'
      ? 'NOTEBOOK: CPU Intel Core i3, AMD Ryzen 3 ou equiv.; RAM >= 8 GB; SSD >= 256 GB; Tela >= 14" Full HD (1920x1080); Wi-Fi 802.11ac+ e Bluetooth; mín. 2 USB (1 USB 3.0+); vídeo HDMI/DP/USB-C; webcam HD 720p; áudio; teclado ABNT/ABNT2; bivolt; SO vigente; garantia 12m.'
      : params.category === 'desktop'
        ? 'DESKTOP: CPU Intel Core i3, AMD Ryzen 3 ou equiv.; RAM >= 8 GB; SSD >= 256 GB; Ethernet RJ-45 + Wi-Fi ac+; vídeo HDMI/DP/USB-C; mín. 4 USB (2 USB 3.0+); áudio; teclado ABNT/ABNT2 + mouse; monitor LED >= 21,5" Full HD; SO vigente; garantia 12m.'
        : `TABLET: Tela touch >= 10,5"; CPU >= 8 núcleos; RAM FÍSICA >= ${params.tabletMinRamGb} GB (RAM virtual/expandida NÃO conta!); Armazenamento >= 128 GB; Wi-Fi ac+ e Bluetooth 5.0+; USB-C; câmera traseira >= 8 MP e frontal >= 5 MP; bateria >= 8h ou 7.000 mAh; SO vigente; garantia 12m.`;

  return `Você é um auditor técnico da FAETEC/RJ. Pesquise o datasheet / ficha técnica oficial do equipamento:
- Categoria: ${params.category.toUpperCase()}
- Fabricante: ${params.manufacturer}
- Modelo: ${params.model}

Compare as especificações reais encontradas com o Anexo Único do Decreto Estadual nº 50.585/2026:
${categorySpec}

Responda APENAS com um objeto JSON válido (sem texto extra):
{
  "manufacturer": "string",
  "model": "string",
  "compliant": boolean,
  "sourceFound": boolean,
  "datasheetUrl": "URL oficial do datasheet ou página técnica (vazio se não encontrada)",
  "specsSummary": "Resumo técnico objetivo em português (CPU, RAM física, armazenamento, tela, conectividade, bateria/câmeras, garantia)",
  "issues": ["Lista de requisitos do Anexo Único NÃO atendidos; vazio se conforme"]
}
Regras:
- Se as especificações oficiais confirmadas atenderem ao Anexo Único, retorne "compliant": true, "sourceFound": true e "issues": [] (vazio — não inclua observações nem pendências técnicas).
- Se não for possível confirmar com segurança as especificações do modelo exato (ex.: múltiplas variantes com RAM diferente sem part number), marque "compliant": false, "sourceFound": false e explique em "issues".
- Nunca invente URLs falsas.`;
}

function normalizeDatasheetResult(
  raw: unknown,
  fallback: {
    manufacturer: string;
    model: string;
    category: 'notebook' | 'desktop' | 'tablet';
  },
  citationUrl = ''
): DatasheetResearchResult {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawUrl = String(data.datasheetUrl || '').trim();
  const safeUrl = isSafeHttpUrl(rawUrl)
    ? rawUrl.slice(0, 500)
    : isSafeHttpUrl(citationUrl)
      ? citationUrl.slice(0, 500)
      : '';
  const issues = Array.isArray(data.issues)
    ? data.issues.map((s) => String(s).slice(0, 300)).filter(Boolean).slice(0, 10)
    : [];
  const sourceFound = Boolean(data.sourceFound || safeUrl);
  const compliant = Boolean(data.compliant) && issues.length === 0 && sourceFound;

  return {
    manufacturer: String(data.manufacturer || fallback.manufacturer).trim().slice(0, 100),
    model: String(data.model || fallback.model).trim().slice(0, 160),
    category: fallback.category,
    compliant,
    specsSummary: String(data.specsSummary || '').trim().slice(0, 950),
    datasheetUrl: safeUrl,
    issues,
    sourceFound,
  };
}

async function callOpenRouterDatasheet(
  prompt: string,
  useWebPlugin: boolean
): Promise<{ text: string; citationUrl: string }> {
  const payload: Record<string, unknown> = {
    model: OPENROUTER_MODEL,
    messages: [
      {
        role: 'system',
        content: 'Retorne exclusivamente JSON válido em Português do Brasil.',
      },
      { role: 'user', content: prompt },
    ],
    temperature: 0.1,
  };
  if (useWebPlugin) {
    payload.plugins = [{ id: 'web', max_results: 4 }];
  }

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
      'X-Title': 'Cota Tecnológica FAETEC',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`OpenRouter datasheet (${response.status}): ${errText.slice(0, 300)}`);
  }

  const json = (await response.json()) as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
        annotations?: Array<{ type?: string; url_citation?: { url?: string } }>;
      };
    }>;
  };

  const msg = json.choices?.[0]?.message;
  const content = msg?.content;
  const text =
    typeof content === 'string'
      ? content.trim()
      : Array.isArray(content)
        ? content
            .map((part) => (part?.type === 'text' && part.text ? part.text : ''))
            .join('')
            .trim()
        : '';

  const citationUrl =
    msg?.annotations?.find((a) => a.type === 'url_citation' && a.url_citation?.url)?.url_citation
      ?.url || '';

  return { text, citationUrl };
}

async function researchDatasheetOnline(params: {
  manufacturer: string;
  model: string;
  category: 'notebook' | 'desktop' | 'tablet';
  tabletMinRamGb: number;
}): Promise<DatasheetResearchResult> {
  const prompt = buildDatasheetPrompt(params);

  if (OPENROUTER_API_KEY) {
    let rawOut: { text: string; citationUrl: string } | null = null;
    try {
      rawOut = await callOpenRouterDatasheet(prompt, true);
    } catch (webErr) {
      console.warn(
        'OpenRouter web plugin unavailable for datasheet lookup, retrying without plugin:',
        webErr instanceof Error ? webErr.message : webErr
      );
      try {
        rawOut = await callOpenRouterDatasheet(prompt, false);
      } catch (plainErr) {
        console.error(
          'OpenRouter datasheet lookup failed:',
          plainErr instanceof Error ? plainErr.message : plainErr
        );
      }
    }

    if (rawOut?.text) {
      try {
        return normalizeDatasheetResult(
          extractJsonObject(rawOut.text),
          params,
          rawOut.citationUrl
        );
      } catch (parseErr) {
        console.warn('Datasheet JSON parse error:', parseErr);
      }
    }
  } else if (GEMINI_API_KEY) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        tools: [{ type: 'google_search' }],
        store: false,
      });
      const text = interaction.output_text?.trim();
      if (text) {
        return normalizeDatasheetResult(extractJsonObject(text), params);
      }
    } catch (err) {
      console.error(
        'Gemini datasheet lookup failed:',
        err instanceof Error ? err.message : err
      );
    }
  }

  return {
    manufacturer: params.manufacturer,
    model: params.model,
    category: params.category,
    compliant: false,
    specsSummary: '',
    datasheetUrl: '',
    issues: ['Não foi possível consultar automaticamente o datasheet deste modelo no momento.'],
    sourceFound: false,
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'faetec-cota-tecnologica' });
  });

  app.post('/api/analyze-invoice', requireFaetecAuth, async (req: Request, res: Response) => {
    const parsed = AnalyzeRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Arquivo ou parâmetros inválidos para análise.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    if (!OPENROUTER_API_KEY && !GEMINI_API_KEY) {
      res.status(503).json({
        error:
          'Nenhuma chave de IA está configurada neste ambiente (defina OPENROUTER_API_KEY no arquivo .env do servidor).',
      });
      return;
    }

    const {
      fileBase64,
      mimeType,
      expectedUserName = '',
      expectedUserCpf = '',
      eligibleStartDate = '2026-01-01',
      submissionEndDate = '2027-05-01',
      quotaAmount = 5000,
      tabletMinRamGb = 6,
      authorizedModels = [],
      hasExistingDesktop = false,
      existingEligibleAmount = 0,
    } = parsed.data;

    // Strip data URL prefix if present and rebuild normalized dataUrl
    const rawBase64 = fileBase64.includes(',')
      ? fileBase64.slice(fileBase64.indexOf(',') + 1)
      : fileBase64;
    const headerBytes = Buffer.from(rawBase64.slice(0, 16), 'base64').toString('ascii');
    if (!headerBytes.startsWith('%PDF-')) {
      return res.status(400).json({
        error: 'Formato inválido. O arquivo enviado não é um PDF válido.',
      });
    }
    const dataUrl = `data:${mimeType};base64,${rawBase64}`;

    const systemInstruction = buildSystemInstruction({
      eligibleStartDate,
      submissionEndDate,
      quotaAmount,
      tabletMinRamGb,
      expectedUserName,
      expectedUserCpf,
      hasExistingDesktop,
      existingEligibleAmount,
    });

    try {
      let result: ReturnType<typeof normalizeAnalysisResult>;
      let providerUsed: 'openrouter' | 'gemini' = 'openrouter';
      let modelUsed = OPENROUTER_MODEL;

      if (OPENROUTER_API_KEY) {
        result = await analyzeWithOpenRouter({
          dataUrl,
          mimeType,
          systemInstruction,
        });
      } else {
        providerUsed = 'gemini';
        modelUsed = 'gemini-helium';
        const mediaBlock = {
          type: 'document' as const,
          mime_type: 'application/pdf' as const,
          data: rawBase64,
        };

        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: systemInstruction,
          input: [
            mediaBlock,
            {
              type: 'text',
              text: 'Analise esta Nota Fiscal (NF-e / DANFE) em conformidade integral com o Decreto Estadual nº 50.585/2026 e seu Anexo Único. Extraia os dados fiscais, classifique cada item e aponte objetivamente quaisquer irregularidades ou alertas.',
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: ANALYSIS_SCHEMA,
          },
          generation_config: {
            thinking_level: 'medium',
          },
          store: false,
        });

        const outputText = interaction.output_text?.trim();
        if (!outputText) {
          res.status(502).json({
            error: 'A IA não retornou uma análise estruturada para este documento.',
          });
          return;
        }

        result = normalizeAnalysisResult(extractJsonObject(outputText));
      }

      // Catalog matching & Datasheet verification per eligible category item
      const resolvedItemIssues = new Set<string>();
      const addedDatasheetIssues: string[] = [];
      let datasheetSearchUsed = false;

      for (const item of result.items) {
        if (item.category === 'nao_permitido' || item.category === 'periferico_desktop') continue;
        // Skip whole-PC catalog/datasheet checks for individual custom-built desktop components
        if (item.category === 'desktop' && item.componentRole && item.componentRole !== 'complete') {
          continue;
        }

        const catalogHit = findAuthorizedCatalogMatch(item, authorizedModels);
        if (catalogHit) {
          item.issues.forEach((iss) => resolvedItemIssues.add(iss.toLowerCase()));
          item.eligible = true;
          item.approvedByCatalog = true;
          item.catalogMatchId = catalogHit.id;
          item.datasheetSpecs = catalogHit.specsSummary || item.detectedSpecs;
          item.datasheetUrl = catalogHit.datasheetUrl || '';
          item.issues = [];
          result.checkedRules.push({
            rule: 'Lista de Modelos Autorizados',
            status: 'ok',
            detail: `${catalogHit.manufacturer} ${catalogHit.model} consta na lista oficial de equipamentos autorizados e foi aprovado automaticamente.`,
          });
          continue;
        }

        if (item.manufacturer && item.model) {
          datasheetSearchUsed = true;
          const ds = await researchDatasheetOnline({
            manufacturer: item.manufacturer,
            model: item.model,
            category: item.category,
            tabletMinRamGb,
          });
          item.datasheetChecked = true;
          item.datasheetCompliant = ds.compliant;
          item.datasheetUrl = ds.datasheetUrl;
          item.datasheetSpecs = ds.specsSummary;

          if (ds.compliant) {
            item.issues.forEach((iss) => resolvedItemIssues.add(iss.toLowerCase()));
            item.eligible = true;
            item.issues = [];
            item.newlyApprovedForCatalog = true;
            result.newlyAuthorizedModels.push({
              manufacturer: ds.manufacturer || item.manufacturer,
              model: ds.model || item.model,
              category: item.category,
              specsSummary: ds.specsSummary || item.detectedSpecs,
              datasheetUrl: ds.datasheetUrl || '',
            });
            result.checkedRules.push({
              rule: 'Consulta de Datasheet',
              status: 'ok',
              detail: `${item.manufacturer} ${item.model} atendeu ao Anexo Único no datasheet oficial e foi indicado para inclusão na lista de autorizados.`,
            });
          } else if (ds.sourceFound) {
            item.eligible = false;
            const mergedIssues = Array.from(new Set([...item.issues, ...ds.issues]));
            item.issues = mergedIssues;
            ds.issues.forEach((iss) =>
              addedDatasheetIssues.push(`${item.manufacturer} ${item.model}: ${iss}`)
            );
            result.checkedRules.push({
              rule: 'Consulta de Datasheet',
              status: 'falha',
              detail: `${item.manufacturer} ${item.model} não atendeu integralmente ao Anexo Único na ficha técnica oficial.`,
            });
          } else {
            result.checkedRules.push({
              rule: 'Consulta de Datasheet',
              status: 'alerta',
              detail: `Não foi possível confirmar automaticamente o datasheet de ${item.manufacturer} ${item.model}. Recomenda-se conferência pela comissão.`,
            });
          }
        }
      }

      result.datasheetSearchUsed = datasheetSearchUsed;

      // Evaluate custom-built desktop (peças de desktop na mesma NF-e)
      const hasCompleteDesktopOnInvoice = result.items.some(
        (it) =>
          it.category === 'desktop' &&
          (!it.componentRole || it.componentRole === 'complete') &&
          it.eligible
      );
      const desktopPartItems = result.items.filter(
        (it) => it.category === 'desktop' && it.componentRole && it.componentRole !== 'complete'
      );
      const isCustomBuild = !hasCompleteDesktopOnInvoice && desktopPartItems.length > 0;
      const customPartsPresent = {
        cpu: desktopPartItems.some((it) => it.componentRole === 'cpu'),
        motherboard: desktopPartItems.some((it) => it.componentRole === 'motherboard'),
        ram: desktopPartItems.some((it) => it.componentRole === 'ram'),
        storage: desktopPartItems.some((it) => it.componentRole === 'storage'),
        psu: desktopPartItems.some((it) => it.componentRole === 'psu'),
        case: desktopPartItems.some((it) => it.componentRole === 'case'),
      };
      const missingEssentialLabels: string[] = [];
      if (isCustomBuild) {
        if (!customPartsPresent.cpu) missingEssentialLabels.push('Processador (CPU)');
        if (!customPartsPresent.motherboard) missingEssentialLabels.push('Placa-mãe');
        if (!customPartsPresent.ram) missingEssentialLabels.push('Memória RAM');
        if (!customPartsPresent.storage) missingEssentialLabels.push('Armazenamento (SSD/HD)');
      }
      const isCustomBuildFunctional = isCustomBuild && missingEssentialLabels.length === 0;
      const addedDesktopBuildIssues: string[] = [];
      let customBuildResolvedItemIssues = false;

      if (isCustomBuildFunctional) {
        customBuildResolvedItemIssues = true;
        for (const part of desktopPartItems) {
          const onlyWholePcComplaint =
            part.issues.length === 0 ||
            part.issues.every((iss) =>
              /pe[cç]a|componente|avuls|isolad|sozinho|incomplet|teclado|mouse|monitor|sistema\s+operacional|\bso\b|wi-?fi|bluetooth|usb|hdmi|garantia|ssd|ram/i.test(
                iss
              ) &&
              !/incompat[ií]vel|queimad|usad[oa]|inferior|abaixo|4\s*gb/i.test(iss)
            );
          if (part.eligible || onlyWholePcComplaint) {
            part.eligible = true;
            part.issues.forEach((iss) => resolvedItemIssues.add(iss.toLowerCase()));
            part.issues = [];
          }
        }
        result.checkedRules.push({
          rule: 'Desktop Montado (Itens Essenciais)',
          status: 'ok',
          detail:
            'A NF-e contém os componentes essenciais para funcionamento do desktop: Processador (CPU), Placa-mãe, Memória RAM e Armazenamento (SSD/HD). Peças elegíveis aceitas.',
        });
        if (!customPartsPresent.psu || !customPartsPresent.case) {
          const missingOpt = [
            !customPartsPresent.psu ? 'fonte de alimentação' : '',
            !customPartsPresent.case ? 'gabinete' : '',
          ]
            .filter(Boolean)
            .join(' e ');
          result.checkedRules.push({
            rule: 'Componentes Complementares do Gabinete',
            status: 'alerta',
            detail: `Atenção: ${missingOpt} não consta(m) nesta NF-e. Confirme que o servidor já possui o(s) item(ns) para montagem.`,
          });
        }
      } else if (isCustomBuild && missingEssentialLabels.length > 0) {
        const missingMsg = `Desktop montado incompleto: faltam itens essenciais para o funcionamento (${missingEssentialLabels.join(', ')}).`;
        addedDesktopBuildIssues.push(missingMsg);
        for (const part of desktopPartItems) {
          part.eligible = false;
          if (!part.issues.some((i) => i.includes('Desktop montado incompleto'))) {
            part.issues = [missingMsg];
          }
        }
        result.checkedRules.push({
          rule: 'Desktop Montado (Itens Essenciais)',
          status: 'falha',
          detail: missingMsg,
        });
      }

      // Determine whether a functional Desktop is available (in this NF-e or previously submitted by the user)
      const invoiceHasEligibleDesktop =
        hasCompleteDesktopOnInvoice ||
        (isCustomBuildFunctional && desktopPartItems.some((it) => it.eligible));
      const desktopSatisfied = invoiceHasEligibleDesktop || Boolean(hasExistingDesktop);

      // Apply mandatory Desktop rule to optional desktop peripherals
      let hasStandalonePendingPeripheral = false;
      let hasUnlockedPeripheral = false;
      for (const item of result.items) {
        if (item.category !== 'periferico_desktop') continue;
        const peripheralIsValidByItself =
          item.eligible ||
          item.issues.every((iss) =>
            /desktop|sozinho|isolad[oa]|avuls[oa]|acompanh/i.test(iss)
          );
        if (peripheralIsValidByItself) {
          if (desktopSatisfied) {
            item.eligible = true;
            item.peripheralPendingDesktop = false;
            item.issues = item.issues.filter(
              (iss) => !/desktop|sozinho|isolad[oa]|avuls[oa]|acompanh/i.test(iss)
            );
            hasUnlockedPeripheral = true;
          } else {
            item.eligible = false;
            item.peripheralPendingDesktop = true;
            item.issues = [
              'Periférico não é elegível sozinho: é obrigatório enviar uma NF-e contendo um computador Desktop (completo ou montado com CPU, placa-mãe, memória RAM e armazenamento) para liberar e somar o valor.',
            ];
            hasStandalonePendingPeripheral = true;
          }
        } else {
          item.eligible = false;
          item.peripheralPendingDesktop = false;
        }
      }

      if (hasUnlockedPeripheral) {
        result.checkedRules.push({
          rule: 'Periféricos de Desktop',
          status: 'ok',
          detail: invoiceHasEligibleDesktop
            ? 'Periférico(s) elegível(is) vinculado(s) ao computador Desktop desta NF-e e incluído(s) na soma.'
            : 'Periférico(s) elegível(is) liberado(s) pelo computador Desktop já registrado pelo servidor e incluído(s) na soma.',
        });
      } else if (hasStandalonePendingPeripheral) {
        result.checkedRules.push({
          rule: 'Obrigatoriedade de Desktop (Periféricos)',
          status: 'alerta',
          detail:
            'Periférico(s) elegível(is) identificado(s), porém não são elegíveis sozinhos. Envie uma NF-e com computador Desktop (completo ou montado com CPU, placa-mãe, memória e armazenamento) para somar o valor na cota.',
        });
      }

      // Determine whether every primary equipment item on this invoice was validated
      const eligibleCategoryItems = result.items.filter(
        (it) =>
          it.category !== 'nao_permitido' &&
          it.category !== 'periferico_desktop' &&
          !(it.category === 'desktop' && it.componentRole && it.componentRole !== 'complete')
      );
      const allEligibleValidated =
        isCustomBuildFunctional ||
        (eligibleCategoryItems.length > 0 &&
          eligibleCategoryItems.every((it) => it.approvedByCatalog || it.newlyApprovedForCatalog));

      // Reconcile top-level issues & checkedRules while preserving real fiscal/document errors
      const keptFiscalIssues = result.issues.filter((iss) => {
        const low = iss.toLowerCase();
        if (resolvedItemIssues.has(low)) return false;
        if (allEligibleValidated && isTechnicalSpecIssue(iss)) return false;
        if (isTaxOrExceedingQuotaIssue(iss)) return false;
        if (
          customBuildResolvedItemIssues &&
          /pe[cç]as?\s+(?:avuls|isolad|separad)|componente.*(?:avuls|isolad|n[aã]o\s+permitid)|montad[oa]|sem\s+(?:monitor|teclado|mouse|sistema\s+operacional|so\b|wi-?fi)|desktop\s+incompleto/i.test(
            iss
          )
        ) {
          return false;
        }
        if (
          (hasUnlockedPeripheral || hasStandalonePendingPeripheral) &&
          /monitor\s+avulso|teclado|mouse|perif[eé]ric[oa].*(?:avuls|isolad|n[aã]o\s+permitid|desktop)/i.test(iss)
        ) {
          return false;
        }
        return true;
      });
      const finalIssues = Array.from(
        new Set([...keptFiscalIssues, ...addedDatasheetIssues, ...addedDesktopBuildIssues])
      );

      result.checkedRules = result.checkedRules.map((r) => {
        if (
          customBuildResolvedItemIssues &&
          r.status !== 'ok' &&
          /pe[cç]a|componente|montad|categoria|especifica|teclado|mouse|monitor|sistema\s+operacional|\bso\b|wi-?fi/i.test(
            `${r.rule} ${r.detail}`
          ) &&
          !/cpf|cnpj|data|emiss[aã]o|titular|chave|duplic|prazo/i.test(`${r.rule} ${r.detail}`)
        ) {
          return {
            rule: r.rule,
            status: 'ok' as const,
            detail: 'Peças validadas como conjunto funcional de desktop montado.',
          };
        }
        if (allEligibleValidated && r.status !== 'ok' && isTechnicalSpecRule(r.rule, r.detail)) {
          return {
            rule: r.rule,
            status: 'ok' as const,
            detail: 'Especificações técnicas confirmadas pela lista de equipamentos autorizados / datasheet oficial.',
          };
        }
        if (r.status !== 'ok' && isTaxOrExceedingQuotaRule(r.rule, r.detail)) {
          return {
            rule: r.rule,
            status: 'ok' as const,
            detail: `Valor total com impostos inclusos considerado. Valores iguais ou superiores a R$ ${quotaAmount.toFixed(2)} quitam integralmente a cota (excedente por conta do servidor).`,
          };
        }
        return r;
      });

      const hasAnyEligibleItem = result.items.some((it) => it.eligible && it.category !== 'nao_permitido');
      const hasAnyDisqualifiedItem = result.items.some(
        (it) => it.category !== 'nao_permitido' && !it.eligible && !it.peripheralPendingDesktop
      );
      const hasAnyRuleFailure = result.checkedRules.some((r) => r.status === 'falha');
      const eligibleWithTaxes = computeEligibleWithTaxesServer(result.items, result.totalAmount);
      const combinedWithExisting = eligibleWithTaxes + (Number(existingEligibleAmount) || 0);

      result.issues = finalIssues;
      if (isCustomBuild && missingEssentialLabels.length > 0) {
        result.recommendedStatus = 'irregular';
        result.compliant = false;
      } else if (hasStandalonePendingPeripheral && !hasAnyEligibleItem && finalIssues.length === 0 && !hasAnyRuleFailure) {
        result.recommendedStatus = 'em_analise';
        result.compliant = false;
        const pendingDesktopMsg =
          ' Periférico(s) elegível(is) aguardando NF-e de computador Desktop: sozinho(s), não entra(m) no cálculo da cota.';
        if (!result.summary.includes('aguardando NF-e de computador Desktop')) {
          result.summary = `${result.summary.trim()}${pendingDesktopMsg}`;
        }
      } else if (finalIssues.length === 0 && hasAnyEligibleItem && !hasAnyDisqualifiedItem && !hasAnyRuleFailure) {
        if (allEligibleValidated || hasUnlockedPeripheral || isCustomBuildFunctional) {
          result.recommendedStatus = 'regular';
          result.compliant = true;
          if (isCustomBuildFunctional) {
            const buildNote =
              ' Desktop montado validado com todos os itens essenciais (CPU, placa-mãe, memória RAM e armazenamento).';
            if (!result.summary.includes('Desktop montado validado')) {
              result.summary = `${result.summary.trim()}${buildNote}`;
            }
          } else if (allEligibleValidated) {
            const confirmationNote =
              ' Especificações técnicas confirmadas sem pendências (lista oficial / datasheet do fabricante).';
            if (!result.summary.includes('confirmadas sem pendências')) {
              result.summary = `${result.summary.trim()}${confirmationNote}`;
            }
          }
        } else if (eligibleWithTaxes > quotaAmount || combinedWithExisting > quotaAmount) {
          result.recommendedStatus = 'regular';
          result.compliant = true;
          const quotaNote = ` Valor total elegível com impostos inclusos (${combinedWithExisting.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}) supera o teto da cota de ${quotaAmount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}; enquadramento regular com excedente por conta do servidor.`;
          if (!result.summary.includes('enquadramento regular')) {
            result.summary = `${result.summary.trim()}${quotaNote}`;
          }
        } else {
          result.compliant = result.recommendedStatus === 'regular';
        }
      } else if (finalIssues.length > 0 || hasAnyDisqualifiedItem) {
        result.compliant = false;
        if (result.recommendedStatus === 'regular') {
          result.recommendedStatus = 'irregular';
        }
      }

      res.json({ analysis: result, provider: providerUsed, model: modelUsed });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro desconhecido na análise da IA.';
      console.error('Invoice analysis error:', message);
      if (
        message.includes('free tier is not available') ||
        message.toLowerCase().includes('billing')
      ) {
        res.status(402).json({
          error:
            'O nível gratuito da API não está disponível para este projeto. Verifique o segredo "openrouter" em Settings > Secrets.',
        });
        return;
      }
      if (
        message.includes('OpenRouter (401)') ||
        message.includes('OpenRouter (403)') ||
        message.includes('PERMISSION_DENIED') ||
        message.includes('API_KEY_INVALID')
      ) {
        res.status(503).json({
          error: 'Verifique a validade da chave "openrouter" no painel Settings > Secrets.',
        });
        return;
      }
      if (message.includes('OpenRouter (404)')) {
        res.status(404).json({
          error: `Modelo "${OPENROUTER_MODEL}" não encontrado ou indisponível no OpenRouter.`,
        });
        return;
      }
      if (
        message.includes('OpenRouter (429)') ||
        message.includes('RESOURCE_EXHAUSTED') ||
        message.includes('429')
      ) {
        res.status(429).json({
          error:
            'Limite de requisições do modelo gratuito atingido temporariamente no OpenRouter. Tente novamente em instantes.',
        });
        return;
      }
      res.status(502).json({
        error: `Falha ao analisar o documento fiscal com IA: ${sanitizeErrorMessage(message)}`,
      });
    }
  });

  app.post('/api/research-datasheet', requireFaetecAuth, async (req: Request, res: Response) => {
    const parsed = DatasheetResearchRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Informe fabricante, modelo e categoria válidos.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    if (!OPENROUTER_API_KEY && !GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Nenhuma chave de IA está configurada neste ambiente (defina OPENROUTER_API_KEY no arquivo .env do servidor).',
      });
      return;
    }

    const { manufacturer, model, category, tabletMinRamGb = 6 } = parsed.data;
    try {
      const result = await researchDatasheetOnline({
        manufacturer: manufacturer.trim(),
        model: model.trim(),
        category,
        tabletMinRamGb,
      });
      res.json({ result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao pesquisar datasheet.';
      res.status(502).json({ error: sanitizeErrorMessage(message) });
    }
  });

  // Mount Vite middleware in development or serve built dist/ in production
  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Servidor Cota Tecnológica FAETEC ativo na porta ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Erro ao iniciar servidor:', err);
  process.exit(1);
});
