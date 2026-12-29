import { useMemo, useState } from 'react';
import {
  Search,
  Plus,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Loader2,
  Globe,
  Pencil,
  Trash2,
  X,
  Power,
  AlertTriangle,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  formatDateBR,
  safeExternalUrl,
  type AuthorizedModel,
  type DatasheetResearchResult,
  type DecreeSettings,
  type UserProfile,
} from '../types';
import { getAuthIdToken } from '../lib/firebase';
import {
  autoRegisterDatasheetModels,
  deleteAuthorizedModel,
  toggleAuthorizedModelActive,
  upsertAuthorizedModel,
} from '../lib/firestoreService';

interface Props {
  user: UserProfile;
  settings: DecreeSettings;
  models: AuthorizedModel[];
  onNotifyToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

type CategoryFilter = 'all' | 'notebook' | 'desktop' | 'tablet';
type SourceFilter = 'all' | 'admin_manual' | 'datasheet_ia';

interface FormState {
  id?: string;
  manufacturer: string;
  model: string;
  category: 'notebook' | 'desktop' | 'tablet';
  specsSummary: string;
  datasheetUrl: string;
  active: boolean;
}

const EMPTY_FORM: FormState = {
  manufacturer: '',
  model: '',
  category: 'notebook',
  specsSummary: '',
  datasheetUrl: '',
  active: true,
};

export function AuthorizedModelsView({ user, settings, models, onNotifyToast }: Props) {
  const isStaff = user.role === 'admin_master' || user.role === 'analista';

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [researching, setResearching] = useState(false);
  const [researchFeedback, setResearchFeedback] = useState<DatasheetResearchResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AuthorizedModel | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models.filter((m) => {
      if (!isStaff && !m.active) return false;
      if (categoryFilter !== 'all' && m.category !== categoryFilter) return false;
      if (sourceFilter !== 'all' && m.sourceType !== sourceFilter) return false;
      if (!q) return true;
      return (
        m.manufacturer.toLowerCase().includes(q) ||
        m.model.toLowerCase().includes(q) ||
        m.specsSummary.toLowerCase().includes(q)
      );
    });
  }, [models, isStaff, categoryFilter, sourceFilter, search]);

  const counts = useMemo(() => {
    const visible = isStaff ? models : models.filter((m) => m.active);
    return {
      total: visible.length,
      ativos: visible.filter((m) => m.active).length,
      admin: visible.filter((m) => m.sourceType === 'admin_manual').length,
      ia: visible.filter((m) => m.sourceType === 'datasheet_ia').length,
    };
  }, [models, isStaff]);

  const openCreateModal = () => {
    setForm(EMPTY_FORM);
    setResearchFeedback(null);
    setModalOpen(true);
  };

  const openEditModal = (entry: AuthorizedModel) => {
    setForm({
      id: entry.id,
      manufacturer: entry.manufacturer,
      model: entry.model,
      category: entry.category,
      specsSummary: entry.specsSummary,
      datasheetUrl: entry.datasheetUrl,
      active: entry.active,
    });
    setResearchFeedback(null);
    setModalOpen(true);
  };

  const handleResearchDatasheet = async () => {
    if (!form.manufacturer.trim() || !form.model.trim()) {
      onNotifyToast('Informe fabricante e modelo antes de pesquisar o datasheet.', 'error');
      return;
    }
    setResearching(true);
    setResearchFeedback(null);
    try {
      const idToken = await getAuthIdToken();
      if (!idToken) {
        throw new Error('Sessão expirada. Faça login novamente para pesquisar datasheets.');
      }
      const response = await fetch('/api/research-datasheet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          manufacturer: form.manufacturer.trim(),
          model: form.model.trim(),
          category: form.category,
          tabletMinRamGb: settings.tabletMinRamGb,
        }),
      });
      const data = (await response.json()) as {
        result?: DatasheetResearchResult;
        error?: string;
      };
      if (!response.ok || !data.result) {
        throw new Error(data.error || 'Não foi possível pesquisar o datasheet.');
      }
      const res = data.result;
      setResearchFeedback(res);
      setForm((prev) => ({
        ...prev,
        specsSummary: res.specsSummary || prev.specsSummary,
        datasheetUrl: res.datasheetUrl || prev.datasheetUrl,
      }));
      let autoAdded = 0;
      if (res.compliant && !form.id) {
        try {
          autoAdded = await autoRegisterDatasheetModels(user, [
            {
              manufacturer: res.manufacturer || form.manufacturer.trim(),
              model: res.model || form.model.trim(),
              category: form.category,
              specsSummary: res.specsSummary || form.specsSummary,
              datasheetUrl: res.datasheetUrl || form.datasheetUrl,
            },
          ]);
        } catch {
          // non-blocking
        }
      }
      onNotifyToast(
        res.compliant
          ? autoAdded > 0
            ? 'Datasheet validado! Modelo incluído automaticamente na lista de equipamentos autorizados.'
            : 'Datasheet verificado: modelo atende ao Anexo Único!'
          : 'Datasheet consultado com pendências ou sem confirmação conclusiva.',
        res.compliant ? 'success' : 'info'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao pesquisar datasheet.';
      onNotifyToast(msg, 'error');
    } finally {
      setResearching(false);
    }
  };

  const handleSave = async () => {
    if (!form.manufacturer.trim() || !form.model.trim()) {
      onNotifyToast('Preencha fabricante e modelo.', 'error');
      return;
    }
    setSaving(true);
    try {
      await upsertAuthorizedModel(user, {
        id: form.id,
        manufacturer: form.manufacturer,
        model: form.model,
        category: form.category,
        specsSummary: form.specsSummary,
        datasheetUrl: form.datasheetUrl,
        sourceType: 'admin_manual',
        active: form.active,
      });
      onNotifyToast(
        form.id
          ? 'Modelo autorizado atualizado com sucesso.'
          : 'Modelo adicionado à lista oficial de autorizados.',
        'success'
      );
      setModalOpen(false);
      setForm(EMPTY_FORM);
      setResearchFeedback(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao salvar modelo.';
      onNotifyToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (entry: AuthorizedModel) => {
    try {
      await toggleAuthorizedModelActive(user, entry, !entry.active);
      onNotifyToast(
        !entry.active
          ? `${entry.manufacturer} ${entry.model} reativado para aprovação automática.`
          : `${entry.manufacturer} ${entry.model} desativado.`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao atualizar status.';
      onNotifyToast(msg, 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteAuthorizedModel(user, deleteTarget);
      onNotifyToast(`${deleteTarget.manufacturer} ${deleteTarget.model} removido da lista.`, 'success');
      setDeleteTarget(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao remover modelo.';
      onNotifyToast(msg, 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Fabricantes e Modelos Autorizados
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Equipamentos cadastrados pela administração ou aprovados via consulta de datasheet recebem aprovação automática na conferência técnica da NF-e.
          </p>
        </div>

        {isStaff && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2 bg-faetec-700 text-white text-xs font-semibold rounded-lg hover:bg-faetec-800 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Adicionar modelo</span>
          </button>
        )}
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 overflow-hidden">
        <div className="p-4">
          <p className="text-xs text-slate-500">Total cadastrado</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {counts.total}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500">Modelos ativos</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-green-700 mt-1">
            {counts.ativos}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500">Incluídos por Admin</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-faetec-700 mt-1">
            {counts.admin}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500">Aprovados via Datasheet IA</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {counts.ia}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar fabricante, modelo ou especificação..."
            className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-faetec-700"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {(
            [
              { id: 'all', label: 'Todos' },
              { id: 'notebook', label: 'Notebooks' },
              { id: 'desktop', label: 'Desktops' },
              { id: 'tablet', label: 'Tablets' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                categoryFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <select
          aria-label="Filtrar por origem"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as SourceFilter)}
          className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-faetec-700 cursor-pointer"
        >
          <option value="all">Todas as origens</option>
          <option value="admin_manual">Cadastro Admin</option>
          <option value="datasheet_ia">Datasheet IA</option>
        </select>
      </div>

      {/* Catalog Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-semibold text-slate-700">
              Nenhum modelo autorizado corresponde ao filtro atual.
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {isStaff
                ? 'Clique em "Adicionar modelo" para cadastrar equipamentos ou aguarde novas validações automáticas de datasheet via NF-e.'
                : 'Conforme notas fiscais são auditadas e aprovadas, os equipamentos homologados aparecerão neste catálogo.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Fabricante / Modelo</th>
                  <th className="text-left px-4 py-3 font-semibold">Categoria</th>
                  <th className="text-left px-4 py-3 font-semibold">Especificações / Datasheet</th>
                  <th className="text-left px-4 py-3 font-semibold">Origem</th>
                  <th className="text-left px-4 py-3 font-semibold">Situação</th>
                  {isStaff && (
                    <th className="text-right px-4 py-3 font-semibold">Ações</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 min-w-[210px]">
                      <p className="font-semibold text-slate-900 leading-tight">
                        {entry.manufacturer}
                      </p>
                      <p className="text-xs text-slate-600 font-mono mt-0.5">{entry.model}</p>
                    </td>
                    <td className="px-4 py-3 text-xs font-medium text-slate-700 whitespace-nowrap">
                      {CATEGORY_LABELS[entry.category]}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 max-w-md">
                      <p className="line-clamp-2">{entry.specsSummary || '—'}</p>
                      {(() => {
                        const safeDsUrl = safeExternalUrl(entry.datasheetUrl);
                        return safeDsUrl ? (
                          <a
                            href={safeDsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-faetec-700 hover:underline font-medium mt-1"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Abrir datasheet</span>
                          </a>
                        ) : null;
                      })()}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <p className="text-xs font-semibold text-slate-800">
                        {entry.sourceType === 'admin_manual' ? 'Admin' : 'Datasheet IA'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {formatDateBR(entry.updatedAt)}
                      </p>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {entry.active ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-green-700">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Ativo
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
                          <XCircle className="w-3.5 h-3.5" /> Inativo
                        </span>
                      )}
                    </td>
                    {isStaff && (
                      <td className="px-4 py-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(entry)}
                            title="Editar modelo"
                            className="p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(entry)}
                            title={entry.active ? 'Desativar modelo' : 'Reativar modelo'}
                            className="p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Power
                              className={`w-3.5 h-3.5 ${
                                entry.active ? 'text-amber-600' : 'text-green-700'
                              }`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(entry)}
                            title="Excluir modelo"
                            className="p-2 rounded-lg border border-slate-200 text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Add / Edit Modal */}
      {modalOpen && isStaff && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {form.id ? 'Editar modelo autorizado' : 'Adicionar modelo autorizado'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-sm">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="model-mfr" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Fabricante / Marca
                  </label>
                  <input
                    id="model-mfr"
                    type="text"
                    maxLength={100}
                    value={form.manufacturer}
                    onChange={(e) => setForm((p) => ({ ...p, manufacturer: e.target.value }))}
                    placeholder="Ex.: Dell, Lenovo, Samsung"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:border-faetec-700"
                  />
                </div>
                <div>
                  <label htmlFor="model-cat" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Categoria
                  </label>
                  <select
                    id="model-cat"
                    value={form.category}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        category: e.target.value as 'notebook' | 'desktop' | 'tablet',
                      }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm focus:outline-none focus:border-faetec-700"
                  >
                    <option value="notebook">Notebook</option>
                    <option value="desktop">Desktop</option>
                    <option value="tablet">Tablet</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="model-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Modelo / Part Number
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="model-name"
                    type="text"
                    maxLength={160}
                    value={form.model}
                    onChange={(e) => setForm((p) => ({ ...p, model: e.target.value }))}
                    placeholder="Ex.: Inspiron 15 3520 i5 16GB 512GB"
                    className="flex-1 min-w-[200px] h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono focus:outline-none focus:border-faetec-700"
                  />
                  <button
                    type="button"
                    disabled={researching || !form.manufacturer.trim() || !form.model.trim()}
                    onClick={() => void handleResearchDatasheet()}
                    className="inline-flex items-center gap-2 px-3.5 h-10 border border-faetec-700 text-faetec-700 text-xs font-semibold rounded-lg hover:bg-faetec-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {researching ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Globe className="w-4 h-4" />
                    )}
                    <span>{researching ? 'Pesquisando...' : 'Pesquisar datasheet'}</span>
                  </button>
                </div>
              </div>

              {researchFeedback && (
                <div
                  className={`p-3.5 rounded-lg border text-xs space-y-1.5 ${
                    researchFeedback.compliant
                      ? 'bg-green-50 border-green-200 text-green-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <p className="font-semibold flex items-center gap-1.5">
                    {researchFeedback.compliant ? (
                      <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    <span>
                      {researchFeedback.compliant
                        ? 'Atende às especificações do Anexo Único (Decreto nº 50.585/2026)'
                        : 'Atenção: não houve confirmação integral de conformidade no datasheet'}
                    </span>
                  </p>
                  {researchFeedback.issues.length > 0 && (
                    <ul className="list-disc pl-5 space-y-0.5">
                      {researchFeedback.issues.map((iss, idx) => (
                        <li key={idx}>{iss}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="model-specs" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Resumo das especificações técnicas
                </label>
                <textarea
                  id="model-specs"
                  rows={4}
                  maxLength={950}
                  value={form.specsSummary}
                  onChange={(e) => setForm((p) => ({ ...p, specsSummary: e.target.value }))}
                  placeholder="Ex.: Intel Core i5-1235U, 16 GB RAM, SSD 512 GB, tela 15.6 Full HD, Wi-Fi ac, BT 5.0, HDMI/USB-C, teclado ABNT2, Windows 11, garantia 12 meses."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs leading-relaxed focus:outline-none focus:border-faetec-700"
                />
              </div>

              <div>
                <label htmlFor="model-url" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Link do datasheet / página oficial (opcional)
                </label>
                <input
                  id="model-url"
                  type="url"
                  maxLength={500}
                  value={form.datasheetUrl}
                  onChange={(e) => setForm((p) => ({ ...p, datasheetUrl: e.target.value }))}
                  placeholder="https://..."
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-xs font-mono focus:outline-none focus:border-faetec-700"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm((p) => ({ ...p, active: e.target.checked }))}
                  className="w-4 h-4 accent-faetec-700"
                />
                <span>Ativo para aprovação automática na leitura de NF-e</span>
              </label>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                disabled={saving}
                className="px-4 py-2 border border-slate-300 bg-white text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving || !form.manufacturer.trim() || !form.model.trim()}
                onClick={() => void handleSave()}
                className="px-4 py-2 bg-faetec-700 text-white text-xs font-semibold rounded-lg hover:bg-faetec-800 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Salvando...' : 'Salvar modelo'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Remover modelo autorizado</h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 text-sm text-slate-700 space-y-2">
              <p>
                Confirma a remoção de{' '}
                <strong>
                  {deleteTarget.manufacturer} {deleteTarget.model}
                </strong>{' '}
                da lista de equipamentos autorizados?
              </p>
              <p className="text-xs text-slate-500">
                Novas notas fiscais desse modelo deixarão de receber aprovação automática e voltarão a passar pela pesquisa de datasheet.
              </p>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="px-4 py-2 border border-slate-300 bg-white text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 bg-red-600 text-white text-xs font-semibold rounded-lg hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {deleting ? 'Removendo...' : 'Remover'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
