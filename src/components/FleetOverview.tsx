import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownUp,
  ArrowRight,
  Building2,
  Car,
  CheckCircle2,
  FileBarChart2,
  FileSpreadsheet,
  LayoutGrid,
  List,
  Search,
  UserPlus,
} from 'lucide-react';
import {
  buildKaplanMeierCurve,
  formatINR,
  getRecommendedStrategy,
} from '../engine/decisionEngine';
import type { NavTab } from './Sidebar';
import type {
  RiskTier,
  StoreBranch,
  UserAccount,
  VehicleRecord,
} from '../types/vectra';
import {
  ApprovalStatusLabel,
  HelpHint,
  RiskStatus,
  VehicleImage,
} from './ui/VectraUI';

interface FleetOverviewProps {
  fleet: VehicleRecord[];
  branches: StoreBranch[];
  employees: UserAccount[];
  authToken: string | null;
  selectedVehicleId: string;
  onSelectVehicle: (vehicleId: string) => void;
  onNavigateTab: (tab: NavTab) => void;
  onOpenQuickAddVehicle: () => void;
  onOpenQuickImportCsv: () => void;
}

type SortKey = 'default' | 'daysHeld' | 'predictedDays' | 'uplift';

export function FleetOverview({
  fleet,
  branches,
  employees,
  authToken,
  selectedVehicleId,
  onSelectVehicle,
  onNavigateTab,
  onOpenQuickAddVehicle,
  onOpenQuickImportCsv,
}: FleetOverviewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [storeFilter, setStoreFilter] = useState<string>('ALL');
  const [riskFilter, setRiskFilter] = useState<'ALL' | RiskTier>('ALL');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [sortKey, setSortKey] = useState<SortKey>('default');
  const [sortDesc, setSortDesc] = useState(true);
  const [visibleSeries, setVisibleSeries] = useState<Record<string, boolean>>({
    storeA: true,
    storeB: true,
    storeC: true,
    storeD: true,
    fleetBenchmark: false,
  });

  const survivalData = useMemo(() => buildKaplanMeierCurve(fleet), [fleet]);

  const summary = useMemo(() => {
    const criticalCount = fleet.filter((v) => v.riskTier === 'Critical').length;
    const atRiskCount = fleet.filter((v) => v.riskTier === 'At Risk').length;
    const nominalCount = fleet.filter((v) => v.riskTier === 'Nominal').length;
    const agedFleet = fleet.filter((v) => v.riskTier !== 'Nominal');
    const trappedCapital = agedFleet.reduce((sum, v) => sum + v.listPrice, 0);

    let totalPotentialUplift = 0;
    let realisedRecovery = 0;
    for (const v of fleet) {
      const rec = getRecommendedStrategy(v);
      const gain = Math.max(0, rec.benefitVsDoNothing);
      totalPotentialUplift += gain;
      if (v.approvalStatus === 'Approved') {
        realisedRecovery += gain;
      }
    }

    const pendingApprovals = fleet.filter(
      (v) =>
        v.approvalStatus === 'Pending Approval' ||
        v.approvalStatus === 'Reassessment Required'
    );

    // Exact 5-stage recovery pipeline counts
    const identifiedCount = fleet.filter((v) => v.riskTier !== 'Nominal').length;
    const diagnosedCount = fleet.filter(
      (v) => v.riskTier !== 'Nominal' && v.blockers.length > 0
    ).length;
    const recommendedCount = fleet.filter(
      (v) => v.riskTier !== 'Nominal' && getRecommendedStrategy(v).key !== 'hold'
    ).length;
    const awaitingApprovalCount = pendingApprovals.length;
    const executingCount = fleet.filter(
      (v) =>
        v.approvalStatus === 'Approved' &&
        v.tasks.some((t) => t.status !== 'Completed')
    ).length;

    const priorityOpportunities = [...agedFleet]
      .sort(
        (a, b) =>
          getRecommendedStrategy(b).benefitVsDoNothing -
          getRecommendedStrategy(a).benefitVsDoNothing
      )
      .slice(0, 3);

    const recentActivity = fleet
      .flatMap((v) =>
        v.events.map((ev) => ({
          vehicleId: v.id,
          modelName: v.modelName,
          ...ev,
        }))
      )
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, 5);

    const allTasks = fleet.flatMap((v) => v.tasks);
    const completedTasks = allTasks.filter((t) => t.status === 'Completed').length;

    return {
      criticalCount,
      atRiskCount,
      nominalCount,
      agedCount: agedFleet.length,
      trappedCapital,
      totalPotentialUplift,
      realisedRecovery,
      pendingApprovals,
      pipeline: [
        { stage: 'Identified', count: identifiedCount, note: 'Ageing / slow stock' },
        { stage: 'Diagnosed', count: diagnosedCount, note: 'Blockers attributed' },
        { stage: 'Recommended', count: recommendedCount, note: 'Best plan ranked' },
        { stage: 'Awaiting Approval', count: awaitingApprovalCount, note: 'Manager review' },
        { stage: 'Executing', count: executingCount, note: 'Active tasks running' },
      ],
      priorityOpportunities,
      recentActivity,
      totalTasks: allTasks.length,
      completedTasks,
    };
  }, [fleet]);

  const storeBreakdown = useMemo(() => {
    return branches.map((b) => {
      const vehicles = fleet.filter((v) => v.storeId === b.id);
      const uplift = vehicles.reduce(
        (s, v) => s + Math.max(0, getRecommendedStrategy(v).benefitVsDoNothing),
        0
      );
      return {
        ...b,
        vehicleCount: vehicles.length,
        uplift,
      };
    });
  }, [branches, fleet]);

  const filteredFleet = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = fleet.filter((v) => {
      if (storeFilter !== 'ALL' && v.storeId !== storeFilter) return false;
      if (riskFilter !== 'ALL' && v.riskTier !== riskFilter) return false;
      if (!q) return true;
      return (
        v.id.toLowerCase().includes(q) ||
        v.modelName.toLowerCase().includes(q) ||
        v.storeName.toLowerCase().includes(q) ||
        v.vin.toLowerCase().includes(q)
      );
    });

    if (sortKey === 'default') return list;

    return [...list].sort((a, b) => {
      let diff = 0;
      if (sortKey === 'daysHeld') {
        diff = a.daysInInventory - b.daysInInventory;
      } else if (sortKey === 'predictedDays') {
        diff = a.predictedMedianDays - b.predictedMedianDays;
      } else if (sortKey === 'uplift') {
        diff =
          getRecommendedStrategy(a).benefitVsDoNothing -
          getRecommendedStrategy(b).benefitVsDoNothing;
      }
      return sortDesc ? -diff : diff;
    });
  }, [fleet, searchQuery, storeFilter, riskFilter, sortKey, sortDesc]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDesc((d) => !d);
    } else {
      setSortKey(key);
      setSortDesc(true);
    }
  };

  const resetFilters = () => {
    setSearchQuery('');
    setStoreFilter('ALL');
    setRiskFilter('ALL');
    setSortKey('default');
  };

  const toggleSeries = (key: string) => {
    setVisibleSeries((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const totalCount = Math.max(1, fleet.length);
  const topSpotlight = summary.priorityOpportunities[0] ?? fleet[0];

  return (
    <div className="vectra-enter space-y-8">
      {/* Striking Welcome Hero Banner + Quick Organisation Actions */}
      <section className="overflow-hidden rounded-2xl bg-[#0B1742] text-white">
        <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
          <div className="flex flex-col justify-between p-6 sm:p-8 lg:col-span-7">
            <div>
              <p className="text-xs font-semibold text-amber-300">
                Organisation Fleet Command · {branches.length} Branches ·{' '}
                {employees.filter((e) => e.status === 'Active').length} Active Team Members
              </p>
              <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl text-balance">
                Move inventory. Unlock value.
              </h1>
              <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-sky-100/85">
                Your fleet intelligence overview. Discover what needs attention and where recovery opportunities exist.
              </p>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => onNavigateTab('workspace')}
                className="inline-flex items-center gap-2 rounded-lg bg-[#EA580C] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#DC4E07] whitespace-nowrap"
              >
                Open Recovery Workspace
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onOpenQuickAddVehicle}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/12 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-white/20 whitespace-nowrap"
              >
                <Car className="h-3.5 w-3.5 text-amber-300" />
                Add Vehicle
              </button>
              <button
                type="button"
                onClick={onOpenQuickImportCsv}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/12 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-white/20 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-amber-300" />
                Import CSV
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('stores')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/12 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-white/20 whitespace-nowrap"
              >
                <Building2 className="h-3.5 w-3.5 text-sky-200" />
                Add Store
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('employees')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/12 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-white/20 whitespace-nowrap"
              >
                <UserPlus className="h-3.5 w-3.5 text-sky-200" />
                Add Employee
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('reports')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/12 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-white/20 whitespace-nowrap"
              >
                <FileBarChart2 className="h-3.5 w-3.5 text-emerald-300" />
                Generate Report
              </button>
            </div>
          </div>

          {topSpotlight && (
            <div className="relative min-h-[220px] lg:col-span-5">
              <VehicleImage
                vehicleId={topSpotlight.id}
                modelName={topSpotlight.modelName}
                imageUrl={topSpotlight.imageUrl}
                authToken={authToken}
                priority
                className="h-full w-full"
              />
              <div
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B1742]/85 via-transparent to-transparent lg:bg-gradient-to-r lg:from-[#0B1742]/80 lg:via-transparent lg:to-transparent"
                aria-hidden="true"
              />
              <div className="absolute bottom-4 left-4 right-4 flex items-end justify-between text-xs text-white">
                <div>
                  <div className="font-mono font-semibold text-amber-300">
                    Top Priority · {topSpotlight.id}
                  </div>
                  <div className="text-sm font-bold">
                    {topSpotlight.year} {topSpotlight.modelName}
                  </div>
                </div>
                <span className="font-mono font-bold text-emerald-300 tabular-nums">
                  {formatINR(getRecommendedStrategy(topSpotlight).benefitVsDoNothing, true)}
                </span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 4 Compact Fleet Summary Cards */}
      <section aria-label="Fleet Summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center text-xs font-medium text-slate-500">
            Total Vehicles
            <HelpHint
              label="Total Vehicles"
              text="Active monitored inventory across all branches in your organisation."
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#0B1742] tabular-nums">
            {fleet.length}
          </div>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            Across {branches.length} stores ({branches.filter((b) => (b.status ?? 'Active') === 'Active').length} active)
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center text-xs font-medium text-slate-500">
            Vehicles Requiring Attention
            <HelpHint
              label="Requiring Attention"
              text="Vehicles flagged as Needs Action (At Risk) or Urgent Attention (Critical) due to lot age or blockers."
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#EA580C] tabular-nums">
            {summary.agedCount}
          </div>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            {formatINR(summary.trappedCapital)} capital tied up ({summary.criticalCount} critical)
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center text-xs font-medium text-slate-500">
            Potential Recovery Value
            <HelpHint
              label="Potential Recovery Value"
              text="Total net uplift across the fleet vs holding, alongside already-approved realised recovery."
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {formatINR(summary.totalPotentialUplift, true)}
          </div>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            {formatINR(summary.realisedRecovery)} authorised so far
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center text-xs font-medium text-slate-500">
            Pending Approvals
            <HelpHint
              label="Pending Approvals"
              text="Recovery cases waiting for a General Manager approval decision before execution starts."
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#1D4ED8] tabular-nums">
            {summary.pendingApprovals.length}
          </div>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            {summary.completedTasks}/{summary.totalTasks} team execution tasks completed
          </p>
        </div>
      </section>

      {/* Priority Recovery Opportunities */}
      <section className="space-y-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-bold text-[#0B1742]">
              Priority Recovery Opportunities
            </h2>
            <p className="text-xs text-slate-500">
              Highest-value recovery actions ranked by estimated financial benefit over waiting.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('orchestration')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap"
          >
            Go to Tasks &amp; Approvals
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {summary.priorityOpportunities.map((vehicle) => {
            const rec = getRecommendedStrategy(vehicle);
            return (
              <article
                key={vehicle.id}
                className="flex flex-col justify-between overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors hover:border-[#1D4ED8]"
              >
                <div>
                  <div className="relative aspect-[16/9] w-full bg-slate-100">
                    <VehicleImage
                      vehicleId={vehicle.id}
                      modelName={vehicle.modelName}
                      imageUrl={vehicle.imageUrl}
                      authToken={authToken}
                      className="h-full w-full"
                    />
                    <div
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/75 via-transparent to-transparent"
                      aria-hidden="true"
                    />
                    <div className="absolute bottom-3 left-3.5 right-3.5 flex items-end justify-between text-white">
                      <div>
                        <div className="font-mono text-[11px] font-semibold text-amber-300">
                          {vehicle.id} · {vehicle.storeName}
                        </div>
                        <div className="text-sm font-bold">
                          {vehicle.year} {vehicle.modelName}
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold tabular-nums">
                        {vehicle.daysInInventory}d old
                      </span>
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="flex items-center justify-between gap-2">
                      <RiskStatus tier={vehicle.riskTier} />
                      <span className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
                        {formatINR(rec.benefitVsDoNothing, true)} uplift
                      </span>
                    </div>

                    <div className="mt-2.5 text-xs font-semibold text-[#0B1742]">
                      Key problem:{' '}
                      <span className="font-normal text-slate-600">
                        {vehicle.blockers[0]?.factor ?? 'Aged stock holding burn'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs">
                  <span className="font-semibold text-[#1D4ED8]">{rec.label}</span>
                  <button
                    type="button"
                    onClick={() => onSelectVehicle(vehicle.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0B1742] px-3 py-1.5 font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap"
                  >
                    Investigate Vehicle
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Inventory Health Distribution + 5-Stage Recovery Pipeline */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[#0B1742]">
                Inventory Health Distribution
              </h2>
              <p className="text-xs text-slate-500">
                Healthy vs at-risk vs critical stock across the network.
              </p>
            </div>
            {riskFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setRiskFilter('ALL')}
                className="text-xs font-semibold text-[#1D4ED8] hover:underline"
              >
                Reset Filter
              </button>
            )}
          </div>

          <div
            className="mt-5 flex h-4 w-full overflow-hidden rounded-lg bg-slate-100"
            role="img"
            aria-label={`Healthy ${summary.nominalCount}, At Risk ${summary.atRiskCount}, Critical ${summary.criticalCount}`}
          >
            <button
              type="button"
              title="Healthy vehicles"
              onClick={() => setRiskFilter(riskFilter === 'Nominal' ? 'ALL' : 'Nominal')}
              style={{ width: `${(summary.nominalCount / totalCount) * 100}%` }}
              className="bg-emerald-600 transition-opacity hover:opacity-85"
            />
            <button
              type="button"
              title="At-Risk vehicles"
              onClick={() => setRiskFilter(riskFilter === 'At Risk' ? 'ALL' : 'At Risk')}
              style={{ width: `${(summary.atRiskCount / totalCount) * 100}%` }}
              className="bg-[#EA580C] transition-opacity hover:opacity-85"
            />
            <button
              type="button"
              title="Critical vehicles"
              onClick={() => setRiskFilter(riskFilter === 'Critical' ? 'ALL' : 'Critical')}
              style={{ width: `${(summary.criticalCount / totalCount) * 100}%` }}
              className="bg-red-600 transition-opacity hover:opacity-85"
            />
          </div>

          <div className="mt-5 divide-y divide-slate-100 text-xs">
            {[
              {
                tier: 'Nominal' as RiskTier,
                label: 'Healthy (On track)',
                count: summary.nominalCount,
                color: 'bg-emerald-600',
              },
              {
                tier: 'At Risk' as RiskTier,
                label: 'At-Risk (Slowing velocity)',
                count: summary.atRiskCount,
                color: 'bg-[#EA580C]',
              },
              {
                tier: 'Critical' as RiskTier,
                label: 'Critical (Urgent action needed)',
                count: summary.criticalCount,
                color: 'bg-red-600',
              },
            ].map((row) => (
              <button
                key={row.tier}
                type="button"
                onClick={() => setRiskFilter(riskFilter === row.tier ? 'ALL' : row.tier)}
                className="flex w-full items-center justify-between py-2.5 text-left hover:bg-slate-50"
              >
                <span className="flex items-center gap-2 text-slate-700">
                  <span className={`h-2.5 w-2.5 rounded-xs ${row.color}`} />
                  {row.label}
                </span>
                <span className="font-mono font-bold text-[#0B1742] tabular-nums">
                  {row.count} ({Math.round((row.count / totalCount) * 100)}%)
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* 5-Stage Recovery Pipeline */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
          <h2 className="text-base font-bold text-[#0B1742]">Recovery Pipeline</h2>
          <p className="text-xs text-slate-500">
            Live case progression from automated flagging through manager approval and team execution.
          </p>

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {summary.pipeline.map((st, idx) => (
              <div
                key={st.stage}
                className={`rounded-xl p-3.5 ${
                  idx === 3
                    ? 'bg-orange-50'
                    : idx === 4
                      ? 'bg-emerald-50'
                      : 'bg-slate-50'
                }`}
              >
                <div className="text-[11px] font-semibold text-slate-600">{st.stage}</div>
                <div className="mt-1.5 font-mono text-2xl font-bold text-[#0B1742] tabular-nums">
                  {st.count}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">{st.note}</div>
              </div>
            ))}
          </div>

          {/* Store-Wise Performance Summary */}
          <div className="mt-5 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between text-xs font-bold text-[#0B1742]">
              <span>Store-Wise Recovery Exposure</span>
              <button
                type="button"
                onClick={() => onNavigateTab('stores')}
                className="font-semibold text-[#1D4ED8] hover:underline"
              >
                Manage Stores
              </button>
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
              {storeBreakdown.map((st) => (
                <div key={st.id} className="rounded-lg border border-slate-100 bg-slate-50/60 p-2.5">
                  <div className="font-semibold text-slate-900 truncate">
                    {st.name.split(' — ')[0]}
                  </div>
                  <div className="mt-0.5 text-slate-500 tabular-nums">
                    {st.vehicleCount} cars · {st.activeAgedUnits} aged
                  </div>
                  <div className="mt-1 font-mono font-bold text-emerald-700 tabular-nums">
                    {formatINR(st.uplift, true)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Recent Activity & Next Actions */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#0B1742]">Recent Organisation Activity</h2>
            <button
              type="button"
              onClick={() => onNavigateTab('audit')}
              className="text-xs font-semibold text-[#1D4ED8] hover:underline"
            >
              View Audit Log
            </button>
          </div>
          <div className="mt-4 divide-y divide-slate-100 text-xs">
            {summary.recentActivity.map((ev) => (
              <div key={ev.id} className="py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500">
                  <span className="font-mono font-semibold text-[#0B1742]">
                    {ev.vehicleId} · {ev.eventType}
                  </span>
                  <span className="font-mono">{ev.timestamp}</span>
                </div>
                <p className="mt-0.5 text-slate-700">{ev.summary}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#0B1742]">Clear Next Actions</h2>
            <button
              type="button"
              onClick={() => onNavigateTab('orchestration')}
              className="text-xs font-semibold text-[#1D4ED8] hover:underline"
            >
              Open Queue
            </button>
          </div>
          {summary.pendingApprovals.length === 0 ? (
            <div className="mt-5 flex items-center gap-2 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
              All recovery plans are approved and active.
            </div>
          ) : (
            <div className="mt-4 divide-y divide-slate-100 text-xs">
              {summary.pendingApprovals.map((v) => {
                const rec = getRecommendedStrategy(v);
                return (
                  <div
                    key={v.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                  >
                    <div>
                      <div className="font-semibold text-[#0B1742]">
                        Approve {rec.label} for {v.id} ({v.modelName})
                      </div>
                      <div className="text-slate-500">
                        {v.storeName} · {v.approvalStatus} · {formatINR(rec.benefitVsDoNothing, true)} uplift
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectVehicle(v.id)}
                      className="rounded-lg bg-[#EA580C] px-3 py-1.5 font-semibold text-white hover:bg-[#DC4E07] whitespace-nowrap"
                    >
                      Investigate
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Monitored Vehicles Browser */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-4 border-b border-slate-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B1742]">
              All Monitored Vehicles
            </h2>
            <p className="text-xs text-slate-500">
              Filter by branch or health status and open any vehicle for full investigation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID, model, VIN..."
                aria-label="Search fleet vehicles"
                className="h-9 w-48 rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            </div>

            <select
              value={storeFilter}
              onChange={(e) => setStoreFilter(e.target.value)}
              aria-label="Filter by dealership branch"
              className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#1D4ED8] focus:outline-none"
            >
              <option value="ALL">All Stores</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'Critical', label: 'Critical' },
                  { id: 'At Risk', label: 'At Risk' },
                  { id: 'Nominal', label: 'Healthy' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRiskFilter(opt.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    riskFilter === opt.id
                      ? 'bg-white text-[#0B1742] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                aria-label="Visual card view"
                className={`rounded-md p-1.5 transition-colors ${
                  viewMode === 'cards'
                    ? 'bg-white text-[#0B1742] shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="Ledger table view"
                className={`rounded-md p-1.5 transition-colors ${
                  viewMode === 'table'
                    ? 'bg-white text-[#0B1742] shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {filteredFleet.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-slate-900">
              No vehicles match your search or branch filters.
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="mt-4 rounded-lg bg-[#0F1F5C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Reset Filters
            </button>
          </div>
        ) : viewMode === 'cards' ? (
          <div className="grid grid-cols-1 gap-5 p-5 md:grid-cols-2 xl:grid-cols-3">
            {filteredFleet.map((vehicle) => {
              const rec = getRecommendedStrategy(vehicle);
              const isSelected = vehicle.id === selectedVehicleId;
              return (
                <article
                  key={vehicle.id}
                  onClick={() => onSelectVehicle(vehicle.id)}
                  className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-white transition-all hover:border-[#1D4ED8] ${
                    isSelected ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]/25' : 'border-slate-200'
                  }`}
                >
                  <div className="relative aspect-[16/9] w-full overflow-hidden bg-slate-100">
                    <VehicleImage
                      vehicleId={vehicle.id}
                      modelName={vehicle.modelName}
                      imageUrl={vehicle.imageUrl}
                      authToken={authToken}
                      className="h-full w-full transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                    <div
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/75 via-transparent to-transparent"
                      aria-hidden="true"
                    />
                    <div className="absolute bottom-3 left-3.5 right-3.5 flex items-end justify-between gap-2 text-white">
                      <div>
                        <div className="font-mono text-[11px] font-semibold text-amber-300">
                          {vehicle.id} · {vehicle.storeName}
                        </div>
                        <div className="text-sm font-bold leading-snug">
                          {vehicle.year} {vehicle.modelName}
                        </div>
                      </div>
                      <div className="font-mono text-xs font-bold tabular-nums">
                        {vehicle.daysInInventory}d parked
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <RiskStatus tier={vehicle.riskTier} />
                        <ApprovalStatusLabel status={vehicle.approvalStatus} />
                      </div>
                      <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
                        {vehicle.blockers[0]?.factor ??
                          'Selling inside healthy lot-turn expectations.'}
                      </p>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
                      <div>
                        <span className="font-bold text-[#0B1742]">{rec.label}</span>{' '}
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            rec.benefitVsDoNothing > 0 ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {rec.benefitVsDoNothing > 0
                            ? formatINR(rec.benefitVsDoNothing, true)
                            : 'Baseline'}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 font-semibold text-[#1D4ED8] group-hover:text-[#EA580C]">
                        Investigate
                        <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                  <th className="px-5 py-3">Vehicle &amp; Trim</th>
                  <th className="px-4 py-3">Branch</th>
                  <th className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('daysHeld')}
                      className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                    >
                      Days Held
                      <ArrowDownUp className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('predictedDays')}
                      className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                    >
                      Est. Days Left
                      <ArrowDownUp className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3">Health</th>
                  <th className="px-4 py-3">Recommended Action</th>
                  <th className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('uplift')}
                      className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                    >
                      Net Gain
                      <ArrowDownUp className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredFleet.map((vehicle) => {
                  const rec = getRecommendedStrategy(vehicle);
                  return (
                    <tr
                      key={vehicle.id}
                      onClick={() => onSelectVehicle(vehicle.id)}
                      className="cursor-pointer transition-colors hover:bg-slate-50"
                    >
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-slate-900">
                          <span className="mr-2 font-mono text-xs font-bold text-[#0F1F5C]">
                            {vehicle.id}
                          </span>
                          {vehicle.year} {vehicle.modelName}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {vehicle.powertrain} · {vehicle.trim} · {vehicle.approvalStatus}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-xs font-medium text-slate-700 whitespace-nowrap">
                        {vehicle.storeName}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold tabular-nums">
                        {vehicle.daysInInventory}d
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums">
                        {vehicle.predictedMedianDays}d
                      </td>
                      <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                        <RiskStatus tier={vehicle.riskTier} />
                      </td>
                      <td className="px-4 py-3.5 text-xs font-medium text-slate-800 whitespace-nowrap">
                        {rec.label}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                        {rec.benefitVsDoNothing > 0
                          ? formatINR(rec.benefitVsDoNothing, true)
                          : 'Baseline'}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8]">
                          Investigate
                          <ArrowRight className="h-3.5 w-3.5" />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Live Branch Sell-Through Forecast */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B1742]">
              How Fast Each Branch Clears Current Stock
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Projected percentage of inventory remaining unsold over upcoming days if no action is taken.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-100 p-1">
            {[
              { key: 'storeA', label: 'Store A', color: 'text-[#0F1F5C]' },
              { key: 'storeB', label: 'Store B', color: 'text-emerald-700' },
              { key: 'storeC', label: 'Store C', color: 'text-[#1D4ED8]' },
              { key: 'storeD', label: 'Store D', color: 'text-[#EA580C]' },
              { key: 'fleetBenchmark', label: 'Fleet Avg', color: 'text-slate-700' },
            ].map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => toggleSeries(s.key)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  visibleSeries[s.key]
                    ? `bg-white shadow-xs ${s.color}`
                    : 'text-slate-400 hover:text-slate-700'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={survivalData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="storeAFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0F1F5C" stopOpacity={0.14} />
                  <stop offset="95%" stopColor="#0F1F5C" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="storeDFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#EA580C" stopOpacity={0.18} />
                  <stop offset="95%" stopColor="#EA580C" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis
                dataKey="day"
                tickFormatter={(d) => `+${d}d`}
                tick={{ fontSize: 11, fill: '#64748B' }}
              />
              <YAxis
                domain={[0, 100]}
                tickFormatter={(v) => `${v}%`}
                tick={{ fontSize: 11, fill: '#64748B' }}
              />
              <Tooltip
                formatter={(val, name) => [`${Number(val ?? 0)}% still unsold`, String(name ?? '')]}
                labelFormatter={(day) => `In ${day} more days`}
                contentStyle={{
                  fontSize: '12px',
                  borderRadius: '10px',
                  borderColor: '#CBD5E1',
                }}
              />
              {visibleSeries.storeA && (
                <Area
                  type="monotone"
                  dataKey="storeA"
                  name="Store A (North Metro)"
                  stroke="#0F1F5C"
                  strokeWidth={2.5}
                  fill="url(#storeAFill)"
                />
              )}
              {visibleSeries.storeB && (
                <Area
                  type="monotone"
                  dataKey="storeB"
                  name="Store B (Westside Hub)"
                  stroke="#059669"
                  strokeWidth={2}
                  fillOpacity={0}
                />
              )}
              {visibleSeries.storeC && (
                <Area
                  type="monotone"
                  dataKey="storeC"
                  name="Store C (Central Galleria)"
                  stroke="#1D4ED8"
                  strokeWidth={2}
                  fillOpacity={0}
                />
              )}
              {visibleSeries.storeD && (
                <Area
                  type="monotone"
                  dataKey="storeD"
                  name="Store D (South EV Flagship)"
                  stroke="#EA580C"
                  strokeWidth={2.5}
                  fill="url(#storeDFill)"
                />
              )}
              {visibleSeries.fleetBenchmark && (
                <Area
                  type="monotone"
                  dataKey="fleetBenchmark"
                  name="Fleet Average"
                  stroke="#475569"
                  strokeDasharray="4 4"
                  strokeWidth={2}
                  fillOpacity={0}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}
