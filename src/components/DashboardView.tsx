import { useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  AreaChart,
  Area,
  Legend,
} from 'recharts';
import { Download, FileSpreadsheet, ArrowRight, AlertOctagon } from 'lucide-react';
import {
  CATEGORY_LABELS,
  STATUS_LABELS,
  computeUserPortfolioSummary,
  formatBRL,
  formatDateTimeBR,
  type EquipmentCategory,
  type Submission,
  type UserPortfolioSummary,
  type UserProfile,
} from '../types';

interface Props {
  users: UserProfile[];
  submissions: Submission[];
  quotaAmount?: number;
  onExportPdf: () => void;
  onExportExcel: () => void;
  onGoToIrregularities: () => void;
  onGoToProcesses: () => void;
}

const MONTH_NAMES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function formatMonthLabel(key: string): string {
  const [y, m] = key.split('-');
  const idx = Number(m) - 1;
  if (idx >= 0 && idx < 12) return `${MONTH_NAMES[idx]}/${y.slice(2)}`;
  return key;
}

export function DashboardView({
  users,
  submissions,
  quotaAmount = 5000,
  onExportPdf,
  onExportExcel,
  onGoToIrregularities,
  onGoToProcesses,
}: Props) {
  const portfolios = useMemo(() => {
    const grouped = new Map<string, Submission[]>();
    for (const s of submissions) {
      const list = grouped.get(s.userId) || [];
      list.push(s);
      grouped.set(s.userId, list);
    }
    const map = new Map<string, UserPortfolioSummary>();
    for (const [uid, list] of grouped.entries()) {
      map.set(uid, computeUserPortfolioSummary(list, quotaAmount));
    }
    return map;
  }, [submissions, quotaAmount]);

  const metrics = useMemo(() => {
    const totalUsers = users.length;
    const totalInvoices = submissions.length;
    const submitted = portfolios.size;
    const pendingUsers = users.filter(
      (u) =>
        !portfolios.has(u.uid) &&
        (u.submissionStatus === 'nao_enviado' || u.submissionStatus === 'pendente')
    ).length;

    let regular = 0;
    let irregular = 0;
    let inReview = 0;
    let totalApproved = 0;
    let totalRefund = 0;

    for (const p of portfolios.values()) {
      if (p.combinedStatus === 'regular') {
        regular += 1;
        totalApproved += p.reimbursementAmount;
      } else if (p.combinedStatus === 'irregular' || p.combinedStatus === 'recurso') {
        irregular += 1;
      } else if (p.combinedStatus === 'em_analise') {
        inReview += 1;
      }
      totalRefund += p.refundDue;
    }

    const adherencePct = totalUsers > 0 ? Math.round((submitted / totalUsers) * 100) : 0;

    return {
      totalUsers,
      totalInvoices,
      submitted,
      pendingUsers,
      regular,
      irregular,
      inReview,
      totalApproved,
      totalRefund,
      adherencePct,
    };
  }, [users, submissions.length, portfolios]);

  const monthlyData = useMemo(() => {
    const map = new Map<
      string,
      { month: string; rawKey: string; regular: number; irregular: number; em_analise: number; valor: number }
    >();

    // Ensure at least the last 6 months exist for clean visual continuity
    const now = new Date();
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      map.set(key, {
        rawKey: key,
        month: formatMonthLabel(key),
        regular: 0,
        irregular: 0,
        em_analise: 0,
        valor: 0,
      });
    }

    for (const p of portfolios.values()) {
      let remainingQuota = quotaAmount;
      const toTimeMs = (val: unknown): number => {
        if (!val) return 0;
        if (typeof val === 'string') return Date.parse(val) || 0;
        if (typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
          return (val as { toMillis: () => number }).toMillis();
        }
        return 0;
      };
      const ordered = [...p.perSubmission].sort(
        (a, b) => toTimeMs(a.submission.createdAt) - toTimeMs(b.submission.createdAt)
      );
      for (const entry of ordered) {
        const s = entry.submission;
        const key = s.monthKey || new Date().toISOString().slice(0, 7);
        if (!map.has(key)) {
          map.set(key, {
            rawKey: key,
            month: formatMonthLabel(key),
            regular: 0,
            irregular: 0,
            em_analise: 0,
            valor: 0,
          });
        }
        const bucket = map.get(key)!;
        if (entry.effectiveStatus === 'regular') {
          bucket.regular += 1;
          const approvedShare = Math.min(entry.effectiveEligibleAmount, remainingQuota);
          remainingQuota = Math.max(0, remainingQuota - approvedShare);
          bucket.valor += approvedShare;
        } else if (entry.effectiveStatus === 'irregular' || entry.effectiveStatus === 'recurso') {
          bucket.irregular += 1;
        } else {
          bucket.em_analise += 1;
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => a.rawKey.localeCompare(b.rawKey));
  }, [portfolios, quotaAmount]);

  const categoryCounts = useMemo(() => {
    const counts: Record<EquipmentCategory, number> = {
      notebook: 0,
      desktop: 0,
      tablet: 0,
      periferico_desktop: 0,
      nao_permitido: 0,
    };
    for (const s of submissions) {
      for (const it of s.items || []) {
        counts[it.category] = (counts[it.category] || 0) + (Number(it.quantity) || 1);
      }
    }
    return (Object.keys(counts) as EquipmentCategory[]).map((cat) => ({
      name: CATEGORY_LABELS[cat],
      quantidade: counts[cat],
    }));
  }, [submissions]);

  const latestIrregular = useMemo(() => {
    const items: Submission[] = [];
    for (const p of portfolios.values()) {
      for (const entry of p.perSubmission) {
        if (entry.effectiveStatus === 'irregular' || entry.effectiveStatus === 'recurso') {
          items.push(entry.submission);
        }
      }
    }
    return items.slice(0, 5);
  }, [portfolios]);

  return (
    <div className="space-y-8">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Visão geral em tempo real</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Taxa de adesão atual: <span className="font-mono font-semibold text-slate-700">{metrics.adherencePct}%</span> dos servidores ({metrics.totalInvoices} NF-e(s) recebida(s)) · Decreto nº 50.585/2026
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-green-700" />
            <span>Exportar Excel</span>
          </button>
          <button
            type="button"
            onClick={onExportPdf}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-faetec-700 text-white text-xs font-semibold rounded-lg hover:bg-faetec-800 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Exportar PDF</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <section className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs text-slate-500">Total de usuários</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {metrics.totalUsers}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">Prestaram contas</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-faetec-700 mt-1.5">
            {metrics.submitted}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">Pendentes</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1.5">
            {metrics.pendingUsers}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">Regulares</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-green-700 mt-1.5">
            {metrics.regular}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">Irregulares / Recurso</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1.5">
            {metrics.irregular}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">Total atestado</p>
          <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-2">
            {formatBRL(metrics.totalApproved)}
          </p>
        </div>
      </section>

      {/* Monthly Charts Grid */}
      <div className="grid lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-slate-900">Prestações mensais por situação</h3>
            <p className="text-xs text-slate-500 mt-0.5">Evolução dos últimos meses registrados</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #e2e8f0',
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="regular" name="Regulares" stackId="a" fill="#16a34a" radius={[0, 0, 0, 0]} />
                <Bar dataKey="em_analise" name="Em análise" stackId="a" fill="#d97706" />
                <Bar dataKey="irregular" name="Irregulares" stackId="a" fill="#dc2626" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-slate-900">Volume financeiro atestado (R$)</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Diferença preliminar a restituir: <span className="font-mono font-semibold text-red-700">{formatBRL(metrics.totalRefund)}</span>
            </p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={monthlyData} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#475569' }}
                  tickFormatter={(v) => `R$${Math.round(Number(v) / 1000)}k`}
                />
                <Tooltip
                  formatter={(value) => formatBRL(Number(value))}
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #e2e8f0',
                    fontSize: 12,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="valor"
                  name="Atestado (R$)"
                  stroke="#0B4EA2"
                  strokeWidth={2}
                  fill="#DCEAFE"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Bottom Split: Equipment Breakdown + Irregularities Priority Queue */}
      <div className="grid lg:grid-cols-3 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-slate-900">Itens por categoria</h3>
            <p className="text-xs text-slate-500 mt-0.5">Total declarado nas NF-e analisadas</p>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={categoryCounts}
                layout="vertical"
                margin={{ top: 0, right: 16, left: 8, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis dataKey="name" type="category" width={128} tick={{ fontSize: 11, fill: '#334155' }} />
                <Tooltip
                  contentStyle={{ borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 12 }}
                />
                <Bar dataKey="quantidade" name="Unidades" fill="#0B4EA2" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <AlertOctagon className="w-4 h-4 text-red-600 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900">Atenção imediata: irregulares recentes</h3>
            </div>
            <button
              type="button"
              onClick={onGoToIrregularities}
              className="inline-flex items-center gap-1 text-xs font-semibold text-faetec-700 hover:underline whitespace-nowrap cursor-pointer"
            >
              <span>Ver fila completa</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {latestIrregular.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center">
              <p className="text-sm font-medium text-slate-700">
                Nenhuma prestação irregular no momento.
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Novos envios com divergência nas regras do Decreto aparecerão aqui automaticamente.
              </p>
              <button
                type="button"
                onClick={onGoToProcesses}
                className="mt-4 px-3.5 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Abrir todos os processos
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {latestIrregular.map((sub) => (
                <div
                  key={sub.id}
                  className="px-6 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {sub.userName}{' '}
                      <span className="font-mono text-xs font-normal text-slate-500">
                        · {sub.protocol}
                      </span>
                    </p>
                    <p className="text-xs text-red-700 truncate mt-0.5">
                      {sub.aiAnalysis.issues[0] || STATUS_LABELS[sub.status]}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-mono tabular-nums text-slate-700 font-semibold">
                      {formatBRL(sub.totalAmount)}
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatDateTimeBR(sub.updatedAt)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
