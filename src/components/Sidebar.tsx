import {
  LayoutDashboard,
  FileUp,
  AlertOctagon,
  ClipboardList,
  Users,
  History,
  Settings,
  BookOpen,
  LogOut,
  X,
  PackageCheck,
} from 'lucide-react';
import { ROLE_LABELS, type UserProfile } from '../types';

export type NavTab =
  | 'minha-prestacao'
  | 'modelos'
  | 'dashboard'
  | 'irregulares'
  | 'processos'
  | 'usuarios'
  | 'auditoria'
  | 'configuracoes';

interface Props {
  user: UserProfile;
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  onOpenDecree: () => void;
  onLogout: () => void;
  irregularCount: number;
  unreadNotifCount: number;
  authorizedModelCount?: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  user,
  activeTab,
  onSelect,
  onOpenDecree,
  onLogout,
  irregularCount,
  unreadNotifCount,
  authorizedModelCount,
  mobileOpen,
  onCloseMobile,
}: Props) {
  const isStaff = user.role === 'admin_master' || user.role === 'analista';
  const isAdminMaster = user.role === 'admin_master';

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
    visible: boolean;
  }> = [
    {
      id: 'dashboard',
      label: 'Painel Gerencial',
      icon: LayoutDashboard,
      visible: isStaff,
    },
    {
      id: 'minha-prestacao',
      label: 'Minha Prestação',
      icon: FileUp,
      count: unreadNotifCount > 0 ? unreadNotifCount : undefined,
      visible: true,
    },
    {
      id: 'modelos',
      label: 'Modelos Autorizados',
      icon: PackageCheck,
      count: authorizedModelCount && authorizedModelCount > 0 ? authorizedModelCount : undefined,
      visible: true,
    },
    {
      id: 'irregulares',
      label: 'Irregulares',
      icon: AlertOctagon,
      count: irregularCount > 0 ? irregularCount : undefined,
      visible: isStaff,
    },
    {
      id: 'processos',
      label: 'Todos os Processos',
      icon: ClipboardList,
      visible: isStaff,
    },
    {
      id: 'usuarios',
      label: 'Usuários e Acessos',
      icon: Users,
      visible: isStaff,
    },
    {
      id: 'auditoria',
      label: 'Auditoria',
      icon: History,
      visible: isStaff,
    },
    {
      id: 'configuracoes',
      label: 'Configurações',
      icon: Settings,
      visible: isAdminMaster,
    },
  ];

  const content = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-64 select-none">
      {/* Brand Header */}
      <div className="h-16 px-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/assets/aistudio/Faetec-2021_00088532_0_7cafa2af.jpg"
            alt="FAETEC"
            className="w-28 h-8 object-cover object-center mix-blend-multiply shrink-0"
          />
          <span className="h-5 w-px bg-slate-200 shrink-0" aria-hidden="true" />
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 leading-tight truncate">
            Cota Tech
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fechar menu"
          className="lg:hidden p-1.5 rounded-md text-slate-500 hover:bg-slate-100 cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {navItems
          .filter((item) => item.visible)
          .map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelect(item.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-faetec-50 text-faetec-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.count !== undefined && (
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      item.id === 'irregulares' ? 'text-red-700' : 'text-faetec-700'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}

        <div className="pt-4 mt-4 border-t border-slate-200">
          <button
            type="button"
            onClick={() => {
              onOpenDecree();
              onCloseMobile();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap cursor-pointer"
          >
            <BookOpen className="w-4 h-4 shrink-0" />
            <span>Regras do Decreto</span>
          </button>
        </div>
      </nav>

      {/* Account Footer */}
      <div className="p-4 border-t border-slate-200 shrink-0">
        <div className="flex items-center gap-3 mb-3 min-w-0">
          {user.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-faetec-100 text-faetec-800 flex items-center justify-center font-semibold text-xs shrink-0">
              {user.displayName.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-slate-900 truncate">{user.displayName}</p>
            <p className="text-xs text-slate-500 truncate">
              {ROLE_LABELS[user.role]} · {user.domainUnit}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sair</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">{content}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
