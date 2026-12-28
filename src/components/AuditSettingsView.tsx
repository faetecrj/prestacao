import { useState, useMemo, useEffect } from 'react';
import { RefreshCw, Search, Save } from 'lucide-react';
import {
  ROLE_LABELS,
  computeSubmissionEndDate,
  formatDateBR,
  formatDateTimeBR,
  type AuditLog,
  type DecreeSettings,
  type UserProfile,
} from '../types';
import { saveDecreeSettings } from '../lib/firestoreService';

const ACTION_LABELS: Record<string, string> = {
  SUBMISSION_CREATED: 'Envio de prestação',
  STATUS_REGULARIZED: 'Regularização manual',
  NOTIFICATION_SENT: 'Notificação enviada',
  ROLE_UPDATED: 'Alteração de permissão',
  APPEAL_SUBMITTED: 'Recurso protocolado',
  SETTINGS_UPDATED: 'Parâmetros atualizados',
};

interface AuditProps {
  logs: AuditLog[];
  onRefresh: () => void;
}

export function AuditHistoryView({ logs, onRefresh }: AuditProps) {
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (actionFilter !== 'all' && l.actionType !== actionFilter) return false;
      if (!q) return true;
      return (
        l.actorEmail.toLowerCase().includes(q) ||
        l.targetLabel.toLowerCase().includes(q) ||
        l.justification.toLowerCase().includes(q)
      );
    });
  }, [logs, search, actionFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Histórico de Auditoria</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Registro imutável de todas as alterações de status, justificativas, notificações e permissões.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Atualizar</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por responsável, protocolo ou justificativa..."
            className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-300 bg-white text-sm focus:outline-none focus:border-faetec-700"
          />
        </div>

        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-700 focus:outline-none focus:border-faetec-700"
        >
          <option value="all">Todas as ações</option>
          {Object.entries(ACTION_LABELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">Data / Hora</th>
                <th className="text-left px-4 py-3 font-semibold">Ação</th>
                <th className="text-left px-4 py-3 font-semibold">Responsável</th>
                <th className="text-left px-4 py-3 font-semibold">Alvo</th>
                <th className="text-left px-4 py-3 font-semibold">Alteração</th>
                <th className="text-left px-4 py-3 font-semibold">Justificativa / Detalhe</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50/70 align-top">
                  <td className="px-4 py-3 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                    {formatDateTimeBR(l.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-xs font-semibold text-faetec-700 whitespace-nowrap">
                    {ACTION_LABELS[l.actionType] || l.actionType}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className="font-medium text-slate-900 block">{l.actorEmail}</span>
                    <span className="text-slate-500">{ROLE_LABELS[l.actorRole]}</span>
                  </td>
                  <td className="px-4 py-3 text-xs font-medium text-slate-800 max-w-[200px]">
                    {l.targetLabel}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                    {l.previousState} → <strong className="text-slate-900">{l.newState}</strong>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 max-w-sm leading-relaxed">
                    {l.justification || '—'}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">
                    Nenhum registro de auditoria encontrado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

interface SettingsProps {
  actor: UserProfile;
  settings: DecreeSettings;
  onSaved: (next: DecreeSettings) => void;
  onNotifyToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function SettingsView({ actor, settings, onSaved, onNotifyToast }: SettingsProps) {
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const computedEnd = computeSubmissionEndDate(
    form.submissionStartDate,
    Number(form.submissionDeadlineDays) || 120
  );

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveDecreeSettings(actor, {
        quotaAmount: form.quotaAmount,
        eligibleStartDate: form.eligibleStartDate,
        submissionStartDate: form.submissionStartDate,
        submissionDeadlineDays: form.submissionDeadlineDays,
        appealDays: form.appealDays,
        tabletMinRamGb: form.tabletMinRamGb,
        emailTemplateIrregular: form.emailTemplateIrregular,
        emailTemplatePending: form.emailTemplatePending,
      });
      onSaved({ ...form, updatedByEmail: actor.email, updatedAt: new Date().toISOString() });
      onNotifyToast('Parâmetros do Decreto atualizados e registrados em auditoria.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao salvar configurações.';
      onNotifyToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Parâmetros do Decreto nº 50.585/2026</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Ajustes administrativos aplicados na validação automática pela IA e nos modelos de e-mail do Gmail.
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Valor da cota (R$)
            </label>
            <input
              type="number"
              min={100}
              max={100000}
              value={form.quotaAmount}
              onChange={(e) => setForm({ ...form, quotaAmount: Number(e.target.value) })}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm focus:outline-none focus:border-faetec-700"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              RAM física mínima Tablet (GB)
            </label>
            <input
              type="number"
              min={4}
              max={64}
              value={form.tabletMinRamGb}
              onChange={(e) => setForm({ ...form, tabletMinRamGb: Number(e.target.value) })}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm focus:outline-none focus:border-faetec-700"
            />
            <p className="text-[11px] text-slate-500 mt-1">Padrão oficial do Decreto: 6 GB</p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Prazo recursal (dias corridos)
            </label>
            <input
              type="number"
              min={1}
              max={180}
              value={form.appealDays}
              onChange={(e) => setForm({ ...form, appealDays: Number(e.target.value) })}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm focus:outline-none focus:border-faetec-700"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Despesas elegíveis desde
            </label>
            <input
              type="date"
              value={form.eligibleStartDate}
              onChange={(e) => setForm({ ...form, eligibleStartDate: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm focus:outline-none focus:border-faetec-700"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Início da prestação
            </label>
            <input
              type="date"
              value={form.submissionStartDate}
              onChange={(e) => setForm({ ...form, submissionStartDate: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm focus:outline-none focus:border-faetec-700"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Prazo de entrega (dias)
            </label>
            <input
              type="number"
              min={1}
              max={730}
              value={form.submissionDeadlineDays}
              onChange={(e) =>
                setForm({ ...form, submissionDeadlineDays: Number(e.target.value) })
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm focus:outline-none focus:border-faetec-700"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Encerramento previsto: {formatDateBR(computedEnd)}
            </p>
          </div>
        </div>

        <div className="border-t border-slate-200 pt-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Modelo de e-mail — Irregularidade (variáveis: {'{nome}'}, {'{protocolo}'}, {'{erros}'}, {'{prazo_recurso}'}, {'{data_limite}'})
            </label>
            <textarea
              rows={6}
              maxLength={1900}
              value={form.emailTemplateIrregular}
              onChange={(e) => setForm({ ...form, emailTemplateIrregular: e.target.value })}
              className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-xs font-sans leading-relaxed focus:outline-none focus:border-faetec-700"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Modelo de e-mail — Pendência de envio (variáveis: {'{nome}'})
            </label>
            <textarea
              rows={5}
              maxLength={1900}
              value={form.emailTemplatePending}
              onChange={(e) => setForm({ ...form, emailTemplatePending: e.target.value })}
              className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-xs font-sans leading-relaxed focus:outline-none focus:border-faetec-700"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-200">
          <p className="text-xs text-slate-400">
            Última atualização por {settings.updatedByEmail}
          </p>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-faetec-700 text-white text-sm font-semibold rounded-lg hover:bg-faetec-800 disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Salvando...' : 'Salvar parâmetros'}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
