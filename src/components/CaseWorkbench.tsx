import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Edit3,
  FileCheck2,
  FileText,
  FileUp,
  MapPin,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
} from 'lucide-react';
import { computeStrategies, formatINR } from '../engine/decisionEngine';
import type {
  GroundedBriefResponse,
  ScenarioOverrides,
  UserRole,
  VehicleDocument,
  VehicleRecord,
} from '../types/vectra';
import {
  ApprovalStatusLabel,
  ConfirmModal,
  HelpHint,
  RiskStatus,
  VehicleImage,
} from './ui/VectraUI';

type InvestigationTab = 'overview' | 'diagnosis' | 'evidence' | 'options' | 'activity';

interface CaseWorkbenchProps {
  fleet: VehicleRecord[];
  vehicle: VehicleRecord;
  userRole: UserRole;
  authToken: string;
  onSelectVehicle: (vehicleId: string) => void;
  onEditVehicle?: (vehicle: VehicleRecord) => void;
  onUploadDocument: (
    vehicleId: string,
    file: File,
    category: VehicleDocument['category'],
    isImage: boolean
  ) => Promise<void>;
  onReverifyDiagnostic: (vehicleId: string) => void;
  onSelectDestination: (vehicleId: string, storeId: string) => void;
  onApproveCase: (vehicleId: string) => void;
  onToggleTask: (vehicleId: string, taskId: string) => void;
  onOpenStoreNetwork: () => void;
  onRouteToOrchestration: () => void;
}

const TABS: Array<{ id: InvestigationTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'diagnosis', label: 'Diagnosis' },
  { id: 'evidence', label: 'Evidence & Files' },
  { id: 'options', label: 'Recovery Options' },
  { id: 'activity', label: 'Activity' },
];

export function CaseWorkbench({
  fleet,
  vehicle,
  userRole,
  authToken,
  onSelectVehicle,
  onEditVehicle,
  onUploadDocument,
  onReverifyDiagnostic,
  onSelectDestination,
  onApproveCase,
  onToggleTask,
  onOpenStoreNetwork,
  onRouteToOrchestration,
}: CaseWorkbenchProps) {
  const [activeTab, setActiveTab] = useState<InvestigationTab>('overview');
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [confirmApproveOpen, setConfirmApproveOpen] = useState(false);

  const [dailyHoldingOverride, setDailyHoldingOverride] = useState<number>(
    vehicle.dailyHoldingCost
  );
  const [repairMultiplier, setRepairMultiplier] = useState<number>(1);
  const [proceedsUpliftPct, setProceedsUpliftPct] = useState<number>(0);
  const [extraPartDelayDays, setExtraPartDelayDays] = useState<number>(0);

  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [briefData, setBriefData] = useState<GroundedBriefResponse | null>(null);

  const [docCategory, setDocCategory] =
    useState<VehicleDocument['category']>('Inspection');
  const [uploadingFile, setUploadingFile] = useState(false);

  const isManager = userRole === 'MANAGER';

  useEffect(() => {
    setDailyHoldingOverride(vehicle.dailyHoldingCost);
    setRepairMultiplier(1);
    setProceedsUpliftPct(0);
    setExtraPartDelayDays(0);
    setBriefData(null);
    setBriefError(null);
  }, [vehicle.id, vehicle.dailyHoldingCost]);

  const overrides: ScenarioOverrides = useMemo(
    () => ({
      dailyHoldingCost: dailyHoldingOverride,
      repairCostMultiplier: repairMultiplier,
      proceedsUpliftPct,
      extraPartDelayDays,
    }),
    [dailyHoldingOverride, repairMultiplier, proceedsUpliftPct, extraPartDelayDays]
  );

  const strategies = useMemo(
    () => computeStrategies(vehicle, overrides),
    [vehicle, overrides]
  );

  const recommended = useMemo(
    () => strategies.find((s) => s.isRecommended) ?? strategies[0],
    [strategies]
  );

  const baseline = useMemo(
    () => strategies.find((s) => s.isBaseline) ?? strategies[0],
    [strategies]
  );

  const hasCustomAssumptions =
    dailyHoldingOverride !== vehicle.dailyHoldingCost ||
    repairMultiplier !== 1 ||
    proceedsUpliftPct !== 0 ||
    extraPartDelayDays !== 0;

  const resetAssumptions = () => {
    setDailyHoldingOverride(vehicle.dailyHoldingCost);
    setRepairMultiplier(1);
    setProceedsUpliftPct(0);
    setExtraPartDelayDays(0);
  };

  const shapChartData = useMemo(
    () =>
      vehicle.blockers.map((b) => ({
        name: b.factor,
        impactDays: b.impactDays,
        severity: b.severity,
      })),
    [vehicle.blockers]
  );

  const strategyChartData = useMemo(
    () =>
      strategies.map((s) => ({
        name: s.label.replace('Do-Nothing (HOLD)', 'Do Nothing'),
        netRecovery: s.netRecovery,
        isRecommended: s.isRecommended,
        feasible: s.feasible,
      })),
    [strategies]
  );

  const priceSpread = vehicle.listPrice - vehicle.marketBenchmarkPrice;
  const priceSpreadPct = (
    (priceSpread / Math.max(1, vehicle.marketBenchmarkPrice)) *
    100
  ).toFixed(1);
  const activeDest =
    vehicle.crossStoreOptions.find((o) => o.storeId === vehicle.selectedDestinationId) ??
    vehicle.crossStoreOptions[0];

  const evidencePassed =
    vehicle.diagnostic.freshness === 'Fresh' &&
    vehicle.diagnostic.consistencyCheck === 'Passed';

  const progressSteps = [
    { label: '1. Slow Stock Flagged', done: true },
    { label: '2. Inspection Verified', done: evidencePassed },
    { label: '3. Best Plan Selected', done: true },
    {
      label: '4. Manager Sign-Off',
      done: vehicle.approvalStatus === 'Approved',
    },
  ];

  const handleGenerateBrief = async () => {
    setBriefLoading(true);
    setBriefError(null);
    try {
      const res = await fetch('/api/explain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          vehicleId: vehicle.id,
          overrides,
        }),
      });

      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload?.error || 'Unable to generate manager brief.');
      }
      setBriefData(payload as GroundedBriefResponse);
    } catch (err) {
      setBriefError(
        err instanceof Error ? err.message : 'Failed to connect to explanation service.'
      );
    } finally {
      setBriefLoading(false);
    }
  };

  const handleFileInput = async (
    e: React.ChangeEvent<HTMLInputElement>,
    isImage: boolean
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingFile(true);
    try {
      await onUploadDocument(
        vehicle.id,
        file,
        isImage ? 'Other' : docCategory,
        isImage
      );
    } finally {
      setUploadingFile(false);
    }
  };

  const handleDownloadDocument = async (doc: VehicleDocument) => {
    if (!doc.url) return;
    const res = await fetch(doc.url, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const plainExplanation = useMemo(() => {
    if (vehicle.blockers.length === 0) {
      return `This vehicle is moving at a healthy pace at ${vehicle.storeName}. Keep the current listing active without extra discounting or transfer cost.`;
    }
    const leadBlocker = vehicle.blockers[0];
    return `${leadBlocker.evidence} Left unchanged, it is projected to take another ${vehicle.predictedMedianDays} days to sell—burning roughly ${formatINR(
      vehicle.predictedMedianDays * vehicle.dailyHoldingCost
    )} in carrying costs.`;
  }, [vehicle]);

  return (
    <div className="vectra-enter space-y-6">
      {/* Top Switcher Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold text-[#1D4ED8]">
            Vehicle Analysis &amp; Recovery Investigation
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#0B1742]">
            {vehicle.year} {vehicle.modelName}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <select
            value={vehicle.id}
            onChange={(e) => onSelectVehicle(e.target.value)}
            aria-label="Switch vehicle investigation"
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-[#1D4ED8] focus:outline-none"
          >
            {fleet.map((v) => (
              <option key={v.id} value={v.id}>
                {v.id} — {v.modelName} ({v.storeName})
              </option>
            ))}
          </select>

          {onEditVehicle && (
            <button
              type="button"
              onClick={() => onEditVehicle(vehicle)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit Vehicle
            </button>
          )}

          {isManager && vehicle.approvalStatus !== 'Approved' && (
            <button
              type="button"
              onClick={() => setConfirmApproveOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#EA580C] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#DC4E07] whitespace-nowrap shrink-0"
            >
              <Check className="h-3.5 w-3.5" />
              Approve {recommended.label}
            </button>
          )}

          <button
            type="button"
            onClick={onRouteToOrchestration}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Tasks &amp; Approvals
          </button>
        </div>
      </div>

      {/* Hero Vehicle Card + Progress Indicator */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
          <div className="relative min-h-[240px] lg:col-span-5">
            <VehicleImage
              vehicleId={vehicle.id}
              modelName={vehicle.modelName}
              imageUrl={vehicle.imageUrl}
              authToken={authToken}
              priority
              className="h-full w-full"
            />
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/75 via-transparent to-transparent"
              aria-hidden="true"
            />
            <div className="absolute bottom-4 left-4 right-4 flex items-end justify-between text-white">
              <div>
                <div className="font-mono text-xs font-semibold text-amber-300">
                  {vehicle.id} · VIN {vehicle.vin}
                </div>
                <div className="mt-0.5 text-xs text-slate-200">
                  {vehicle.powertrain} · {vehicle.trim}
                </div>
              </div>
              <div className="text-right font-mono text-xs font-bold tabular-nums">
                {vehicle.storeName}
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between p-6 lg:col-span-7">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4">
                  <RiskStatus tier={vehicle.riskTier} />
                  <ApprovalStatusLabel status={vehicle.approvalStatus} />
                </div>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {vehicle.daysInInventory} days on lot · {formatINR(dailyHoldingOverride)}/day hold cost
                </span>
              </div>

              <div className="mt-4">
                <div className="text-xs font-semibold text-slate-500">
                  Why this car needs attention
                </div>
                <p className="mt-1 text-sm leading-relaxed text-slate-800">
                  {plainExplanation}
                </p>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-4">
                <div>
                  <div className="text-xs text-slate-500">Asking Price</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-[#0B1742] tabular-nums">
                    {formatINR(vehicle.listPrice)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Market Median</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-slate-800 tabular-nums">
                    {formatINR(vehicle.marketBenchmarkPrice)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Est. Sell Window</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-slate-800 tabular-nums">
                    {vehicle.predictedMedianDays}d ({vehicle.confidenceInterval[0]}–{vehicle.confidenceInterval[1]}d)
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Recommended Gain</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-emerald-700 tabular-nums">
                    {recommended.benefitVsDoNothing > 0
                      ? formatINR(recommended.benefitVsDoNothing, true)
                      : 'Hold Optimal'}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 border-t border-slate-100 pt-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {progressSteps.map((step) => (
                  <div key={step.label} className="space-y-1.5">
                    <div
                      className={`h-1.5 w-full rounded-full ${
                        step.done ? 'bg-[#1D4ED8]' : 'bg-slate-200'
                      }`}
                    />
                    <div
                      className={`text-[11px] font-medium ${
                        step.done ? 'text-[#0B1742]' : 'text-slate-400'
                      }`}
                    >
                      {step.label}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Sub-Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Vehicle investigation sections"
        className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 w-fit"
      >
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-[#0B1742] text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                {tab.label}
                {tab.id === 'evidence' && !evidencePassed && (
                  <AlertTriangle
                    className={`h-3 w-3 ${isActive ? 'text-amber-300' : 'text-[#EA580C]'}`}
                    aria-label="Needs verification"
                  />
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="vectra-enter space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-xl border border-slate-200 bg-[#0B1742] p-6 text-white lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-amber-300">
                  Recommended Action
                </span>
                <span className="font-mono text-xs text-sky-200">
                  Beats waiting by {formatINR(recommended.benefitVsDoNothing, true)}
                </span>
              </div>

              <h2 className="mt-2 text-xl font-bold text-white">{recommended.label}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-sky-100/90">
                {recommended.notes}
              </p>

              <div className="mt-6 grid grid-cols-2 gap-4 border-t border-white/15 pt-4 sm:grid-cols-4 text-xs">
                <div>
                  <div className="text-sky-200/75">Expected Sale Price</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
                    {formatINR(recommended.expectedProceeds)}
                  </div>
                </div>
                <div>
                  <div className="text-sky-200/75">Estimated Days Left</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
                    {recommended.estimatedDays} days
                  </div>
                </div>
                <div>
                  <div className="text-sky-200/75">Repair + Transfer Cost</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
                    {formatINR(recommended.actionCost)}
                  </div>
                </div>
                <div>
                  <div className="text-sky-200/75">Net Cash Recovered</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-amber-300 tabular-nums">
                    {formatINR(recommended.netRecovery)}
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('options')}
                  className="rounded-lg bg-white/15 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/25 whitespace-nowrap"
                >
                  Compare All 6 Strategies
                </button>
                {vehicle.crossStoreOptions.length > 0 && (
                  <button
                    type="button"
                    onClick={onOpenStoreNetwork}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 hover:text-amber-200 whitespace-nowrap"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    View Destination Store Options
                  </button>
                )}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
              <h2 className="text-base font-bold text-[#0B1742]">
                Case Snapshot at a Glance
              </h2>
              <div className="mt-4 divide-y divide-slate-100 text-xs">
                <div className="flex items-start justify-between gap-4 py-3">
                  <div>
                    <div className="font-semibold text-slate-900">Price vs Regional Market</div>
                    <p className="mt-0.5 text-slate-500">
                      {priceSpread > 0
                        ? `Listed ${formatINR(priceSpread)} (+${priceSpreadPct}%) above comparable sales`
                        : 'Priced competitively at or below regional market'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('diagnosis')}
                    className="font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                  >
                    {vehicle.blockers.length} blockers
                  </button>
                </div>

                <div className="flex items-start justify-between gap-4 py-3">
                  <div>
                    <div className="font-semibold text-slate-900">
                      Inspection &amp; Files ({vehicle.documents?.length ?? 0})
                    </div>
                    <p className="mt-0.5 text-slate-500">
                      {evidencePassed
                        ? 'Inspection certificate verified and up to date'
                        : `Report is ${vehicle.diagnostic.freshness.toLowerCase()} (${vehicle.diagnostic.reportAgeDays}d old) · ${vehicle.diagnostic.consistencyCheck}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('evidence')}
                    className="font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                  >
                    Check Evidence
                  </button>
                </div>

                <div className="flex items-start justify-between gap-4 py-3">
                  <div>
                    <div className="font-semibold text-slate-900">Best Destination Match</div>
                    <p className="mt-0.5 text-slate-500">
                      {activeDest
                        ? `${activeDest.storeName} (${activeDest.segmentDemandIndex}/100 demand)`
                        : 'No relocation needed'}
                    </p>
                  </div>
                  {activeDest && (
                    <button
                      type="button"
                      onClick={onOpenStoreNetwork}
                      className="font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                    >
                      Compare Stores
                    </button>
                  )}
                </div>
              </div>
            </section>
          </div>

          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-[#0B1742]">
                  Plain-English Manager Summary
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Generates a concise executive brief directly from this vehicle&apos;s verified numbers and current sensitivity settings.
                </p>
              </div>
              <button
                type="button"
                onClick={handleGenerateBrief}
                disabled={briefLoading}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F1F5C] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                {briefLoading ? 'Preparing Summary...' : 'Explain This Recommendation'}
              </button>
            </div>

            {briefLoading && (
              <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-4">
                <div className="h-4 w-3/4 animate-pulse rounded bg-slate-100" />
                <div className="h-4 w-5/6 animate-pulse rounded bg-slate-100" />
                <div className="h-4 w-2/3 animate-pulse rounded bg-slate-100" />
              </div>
            )}

            {briefError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                {briefError}
              </div>
            )}

            {briefData && !briefLoading && (
              <div className="mt-5 grid grid-cols-1 gap-6 border-t border-slate-100 pt-5 lg:grid-cols-3">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#0B1742]">
                    <FileCheck2 className="h-4 w-4 text-[#1D4ED8]" />
                    Bottom Line
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-700">
                    {briefData.executiveSummary}
                  </p>
                </div>
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />
                    Supporting Facts
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-700">
                    {briefData.keyDrivers.map((d, idx) => (
                      <li key={idx}>• {d}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#C2410C]">
                    <AlertTriangle className="h-4 w-4" />
                    Things to Double-Check
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-700">
                    {briefData.risksAndAssumptions.map((r, idx) => (
                      <li key={idx}>• {r}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: DIAGNOSIS */}
      {activeTab === 'diagnosis' && (
        <div className="vectra-enter space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center">
                  <h2 className="text-base font-bold text-[#0B1742]">
                    What Is Slowing Down This Sale?
                  </h2>
                  <HelpHint
                    label="Delay Attribution"
                    text="Shows how many extra days each pricing, parts, demand, or inspection issue is adding to expected selling time."
                  />
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  Each bar measures the estimated days added to time-to-sell by a specific blocker.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTechDetails((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
              >
                {showTechDetails ? 'Hide Technical Codes' : 'Show Technical & Model Details'}
                {showTechDetails ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {vehicle.blockers.length === 0 ? (
              <div className="mt-5 rounded-xl bg-emerald-50 p-5 text-xs text-emerald-900">
                No sales blockers are holding this vehicle back. Local pricing, demand, and condition are all healthy.
              </div>
            ) : (
              <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="h-60 lg:col-span-6">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={shapChartData}
                      layout="vertical"
                      margin={{ top: 4, right: 20, left: 8, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                      <XAxis
                        type="number"
                        tickFormatter={(v) => `+${v}d`}
                        tick={{ fontSize: 11, fill: '#64748B' }}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={170}
                        tick={{ fontSize: 11, fill: '#334155' }}
                      />
                      <Tooltip
                        formatter={(val) => [`+${Number(val ?? 0)} extra days`, 'Estimated Delay']}
                        contentStyle={{ fontSize: '12px', borderRadius: '10px' }}
                      />
                      <Bar dataKey="impactDays" radius={[0, 6, 6, 0]}>
                        {shapChartData.map((entry, idx) => (
                          <Cell
                            key={idx}
                            fill={
                              entry.severity === 'High'
                                ? '#EA580C'
                                : entry.severity === 'Medium'
                                  ? '#1D4ED8'
                                  : '#64748B'
                            }
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="divide-y divide-slate-100 lg:col-span-6">
                  {vehicle.blockers.map((blocker) => (
                    <div key={blocker.id} className="py-3 first:pt-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#0B1742]">
                          {blocker.factor}
                        </span>
                        <span className="font-mono text-xs font-semibold text-[#C2410C] tabular-nums whitespace-nowrap">
                          +{blocker.impactDays} days delay
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        {blocker.evidence}
                      </p>
                      {showTechDetails && (
                        <div className="mt-1.5 font-mono text-[11px] text-slate-500">
                          Category: {blocker.category} · Rule: {blocker.ruleCode} · Severity: {blocker.severity}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {showTechDetails && (
              <div className="mt-5 border-t border-slate-100 pt-4 text-xs text-slate-600">
                <span className="font-semibold text-slate-800">Model Telemetry:</span> Anomaly Score{' '}
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {vehicle.anomalyScore.toFixed(2)}
                </span>{' '}
                · Predicted Remaining Turn{' '}
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {vehicle.predictedMedianDays}d (90% CI {vehicle.confidenceInterval[0]}–
                  {vehicle.confidenceInterval[1]}d)
                </span>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: EVIDENCE & UPLOADED FILES */}
      {activeTab === 'evidence' && (
        <div className="vectra-enter space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col gap-4 border-b border-slate-100 pb-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center">
                  <h2 className="text-base font-bold text-[#0B1742]">
                    Inspection &amp; Battery Certificate Verification
                  </h2>
                  <HelpHint
                    label="Diagnostic Document Verification"
                    text="Checks whether the latest physical inspection and EV battery health report is recent, complete, and matches the vehicle's current odometer reading."
                  />
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  Fresh, consistent documentation builds buyer confidence and removes checkout friction.
                </p>
              </div>

              <button
                type="button"
                onClick={() => onReverifyDiagnostic(vehicle.id)}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F1F5C] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Run Fresh Verification
              </button>
            </div>

            {vehicle.diagnostic.anomalyFlag && vehicle.diagnostic.anomalyReason && (
              <div className="mt-5 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#C2410C]" />
                <div>
                  <div className="font-bold">Document Attention Needed</div>
                  <p className="mt-0.5 text-amber-900">{vehicle.diagnostic.anomalyReason}</p>
                </div>
              </div>
            )}

            <div className="mt-5 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              <div>
                <div className="text-slate-500">Document Freshness</div>
                <div
                  className={`mt-1 text-sm font-bold ${
                    vehicle.diagnostic.freshness === 'Fresh'
                      ? 'text-emerald-700'
                      : 'text-[#C2410C]'
                  }`}
                >
                  {vehicle.diagnostic.freshness} ({vehicle.diagnostic.reportAgeDays} days old)
                </div>
                <p className="mt-0.5 text-slate-500">Extracted on {vehicle.diagnostic.extractedAt}</p>
              </div>

              <div>
                <div className="text-slate-500">Odometer Consistency</div>
                <div
                  className={`mt-1 text-sm font-bold ${
                    vehicle.diagnostic.consistencyCheck === 'Passed'
                      ? 'text-emerald-700'
                      : 'text-red-700'
                  }`}
                >
                  {vehicle.diagnostic.consistencyCheck === 'Passed'
                    ? 'Matches Dealership Record'
                    : 'Mismatch Found'}
                </div>
                <p className="mt-0.5 font-mono text-slate-600 tabular-nums">
                  Report {vehicle.diagnostic.odometerAtReport.toLocaleString()} km vs Current{' '}
                  {vehicle.diagnostic.currentOdometer.toLocaleString()} km
                </p>
              </div>

              <div>
                <div className="text-slate-500">Report Completeness</div>
                <div className="mt-1 font-mono text-sm font-bold text-[#0B1742] tabular-nums">
                  {vehicle.diagnostic.completenessScore}% complete
                </div>
                <p className="mt-0.5 font-mono text-slate-500 tabular-nums">
                  Certificate {vehicle.diagnostic.reportId} · OCR {vehicle.diagnostic.ocrConfidence}%
                </p>
              </div>

              {vehicle.diagnostic.batterySoH !== undefined && (
                <div>
                  <div className="text-slate-500">Battery State of Health (SoH)</div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#1D4ED8] tabular-nums">
                    {vehicle.diagnostic.batterySoH}% capacity retained
                  </div>
                  <p className="mt-0.5 text-slate-600">
                    {vehicle.diagnostic.batteryChemistry} · {vehicle.diagnostic.thermalHealth}
                  </p>
                </div>
              )}
            </div>
          </section>

          {/* Vehicle Photo & Document Uploads */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col gap-4 border-b border-slate-100 pb-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="text-base font-bold text-[#0B1742]">
                  Vehicle Photos &amp; Supporting Documents
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Upload verified lot photography or attach inspection PDFs, battery reports, and service records.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 text-xs shrink-0">
                <select
                  value={docCategory}
                  onChange={(e) =>
                    setDocCategory(e.target.value as VehicleDocument['category'])
                  }
                  aria-label="Document category"
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 font-medium text-slate-700"
                >
                  <option value="Inspection">Inspection Report</option>
                  <option value="Battery SoH">Battery SoH</option>
                  <option value="Service">Service Record</option>
                  <option value="Title">Title / Registration</option>
                  <option value="Other">Other</option>
                </select>

                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 font-semibold text-slate-800 hover:bg-slate-50">
                  <FileUp className="h-3.5 w-3.5 text-[#1D4ED8]" />
                  {uploadingFile ? 'Uploading...' : 'Upload Document'}
                  <input
                    type="file"
                    accept=".pdf,.csv,.txt"
                    disabled={uploadingFile}
                    onChange={(e) => void handleFileInput(e, false)}
                    className="sr-only"
                  />
                </label>

                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-[#0B1742] px-3.5 font-semibold text-white hover:bg-[#1D4ED8]">
                  <Camera className="h-3.5 w-3.5 text-amber-300" />
                  {uploadingFile ? 'Uploading...' : 'Upload Photo'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={uploadingFile}
                    onChange={(e) => void handleFileInput(e, true)}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            {!vehicle.documents || vehicle.documents.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">
                No uploaded files attached to {vehicle.id} yet.
              </p>
            ) : (
              <div className="mt-4 divide-y divide-slate-100 text-xs">
                {vehicle.documents.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <FileText className="h-4 w-4 text-[#1D4ED8] shrink-0" />
                      <div>
                        <div className="font-semibold text-[#0B1742]">{doc.name}</div>
                        <div className="text-slate-500">
                          {doc.category} · {Math.max(1, Math.round(doc.sizeBytes / 1024))} KB · Uploaded by {doc.uploadedBy} ({doc.uploadedAt})
                        </div>
                      </div>
                    </div>
                    {doc.url ? (
                      <button
                        type="button"
                        onClick={() => void handleDownloadDocument(doc)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-[#1D4ED8] hover:bg-blue-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download
                      </button>
                    ) : (
                      <span className="text-slate-400">System Seeded</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: RECOVERY OPTIONS */}
      {activeTab === 'options' && (
        <div className="vectra-enter space-y-6">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <section className="rounded-xl border border-slate-200 bg-white xl:col-span-8">
              <div className="flex flex-col gap-2 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-bold text-[#0B1742]">
                    Compare Recovery Options
                  </h2>
                  <p className="text-xs text-slate-500">
                    Net Recovery = Expected Sale Price − Carrying Costs − Repair &amp; Transfer Costs.
                  </p>
                </div>
                <div className="font-mono text-xs font-semibold text-[#1D4ED8] tabular-nums">
                  Daily carry: {formatINR(dailyHoldingOverride)}/day
                </div>
              </div>

              <div className="h-52 px-4 pt-4">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={strategyChartData}
                    margin={{ top: 8, right: 16, left: 4, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#334155' }} />
                    <YAxis
                      tickFormatter={(v) => `₹${Math.round(v / 1000)}k`}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                    />
                    <Tooltip
                      formatter={(val) => [formatINR(Number(val ?? 0)), 'Net Cash Recovered']}
                      contentStyle={{ fontSize: '12px', borderRadius: '10px' }}
                    />
                    <Bar dataKey="netRecovery" radius={[6, 6, 0, 0]}>
                      {strategyChartData.map((entry, idx) => (
                        <Cell
                          key={idx}
                          fill={
                            entry.isRecommended
                              ? '#EA580C'
                              : !entry.feasible
                                ? '#CBD5E1'
                                : '#1D4ED8'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-2 overflow-x-auto border-t border-slate-100">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                      <th className="px-5 py-3">Option</th>
                      <th className="px-3 py-3 text-right">Sale Price</th>
                      <th className="px-3 py-3 text-right">Days</th>
                      <th className="px-3 py-3 text-right">Holding</th>
                      <th className="px-3 py-3 text-right">Action Cost</th>
                      <th className="px-3 py-3 text-right">Net Cash</th>
                      <th className="px-5 py-3 text-right">vs Waiting</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {strategies.map((row) => (
                      <tr
                        key={row.key}
                        className={
                          row.isRecommended
                            ? 'bg-orange-50/75'
                            : !row.feasible
                              ? 'bg-slate-50/70 opacity-65'
                              : 'hover:bg-slate-50'
                        }
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-[#0B1742] whitespace-nowrap">
                              {row.label}
                            </span>
                            {row.isRecommended && (
                              <span className="text-xs font-bold text-[#C2410C] whitespace-nowrap">
                                · Best Choice
                              </span>
                            )}
                            {!row.feasible && (
                              <span className="text-xs font-semibold text-red-700 whitespace-nowrap">
                                · Unavailable
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {row.feasible ? row.notes : row.infeasibilityReason}
                          </p>
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono text-xs text-slate-800 tabular-nums">
                          {formatINR(row.expectedProceeds)}
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono text-xs text-slate-800 tabular-nums">
                          {row.estimatedDays}d
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono text-xs text-slate-800 tabular-nums">
                          {formatINR(row.holdingCost)}
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono text-xs text-slate-800 tabular-nums">
                          <div>{formatINR(row.actionCost)}</div>
                          {row.usesRepair && row.usesTransfer && (
                            <div className="text-[11px] text-slate-500">
                              {formatINR(row.repairCost)} + {formatINR(row.transferCost)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono text-xs font-bold text-[#0B1742] tabular-nums">
                          {formatINR(row.netRecovery)}
                        </td>
                        <td
                          className={`px-5 py-3.5 text-right font-mono text-xs font-bold tabular-nums ${
                            row.isBaseline
                              ? 'text-slate-400'
                              : row.benefitVsDoNothing > 0
                                ? 'text-emerald-700'
                                : 'text-red-700'
                          }`}
                        >
                          {row.isBaseline
                            ? 'Baseline'
                            : formatINR(row.benefitVsDoNothing, true)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <div className="space-y-6 xl:col-span-4">
              <section className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-[#0B1742]">
                      Adjust Cost &amp; Market Assumptions
                    </h2>
                    <p className="text-xs text-slate-500">
                      See if the winning strategy changes when expenses or buyer demand shift.
                    </p>
                  </div>
                  {hasCustomAssumptions && (
                    <button
                      type="button"
                      onClick={resetAssumptions}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:text-[#EA580C] whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset
                    </button>
                  )}
                </div>

                <div className="mt-5 space-y-4">
                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="holding-slider" className="font-medium text-slate-700">
                        Daily Carrying Cost
                      </label>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(dailyHoldingOverride)}/day
                      </span>
                    </div>
                    <input
                      id="holding-slider"
                      type="range"
                      min={40}
                      max={160}
                      step={5}
                      value={dailyHoldingOverride}
                      onChange={(e) => setDailyHoldingOverride(Number(e.target.value))}
                      className="mt-1.5 w-full accent-[#0F1F5C]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="repair-slider" className="font-medium text-slate-700">
                        Repair Budget Variance
                      </label>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {Math.round(repairMultiplier * 100)}%
                      </span>
                    </div>
                    <input
                      id="repair-slider"
                      type="range"
                      min={0.8}
                      max={1.6}
                      step={0.05}
                      value={repairMultiplier}
                      onChange={(e) => setRepairMultiplier(Number(e.target.value))}
                      className="mt-1.5 w-full accent-[#0F1F5C]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="uplift-slider" className="font-medium text-slate-700">
                        Destination Demand Shift
                      </label>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {proceedsUpliftPct > 0 ? `+${proceedsUpliftPct}%` : `${proceedsUpliftPct}%`}
                      </span>
                    </div>
                    <input
                      id="uplift-slider"
                      type="range"
                      min={-8}
                      max={8}
                      step={1}
                      value={proceedsUpliftPct}
                      onChange={(e) => setProceedsUpliftPct(Number(e.target.value))}
                      className="mt-1.5 w-full accent-[#0F1F5C]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="delay-slider" className="font-medium text-slate-700">
                        Extra Parts Wait Time
                      </label>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        +{extraPartDelayDays} days
                      </span>
                    </div>
                    <input
                      id="delay-slider"
                      type="range"
                      min={0}
                      max={12}
                      step={1}
                      value={extraPartDelayDays}
                      onChange={(e) => setExtraPartDelayDays(Number(e.target.value))}
                      className="mt-1.5 w-full accent-[#0F1F5C]"
                    />
                  </div>
                </div>

                <div className="mt-5 border-t border-slate-100 pt-4 text-xs">
                  <div className="text-slate-500">Current Best Option</div>
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="font-bold text-[#0B1742]">{recommended.label}</span>
                    <span className="font-mono font-bold text-emerald-700 tabular-nums">
                      {formatINR(recommended.benefitVsDoNothing, true)} vs Hold
                    </span>
                  </div>
                </div>
              </section>

              {vehicle.crossStoreOptions.length > 0 && (
                <section className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-[#0B1742]">Transfer Destination</h2>
                    <button
                      type="button"
                      onClick={onOpenStoreNetwork}
                      className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                    >
                      Explore Network
                    </button>
                  </div>
                  <div className="mt-3 divide-y divide-slate-100">
                    {vehicle.crossStoreOptions.map((opt) => {
                      const isActive = vehicle.selectedDestinationId === opt.storeId;
                      return (
                        <div key={opt.storeId} className="py-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{opt.storeName}</span>
                            {isActive ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                <Check className="h-3.5 w-3.5" />
                                Selected
                              </span>
                            ) : isManager ? (
                              <button
                                type="button"
                                disabled={!opt.feasible}
                                onClick={() => onSelectDestination(vehicle.id, opt.storeId)}
                                className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-[#0B1742] hover:bg-slate-100 disabled:opacity-50"
                              >
                                {opt.feasible ? 'Select' : 'Blocked'}
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">Manager Only</span>
                            )}
                          </div>
                          <div className="mt-0.5 text-slate-500 tabular-nums">
                            Demand {opt.segmentDemandIndex}/100 · {opt.expectedDaysAtStore}d turn ·{' '}
                            {formatINR(opt.transferCost)} transport
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: ACTIVITY */}
      {activeTab === 'activity' && (
        <div className="vectra-enter grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#0B1742]">Action Checklist</h2>
                <p className="text-xs text-slate-500">
                  Click a step to advance its status ({isManager ? 'Manager' : 'Store Team'}).
                </p>
              </div>
              <button
                type="button"
                onClick={onRouteToOrchestration}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline"
              >
                Manage All Cases
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {vehicle.tasks.length === 0 ? (
              <p className="mt-5 text-xs text-slate-500">
                No tasks required while this vehicle remains on track.
              </p>
            ) : (
              <div className="mt-4 divide-y divide-slate-100">
                {vehicle.tasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onToggleTask(vehicle.id, task.id)}
                    className="flex w-full items-start justify-between gap-3 py-3 text-left transition-colors hover:bg-slate-50"
                  >
                    <div className="flex items-start gap-2.5">
                      {task.status === 'Completed' ? (
                        <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                      ) : task.status === 'In Progress' ? (
                        <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#EA580C]" />
                      ) : (
                        <Square className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                      )}
                      <div>
                        <div
                          className={`text-xs font-semibold ${
                            task.status === 'Completed'
                              ? 'text-slate-400 line-through'
                              : 'text-slate-900'
                          }`}
                        >
                          {task.title}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {task.owner} · {task.store} · Target Day {task.dueDay}
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-slate-600 whitespace-nowrap">
                      {task.status}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
            <h2 className="text-base font-bold text-[#0B1742]">Case Activity Log</h2>
            <p className="text-xs text-slate-500">
              Complete saved timeline of detections, verifications, approvals, and updates.
            </p>
            <div className="mt-4 space-y-4">
              {vehicle.events.map((ev) => (
                <div key={ev.id} className="relative pl-5 text-xs">
                  <span
                    className="absolute left-0 top-1.5 h-2 w-2 rounded-full bg-[#1D4ED8]"
                    aria-hidden="true"
                  />
                  <div className="flex flex-wrap items-center gap-2 text-slate-500">
                    <span className="font-mono">{ev.timestamp}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-[#0B1742]">{ev.eventType}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ev.actor}</span>
                  </div>
                  <p className="mt-0.5 leading-relaxed text-slate-700">{ev.summary}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      <ConfirmModal
        open={confirmApproveOpen}
        title={`Approve ${recommended.label} for ${vehicle.id}?`}
        description={`This will authorize ${recommended.label} (expected net return ${formatINR(
          recommended.netRecovery
        )}, ${formatINR(recommended.benefitVsDoNothing, true)} vs holding at ${formatINR(
          baseline.netRecovery
        )}) and launch execution tasks in Tasks & Approvals.`}
        confirmLabel="Approve Plan"
        tone="success"
        onConfirm={() => {
          setConfirmApproveOpen(false);
          onApproveCase(vehicle.id);
        }}
        onCancel={() => setConfirmApproveOpen(false)}
      />
    </div>
  );
}
