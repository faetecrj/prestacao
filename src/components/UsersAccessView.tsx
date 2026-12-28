import { useState, useMemo } from 'react';
import { Search, Shield, Mail, Lock, RefreshCw } from 'lucide-react';
import {
  PERMANENT_ADMIN_EMAIL,
  ROLE_LABELS,
  STATUS_LABELS,
  formatDateTimeBR,
  type AccessLog,
  type UserProfile,
  type UserRole,
} from '../types';
import { updateUserRole } from '../lib/firestoreService';

interface Props {
  actor: UserProfile;
  users: UserProfile[];
  accessLogs: AccessLog[];
  onRefreshAccessLogs: () => void;
  onRequestPendingEmail: (target: UserProfile) => void;
  onNotifyToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function UsersAccessView({
  actor,
  users,
  accessLogs,
  onRefreshAccessLogs,
  onRequestPendingEmail,
  onNotifyToast,
}: Props) {
  const [tab, setTab] = useState<'users' | 'access'>('users');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);

  const isAdminMaster = actor.role === 'admin_master';

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.domainUnit.toLowerCase().includes(q)
      );
    });
  }, [users, roleFilter, search]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return accessLogs;
    return accessLogs.filter(
      (l) =>
        l.displayName.toLowerCase().includes(q) ||
        l.email.toLowerCase().includes(q) ||
        l.domainUnit.toLowerCase().includes(q)
    );
  }, [accessLogs, search]);

  const handleRoleChange = async (target: UserProfile, nextRole: UserRole) => {
    if (!isAdminMaster) {
      onNotifyToast('Apenas Admin Master pode alterar permissões.', 'error');
      return;
    }
    setUpdatingUid(target.uid);
    try {
      await updateUserRole(actor, target, nextRole);
      onNotifyToast(
        `Nível de acesso de ${target.displayName} atualizado para ${ROLE_LABELS[nextRole]}.`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao atualizar permissão.';
      onNotifyToast(msg, 'error');
    } finally {
      setUpdatingUid(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Usuários e Relatórios de Acesso</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Servidores auto-cadastrados exclusivamente pelo domínio *.faetec.rj.gov.br.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'users'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Servidores e Permissões ({users.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('access');
              onRefreshAccessLogs();
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'access'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Relatório de Acessos ({accessLogs.length})
          </button>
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
            placeholder="Filtrar por nome, e-mail ou unidade..."
            className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-faetec-700"
          />
        </div>

        {tab === 'users' && (
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
            className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-700 focus:outline-none focus:border-faetec-700"
          >
            <option value="all">Todos os níveis</option>
            <option value="admin_master">Admin Master</option>
            <option value="analista">Analista</option>
            <option value="servidor">Servidor</option>
          </select>
        )}

        {tab === 'access' && (
          <button
            type="button"
            onClick={onRefreshAccessLogs}
            className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Atualizar</span>
          </button>
        )}
      </div>

      {/* Users Table */}
      {tab === 'users' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {!isAdminMaster && (
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 text-xs text-slate-600 flex items-center gap-2">
              <Shield className="w-4 h-4 text-faetec-700 shrink-0" />
              <span>Somente usuários com perfil Admin Master podem alterar permissões de acesso.</span>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Servidor</th>
                  <th className="text-left px-4 py-3 font-semibold">Unidade</th>
                  <th className="text-left px-4 py-3 font-semibold">Prestação</th>
                  <th className="text-left px-4 py-3 font-semibold">Último acesso</th>
                  <th className="text-right px-4 py-3 font-semibold">Logins</th>
                  <th className="text-left px-4 py-3 font-semibold">Nível de permissão</th>
                  <th className="text-right px-4 py-3 font-semibold">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map((u) => {
                  const isPermanent =
                    u.email.toLowerCase() === PERMANENT_ADMIN_EMAIL.toLowerCase();
                  return (
                    <tr key={u.uid} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900 leading-tight">{u.displayName}</p>
                        <p className="text-xs text-slate-500 mt-0.5">{u.email}</p>
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-700">{u.domainUnit}</td>
                      <td className="px-4 py-3 text-xs font-medium text-slate-700 whitespace-nowrap">
                        {STATUS_LABELS[u.submissionStatus]}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatDateTimeBR(u.lastLoginAt)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-700">
                        {u.loginCount || 0}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {isPermanent ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-faetec-700">
                            <Lock className="w-3.5 h-3.5" /> Admin Master (Permanente)
                          </span>
                        ) : isAdminMaster ? (
                          <select
                            value={u.role}
                            disabled={updatingUid === u.uid}
                            onChange={(e) => void handleRoleChange(u, e.target.value as UserRole)}
                            className="h-8 px-2 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-faetec-700"
                          >
                            <option value="servidor">Servidor</option>
                            <option value="analista">Analista</option>
                            <option value="admin_master">Admin Master</option>
                          </select>
                        ) : (
                          <span className="text-xs font-medium text-slate-700">
                            {ROLE_LABELS[u.role]}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {(u.submissionStatus === 'nao_enviado' ||
                          u.submissionStatus === 'pendente') && (
                          <button
                            type="button"
                            onClick={() => onRequestPendingEmail(u)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <Mail className="w-3.5 h-3.5 text-faetec-700" />
                            <span>Cobrar envio</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                      Nenhum usuário encontrado.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        /* Access Logs Table */
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Data / Hora</th>
                  <th className="text-left px-4 py-3 font-semibold">Servidor</th>
                  <th className="text-left px-4 py-3 font-semibold">E-mail</th>
                  <th className="text-left px-4 py-3 font-semibold">Unidade</th>
                  <th className="text-left px-4 py-3 font-semibold">Perfil</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                      {formatDateTimeBR(log.accessedAt)}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{log.displayName}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">{log.email}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{log.domainUnit}</td>
                    <td className="px-4 py-2.5 text-xs font-medium text-slate-700">
                      {ROLE_LABELS[log.role]}
                    </td>
                  </tr>
                ))}
                {filteredLogs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-500">
                      Nenhum registro de acesso encontrado.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
