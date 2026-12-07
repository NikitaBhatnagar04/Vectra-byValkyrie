import React from 'react';
import {
  Building2,
  CheckSquare,
  ClipboardList,
  Compass,
  FileBarChart2,
  LayoutDashboard,
  LogOut,
  MapPin,
  SearchCode,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import type { SessionUser } from '../types/vectra';

export type NavTab =
  | 'overview'
  | 'workspace'
  | 'workbench'
  | 'network'
  | 'orchestration'
  | 'validation'
  | 'stores'
  | 'employees'
  | 'reports'
  | 'audit';

interface SidebarProps {
  user: SessionUser;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  pendingApprovalCount: number;
  selectedVehicleId: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSignOut: () => void;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  sublabel: string;
  managerOnly?: boolean;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'overview',
    label: 'Dashboard',
    sublabel: 'Fleet & operational summary',
    icon: LayoutDashboard,
  },
  {
    id: 'workspace',
    label: 'Recovery Workspace',
    sublabel: 'Cases, diagnosis & plans',
    icon: ClipboardList,
  },
  {
    id: 'workbench',
    label: 'Vehicle Analysis',
    sublabel: 'Diagnosis, evidence & plan',
    icon: SearchCode,
  },
  {
    id: 'network',
    label: 'Store Matching',
    sublabel: 'Demand & parts routing',
    icon: MapPin,
  },
  {
    id: 'orchestration',
    label: 'Tasks & Approvals',
    sublabel: 'Queue, actions & timeline',
    icon: CheckSquare,
  },
  {
    id: 'validation',
    label: 'Model Testing',
    sublabel: 'Scenarios & model accuracy',
    managerOnly: true,
    icon: SlidersHorizontal,
  },
  {
    id: 'stores',
    label: 'Manage Stores',
    sublabel: 'Branches, bays & staff',
    managerOnly: true,
    icon: Building2,
  },
  {
    id: 'employees',
    label: 'Manage Employees',
    sublabel: 'Invites, roles & access',
    managerOnly: true,
    icon: Users,
  },
  {
    id: 'reports',
    label: 'Reports',
    sublabel: 'PDF & CSV exports',
    managerOnly: true,
    icon: FileBarChart2,
  },
  {
    id: 'audit',
    label: 'Audit Log',
    sublabel: 'Full change & access history',
    managerOnly: true,
    icon: ShieldAlert,
  },
];

export function Sidebar({
  user,
  activeTab,
  onSelectTab,
  pendingApprovalCount,
  selectedVehicleId,
  mobileOpen,
  onCloseMobile,
  onSignOut,
}: SidebarProps) {
  const visibleItems = NAV_ITEMS.filter(
    (item) => !item.managerOnly || user.role === 'MANAGER'
  );

  const content = (
    <aside className="flex h-full w-64 flex-col bg-[#0B1742] text-slate-100 select-none">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EA580C] text-white">
            <Compass className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <div className="font-display text-lg font-extrabold tracking-tight text-white">
              VECTRA
            </div>
            <p className="text-[11px] text-sky-200/75 truncate max-w-[140px]">
              {user.organizationName}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="rounded-md p-1.5 text-sky-200 hover:bg-white/10 lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav
        className="flex-1 space-y-1 overflow-y-auto px-3 py-4"
        aria-label="Primary Workspace Navigation"
      >
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              className={`group flex w-full items-start gap-3 rounded-xl px-3.5 py-2.5 text-left transition-all duration-150 ${
                isActive
                  ? 'bg-[#EA580C] text-white shadow-sm'
                  : 'text-sky-100/85 hover:bg-white/8 hover:text-white'
              }`}
            >
              <Icon
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  isActive ? 'text-white' : 'text-amber-300 group-hover:text-amber-200'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold whitespace-nowrap truncate">
                    {item.label}
                  </span>
                  {item.id === 'orchestration' && pendingApprovalCount > 0 && (
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        isActive ? 'text-white' : 'text-amber-300'
                      }`}
                    >
                      {pendingApprovalCount}
                    </span>
                  )}
                  {item.id === 'workbench' && selectedVehicleId && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        isActive ? 'text-orange-100' : 'text-sky-200/70'
                      }`}
                    >
                      {selectedVehicleId}
                    </span>
                  )}
                </div>
                <p
                  className={`mt-0.5 text-[11px] truncate ${
                    isActive ? 'text-orange-50/90' : 'text-sky-200/60'
                  }`}
                >
                  {item.sublabel}
                </p>
              </div>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-white/10 px-4 py-4 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold text-white truncate">{user.name}</div>
            <div className="mt-0.5 text-[11px] text-amber-300 font-semibold">
              {user.role === 'MANAGER'
                ? 'Organisation Manager'
                : `Employee · ${user.assignedStoreIds.length} ${
                    user.assignedStoreIds.length === 1 ? 'Store' : 'Stores'
                  }`}
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out of VECTRA"
            className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-white/20 shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" />
            Out
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block lg:shrink-0">{content}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/55"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
