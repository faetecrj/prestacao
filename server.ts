import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const GEMINI_API_KEY =
  process.env.prestacao || process.env.PRESTACAO || process.env.GEMINI_API_KEY;

const ai = new GoogleGenAI({
  apiKey: GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const AnalyzeRequestSchema = z.object({
  fileBase64: z.string().min(10).max(16_000_000),
  mimeType: z.enum([
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
  ]),
  expectedUserName: z.string().max(200).optional(),
  expectedUserCpf: z.string().max(20).optional(),
  eligibleStartDate: z.string().max(20).optional(),
  submissionEndDate: z.string().max(20).optional(),
  quotaAmount: z.number().min(1).max(100000).optional(),
  tabletMinRamGb: z.number().min(4).max(64).optional(),
});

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
            enum: ['notebook', 'desktop', 'tablet', 'nao_permitido'],
          },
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
}) {
  return `Você é um auditor técnico-administrativo oficial da FAETEC (Fundação de Apoio à Escola Técnica do Estado do Rio de Janeiro), especializado na conferência de Notas Fiscais (NF-e / DANFE) da Cota de Compensação de Despesas Tecnológicas regida pelo Decreto Estadual nº 50.585, de 18 de dezembro de 2026 (Anexo Único).

Analise o documento enviado com extremo rigor técnico e jurídico, respondendo exclusivamente em Português do Brasil no esquema JSON solicitado.

REGRAS OFICIAIS DO DECRETO Nº 50.585/2026:
1. VALOR DA COTA (Art. 1º e Art. 2º § 5º): R$ ${params.quotaAmount.toFixed(2)}.
   - Se o valor elegível for >= R$ ${params.quotaAmount.toFixed(2)}, a cota é integralmente aplicada (excedente por conta do servidor, não é irregularidade).
   - Se o valor elegível for < R$ ${params.quotaAmount.toFixed(2)}, sinalize alerta/observação de restituição parcial da diferença ao erário (Art. 7º).
2. DATA DE EMISSÃO (Art. 6º § 2º): Despesas elegíveis a partir de ${params.eligibleStartDate} até ${params.submissionEndDate}. Datas anteriores a ${params.eligibleStartDate} ou posteriores ao prazo são IRREGULARES.
3. TITULARIDADE (Art. 6º § 3º): A NF-e deve estar emitida em nome e CPF do servidor beneficiário.
   ${params.expectedUserName ? `- Nome esperado do servidor: "${params.expectedUserName}".` : ''}
   ${params.expectedUserCpf ? `- CPF esperado do servidor: "${params.expectedUserCpf}". Compare apenas dígitos.` : ''}
   - Se o CPF/nome na NF-e for claramente de terceiro diferente, marque como irregularidade grave.
4. CATEGORIAS PERMITIDAS (Art. 2º e § 2º): SOMENTE:
   - I - Notebooks
   - II - Computadores Desktop
   - III - Tablets
   - É permitido adquirir 1 ou mais equipamentos dessas categorias na mesma NF-e.
   - NÃO SÃO PERMITIDOS: celulares/smartphones, impressoras, monitores avulsos, teclados/mouses/periféricos avulsos, licenças de software, antivírus, garantias estendidas separadas, serviços, cabos ou acessórios isolados. Classifique-os como "nao_permitido" e ineligible (eligible: false).
5. ESPECIFICAÇÕES TÉCNICAS MÍNIMAS (ANEXO ÚNICO OFICIAL DO DECRETO):
   - NOTEBOOK: Processador Intel Core i3, AMD Ryzen 3 ou equivalente em comercialização/suporte ativo; RAM >= 8 GB; SSD >= 256 GB; Tela >= 14" Full HD (1920x1080); Wi-Fi 802.11ac+ e Bluetooth; mín. 2 USB (1 USB 3.0+), HDMI/DisplayPort/USB-C; microfone e alto-falantes; webcam HD 720p; teclado ABNT/ABNT2 e touchpad; carregador bivolt 110-240V; SO Windows/Linux/ChromeOS vigente; garantia mínima de 12 meses.
   - DESKTOP: Processador Intel Core i3, AMD Ryzen 3 ou equivalente; RAM >= 8 GB; SSD >= 256 GB; formato Torre/compacto/SFF/mini/All-in-One; Ethernet RJ-45 (nativa ou adaptador) e Wi-Fi 802.11ac+; vídeo HDMI/DP/USB-C; mín. 4 USB (2 USB 3.0+); áudio; teclado ABNT/ABNT2 e mouse; Monitor LED mín. 21,5" Full HD (1920x1080); SO vigente; garantia mínima de 12 meses.
   - TABLET (ATENÇÃO — REGRA OFICIAL DO DECRETO): Tela sensível ao toque mín. 10,5"; Processador mín. 8 núcleos (ou arquitetura equivalente em suporte ativo); Memória RAM FÍSICA mínima de ${params.tabletMinRamGb} GB (memória RAM virtual/expandida NÃO é computada!); Armazenamento interno mín. 128 GB; Wi-Fi 802.11ac+ e Bluetooth 5.0+; porta USB-C ou equiv.; microfone e alto-falantes; câmera traseira mín. 8 MP e frontal mín. 5 MP; bateria mín. 8h de uso ou 7.000 mAh; SO Android/iPadOS/Windows com suporte vigente; garantia mínima de 12 meses.
6. AVALIAÇÃO PRUDENTE:
   - Se o documento NÃO for uma Nota Fiscal (ou estiver ilegível/cortado), marque recommendedStatus: "irregular" e explique claramente.
   - Se a especificação na descrição abreviada da NF-e comprovar claramente que NÃO atende ao mínimo (ex.: "4GB RAM", "HD 1TB sem SSD", "128GB em notebook", "tela 13.3", "smartphone"), marque como "irregular" citando o item do Anexo Único descumprido.
   - Se a NF-e não detalhar sub-especificações secundárias (como Bluetooth ou webcam), não invente erro fatal — registre um alerta de conferência ("alerta") e use "em_analise" se houver dúvida técnica relevante ou "regular" se o modelo conhecido e os dados principais (categoria, data, CPF, valor, CPU/RAM/SSD/tela) estiverem conformes.
   - Jamais invente números de CPF, CNPJ ou chave de acesso que não estejam visíveis no documento.`;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'faetec-cota-tecnologica' });
  });

  app.post('/api/analyze-invoice', async (req: Request, res: Response) => {
    const parsed = AnalyzeRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Arquivo ou parâmetros inválidos para análise.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    if (!GEMINI_API_KEY) {
      res.status(503).json({
        error:
          'A chave de inteligência artificial (prestacao / GEMINI_API_KEY) não está configurada neste ambiente.',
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
    } = parsed.data;

    // Strip data URL prefix if present
    const rawBase64 = fileBase64.includes(',')
      ? fileBase64.slice(fileBase64.indexOf(',') + 1)
      : fileBase64;

    const systemInstruction = buildSystemInstruction({
      eligibleStartDate,
      submissionEndDate,
      quotaAmount,
      tabletMinRamGb,
      expectedUserName,
      expectedUserCpf,
    });

    const mediaBlock =
      mimeType === 'application/pdf'
        ? { type: 'document' as const, mime_type: mimeType, data: rawBase64 }
        : { type: 'image' as const, mime_type: mimeType, data: rawBase64 };

    try {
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

      const result = JSON.parse(outputText);
      res.json({ analysis: result });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro desconhecido na análise da IA.';
      console.error('Gemini invoice analysis error:', message);
      if (
        message.includes('free tier is not available') ||
        message.toLowerCase().includes('billing')
      ) {
        res.status(402).json({
          error:
            'O nível gratuito da API Gemini não está disponível para este projeto. Ative o faturamento ou selecione uma chave de API com faturamento ativo no painel Settings > Secrets.',
        });
        return;
      }
      if (message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID') || message.includes('403')) {
        res.status(503).json({
          error: 'Verifique a chave da API Gemini no painel Settings > Secrets.',
        });
        return;
      }
      if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
        res.status(429).json({
          error: 'Limite de requisições da IA atingido temporariamente. Tente novamente em instantes.',
        });
        return;
      }
      res.status(502).json({
        error: `Falha ao analisar o documento fiscal com IA: ${message}`,
      });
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
