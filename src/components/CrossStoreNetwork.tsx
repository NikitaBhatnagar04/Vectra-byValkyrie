import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  Clock,
  Lock,
  Mail,
  MapPin,
  Minus,
  Navigation,
  PackageCheck,
  Phone,
  Plus,
  RotateCcw,
  Search,
  Truck,
  Wrench,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { computeStrategies, formatINR } from '../engine/decisionEngine';
import type {
  RecoveryCase,
  RiskTier,
  StoreBranch,
  UserRole,
  VehicleCategory,
  VehicleOperationalStatus,
  VehicleRecord,
} from '../types/vectra';
import {
  calculateStraightLineKm,
  formatStoreHoursList,
  getStoreOpenStatus,
} from '../utils/geoAndHours';
import { HelpHint, RiskStatus, VehicleImage } from './ui/VectraUI';

interface CrossStoreNetworkProps {
  fleet: VehicleRecord[];
  branches: StoreBranch[];
  networkBranches?: StoreBranch[];
  assignedStoreIds?: string[];
  selectedVehicle: VehicleRecord;
  userRole: UserRole;
  authToken: string;
  activeDraftCase?: RecoveryCase | null;
  onChangeVehicle: (vehicleId: string) => void;
  onSelectDestination: (vehicleId: string, storeId: string) => void;
  onShortlistDestinationForCase?: (caseId: string, storeId: string) => void;
  onOpenWorkbench: (vehicleId: string) => void;
}

interface ProjectedNode {
  x: number;
  y: number;
  short: string;
}

const SVG_WIDTH = 480;
const SVG_HEIGHT = 310;

function projectBranchesToSvg(allBranches: StoreBranch[]): Map<string, ProjectedNode> {
  const map = new Map<string, ProjectedNode>();
  const withCoords = allBranches.filter(
    (b) =>
      b.coordinates &&
      Number.isFinite(b.coordinates.lat) &&
      Number.isFinite(b.coordinates.lng)
  );

  if (withCoords.length >= 2) {
    const lats = withCoords.map((b) => b.coordinates!.lat);
    const lngs = withCoords.map((b) => b.coordinates!.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const latSpan = Math.max(0.05, maxLat - minLat);
    const lngSpan = Math.max(0.05, maxLng - minLng);

    const padX = 76;
    const padY = 58;
    const usableW = SVG_WIDTH - padX * 2;
    const usableH = SVG_HEIGHT - padY * 2;

    let uncoordIdx = 0;
    for (const branch of allBranches) {
      const short = branch.name.split(' — ')[0];
      if (
        branch.coordinates &&
        Number.isFinite(branch.coordinates.lat) &&
        Number.isFinite(branch.coordinates.lng)
      ) {
        const normX = (branch.coordinates.lng - minLng) / lngSpan;
        const normY = 1 - (branch.coordinates.lat - minLat) / latSpan;
        map.set(branch.id, {
          x: Math.round(padX + normX * usableW),
          y: Math.round(padY + normY * usableH),
          short,
        });
      } else {
        const angle = (uncoordIdx * 1.35 + 0.5) % (Math.PI * 2);
        uncoordIdx += 1;
        map.set(branch.id, {
          x: Math.round(SVG_WIDTH / 2 + Math.cos(angle) * 140),
          y: Math.round(SVG_HEIGHT / 2 + Math.sin(angle) * 92),
          short,
        });
      }
    }
    return map;
  }

  // Fallback circular placement when coordinates are unavailable
  allBranches.forEach((b, idx) => {
    const short = b.name.split(' — ')[0];
    const angle = (idx / Math.max(1, allBranches.length)) * Math.PI * 2 - Math.PI / 2;
    map.set(b.id, {
      x: Math.round(SVG_WIDTH / 2 + Math.cos(angle) * 135),
      y: Math.round(SVG_HEIGHT / 2 + Math.sin(angle) * 90),
      short,
    });
  });
  return map;
}

type AvailabilityFilter = 'ALL' | 'OPEN_NOW' | 'LOW_BAY_LOAD' | 'HAS_PART_MATCH';
type SegmentFocus = 'ALL' | 'EV' | 'SUV' | 'Sedan';
type StoreDrawerTab = 'details' | 'inventory';
type InventorySortKey = 'days_desc' | 'price_desc' | 'price_asc' | 'risk_desc';

const RISK_RANK: Record<RiskTier, number> = {
  Critical: 3,
  'At Risk': 2,
  Nominal: 1,
};

export function CrossStoreNetwork({
  fleet,
  branches,
  networkBranches,
  assignedStoreIds,
  selectedVehicle,
  userRole,
  authToken,
  activeDraftCase,
  onChangeVehicle,
  onSelectDestination,
  onShortlistDestinationForCase,
  onOpenWorkbench,
}: CrossStoreNetworkProps) {
  const isManager = userRole === 'MANAGER';
  const allBranches = useMemo(
    () => (networkBranches && networkBranches.length > 0 ? networkBranches : branches),
    [networkBranches, branches]
  );

  // Filters
  const [partQuery, setPartQuery] = useState('');
  const [cityFilter, setCityFilter] = useState<string>('ALL');
  const [availabilityFilter, setAvailabilityFilter] = useState<AvailabilityFilter>('ALL');
  const [segmentFocus, setSegmentFocus] = useState<SegmentFocus>('ALL');
  const [minDemand, setMinDemand] = useState<number>(0);

  // Interactive map state
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const movedDuringDragRef = useRef(false);
  const [hoveredBranchId, setHoveredBranchId] = useState<string | null>(null);

  // Store details drawer & inventory explorer state
  const [focusedBranchId, setFocusedBranchId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<StoreDrawerTab>('details');
  const [storeAnalyticsLoading, setStoreAnalyticsLoading] = useState(false);
  const [storeAnalyticsError, setStoreAnalyticsError] = useState<string | null>(null);
  const [storeVehicles, setStoreVehicles] = useState<VehicleRecord[] | null>(null);
  const [fetchedSummary, setFetchedSummary] = useState<StoreBranch['inventoryCounts'] | null>(null);

  const [invSearch, setInvSearch] = useState('');
  const [invRiskFilter, setInvRiskFilter] = useState<RiskTier | 'ALL'>('ALL');
  const [invStatusFilter, setInvStatusFilter] = useState<VehicleOperationalStatus | 'ALL'>('ALL');
  const [invCategoryFilter, setInvCategoryFilter] = useState<VehicleCategory | 'ALL'>('ALL');
  const [invSort, setInvSort] = useState<InventorySortKey>('days_desc');

  const effectiveAssignedStoreIds = useMemo(
    () => (assignedStoreIds ? assignedStoreIds : branches.map((b) => b.id)),
    [assignedStoreIds, branches]
  );

  const originBranch = useMemo(
    () => allBranches.find((b) => b.id === selectedVehicle.storeId) ?? null,
    [allBranches, selectedVehicle.storeId]
  );

  const branchCoordMap = useMemo(() => projectBranchesToSvg(allBranches), [allBranches]);

  const cities = useMemo(() => {
    const uniq = Array.from(new Set(allBranches.map((b) => b.city))).sort();
    return uniq;
  }, [allBranches]);

  const normalizedQuery = partQuery.trim().toLowerCase();

  const filteredBranches = useMemo(() => {
    return allBranches.filter((branch) => {
      if (cityFilter !== 'ALL' && branch.city !== cityFilter) return false;
      if (availabilityFilter === 'OPEN_NOW' && getStoreOpenStatus(branch).status !== 'Open') {
        return false;
      }
      if (availabilityFilter === 'LOW_BAY_LOAD' && branch.serviceBayUtilization >= 75) {
        return false;
      }
      if (availabilityFilter === 'HAS_PART_MATCH' && normalizedQuery) {
        const hasMatch = branch.partsInStock.some((p) =>
          p.toLowerCase().includes(normalizedQuery)
        );
        if (!hasMatch) return false;
      }

      const relevantDemand =
        segmentFocus === 'EV'
          ? branch.evDemandIndex
          : segmentFocus === 'SUV'
            ? branch.suvDemandIndex
            : segmentFocus === 'Sedan'
              ? branch.sedanDemandIndex
              : Math.max(branch.evDemandIndex, branch.suvDemandIndex, branch.sedanDemandIndex);

      if (relevantDemand < minDemand) return false;
      return true;
    });
  }, [allBranches, cityFilter, availabilityFilter, segmentFocus, minDemand, normalizedQuery]);

  const filteredBranchIds = useMemo(
    () => new Set(filteredBranches.map((b) => b.id)),
    [filteredBranches]
  );

  const demandChartData = useMemo(
    () =>
      filteredBranches.map((b) => ({
        name: b.name.split(' — ')[0],
        EV: b.evDemandIndex,
        SUV: b.suvDemandIndex,
        Sedan: b.sedanDemandIndex,
      })),
    [filteredBranches]
  );

  const vehicleStrategies = useMemo(() => computeStrategies(selectedVehicle), [selectedVehicle]);
  const transferStrategy = useMemo(
    () => vehicleStrategies.find((s) => s.key === 'transfer'),
    [vehicleStrategies]
  );
  const repairTransferStrategy = useMemo(
    () => vehicleStrategies.find((s) => s.key === 'repair_transfer'),
    [vehicleStrategies]
  );
  const holdStrategy = useMemo(
    () => vehicleStrategies.find((s) => s.key === 'hold'),
    [vehicleStrategies]
  );

  const focusedBranch = useMemo(
    () => allBranches.find((b) => b.id === focusedBranchId) ?? null,
    [allBranches, focusedBranchId]
  );

  const canViewFocusedInventory = useMemo(() => {
    if (!focusedBranch) return false;
    return isManager || effectiveAssignedStoreIds.includes(focusedBranch.id);
  }, [focusedBranch, isManager, effectiveAssignedStoreIds]);

  useEffect(() => {
    if (!focusedBranch) {
      setStoreVehicles(null);
      setFetchedSummary(null);
      setStoreAnalyticsError(null);
      return;
    }

    if (!canViewFocusedInventory) {
      setStoreVehicles(null);
      setFetchedSummary(focusedBranch.inventoryCounts ?? null);
      setStoreAnalyticsError(null);
      return;
    }

    let cancelled = false;
    setStoreAnalyticsLoading(true);
    setStoreAnalyticsError(null);
    fetch(`/api/stores/${encodeURIComponent(focusedBranch.id)}/analytics`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || 'Could not load store inventory.');
        }
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setStoreVehicles(Array.isArray(data?.vehicles) ? (data.vehicles as VehicleRecord[]) : []);
        setFetchedSummary(
          data?.inventorySummary ?? focusedBranch.inventoryCounts ?? null
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setStoreAnalyticsError(
          err instanceof Error ? err.message : 'Unable to load store inventory.'
        );
      })
      .finally(() => {
        if (!cancelled) setStoreAnalyticsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [focusedBranch, canViewFocusedInventory, authToken]);

  const filteredDrawerVehicles = useMemo(() => {
    if (!storeVehicles) return [];
    const q = invSearch.trim().toLowerCase();
    return storeVehicles
      .filter((v) => {
        if (invRiskFilter !== 'ALL' && v.riskTier !== invRiskFilter) return false;
        if (
          invStatusFilter !== 'ALL' &&
          (v.operationalStatus ?? 'Available') !== invStatusFilter
        ) {
          return false;
        }
        if (invCategoryFilter !== 'ALL' && v.vehicleCategory !== invCategoryFilter) {
          return false;
        }
        if (q) {
          const hay = `${v.id} ${v.vin} ${v.registrationNumber ?? ''} ${v.make ?? ''} ${v.modelName} ${v.trim}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (invSort === 'price_desc') return b.listPrice - a.listPrice;
        if (invSort === 'price_asc') return a.listPrice - b.listPrice;
        if (invSort === 'risk_desc') return RISK_RANK[b.riskTier] - RISK_RANK[a.riskTier];
        return b.daysInInventory - a.daysInInventory;
      });
  }, [storeVehicles, invSearch, invRiskFilter, invStatusFilter, invCategoryFilter, invSort]);

  const originCoord = branchCoordMap.get(selectedVehicle.storeId) ?? {
    x: SVG_WIDTH / 2,
    y: SVG_HEIGHT / 2,
    short: selectedVehicle.storeName,
  };

  const hoveredBranch = useMemo(
    () => allBranches.find((b) => b.id === hoveredBranchId) ?? null,
    [allBranches, hoveredBranchId]
  );

  const openStoreDrawer = (branchId: string, initialTab: StoreDrawerTab = 'details') => {
    setFocusedBranchId(branchId);
    setDrawerTab(initialTab);
    setInvSearch('');
    setInvRiskFilter('ALL');
    setInvStatusFilter('ALL');
    setInvCategoryFilter('ALL');
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement).closest('[data-branch-node="true"]')) return;
    setDragging(true);
    movedDuringDragRef.current = false;
    dragOriginRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragging || !dragOriginRef.current) return;
    const dx = e.clientX - dragOriginRef.current.x;
    const dy = e.clientY - dragOriginRef.current.y;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      movedDuringDragRef.current = true;
    }
    setPan({
      x: Math.max(-180, Math.min(180, dragOriginRef.current.panX + dx)),
      y: Math.max(-130, Math.min(130, dragOriginRef.current.panY + dy)),
    });
  };

  const handleSvgPointerUp = () => {
    setDragging(false);
    dragOriginRef.current = null;
  };

  const resetViewport = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const canShortlistOnDraft =
    Boolean(onShortlistDestinationForCase) &&
    Boolean(activeDraftCase) &&
    activeDraftCase!.vehicleId === selectedVehicle.id &&
    (activeDraftCase!.status === 'Draft' || activeDraftCase!.status === 'Revision Requested');

  return (
    <div className="vectra-enter space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold text-[#1D4ED8]">
            Store Matching, Network Map &amp; Parts Availability
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0B1742] text-balance">
            Explore Branch Network, Distances &amp; Transfer Fit
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Click any branch node on the map to inspect store hours, straight-line distance, and inventory, or compare transfer uplift for{' '}
            <span className="font-mono font-semibold text-[#0B1742]">{selectedVehicle.id}</span>{' '}
            ({selectedVehicle.modelName}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <select
            value={selectedVehicle.id}
            onChange={(e) => onChangeVehicle(e.target.value)}
            aria-label="Select vehicle for cross-store matching"
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-[#1D4ED8] focus:outline-none"
          >
            {fleet.map((v) => (
              <option key={v.id} value={v.id}>
                {v.id} — {v.modelName} (at {v.storeName})
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={partQuery}
              onChange={(e) => setPartQuery(e.target.value)}
              placeholder="Find a part (e.g. Radar, Pump)..."
              aria-label="Search cross-store parts inventory"
              className="h-9 w-56 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Multi-Filter Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={cityFilter}
            onChange={(e) => setCityFilter(e.target.value)}
            aria-label="Filter stores by city"
            className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-medium text-slate-800"
          >
            <option value="ALL">All Cities ({allBranches.length} Stores)</option>
            {cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={availabilityFilter}
            onChange={(e) => setAvailabilityFilter(e.target.value as AvailabilityFilter)}
            aria-label="Filter stores by availability"
            className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-medium text-slate-800"
          >
            <option value="ALL">Any Availability</option>
            <option value="OPEN_NOW">Open Now</option>
            <option value="LOW_BAY_LOAD">Workshop Load &lt; 75%</option>
            <option value="HAS_PART_MATCH">Matches Searched Part</option>
          </select>

          <select
            value={segmentFocus}
            onChange={(e) => setSegmentFocus(e.target.value as SegmentFocus)}
            aria-label="Filter by buyer demand segment"
            className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-medium text-slate-800"
          >
            <option value="ALL">All Vehicle Segments</option>
            <option value="EV">EV Demand Focus</option>
            <option value="SUV">SUV Demand Focus</option>
            <option value="Sedan">Sedan Demand Focus</option>
          </select>

          <select
            value={minDemand}
            onChange={(e) => setMinDemand(Number(e.target.value))}
            aria-label="Minimum segment demand threshold"
            className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-medium text-slate-800"
          >
            <option value={0}>Any Demand Score</option>
            <option value={65}>Demand 65+</option>
            <option value={75}>Demand 75+</option>
            <option value={85}>Demand 85+</option>
          </select>
        </div>

        <div className="flex items-center gap-3 text-slate-600">
          <span className="font-mono font-semibold tabular-nums">
            Showing {filteredBranches.length} of {allBranches.length} stores
          </span>
          {(cityFilter !== 'ALL' ||
            availabilityFilter !== 'ALL' ||
            segmentFocus !== 'ALL' ||
            minDemand > 0 ||
            partQuery.trim() !== '') && (
            <button
              type="button"
              onClick={() => {
                setCityFilter('ALL');
                setAvailabilityFilter('ALL');
                setSegmentFocus('ALL');
                setMinDemand(0);
                setPartQuery('');
              }}
              className="font-semibold text-[#1D4ED8] hover:underline"
            >
              Reset Filters
            </button>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-5 flex flex-col">
          <div className="relative aspect-[16/9] w-full bg-slate-100">
            <VehicleImage
              vehicleId={selectedVehicle.id}
              modelName={selectedVehicle.modelName}
              imageUrl={selectedVehicle.imageUrl}
              authToken={authToken}
              className="h-full w-full"
            />
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/75 via-transparent to-transparent"
              aria-hidden="true"
            />
            <div className="absolute bottom-3 left-4 right-4 flex items-end justify-between text-white">
              <div>
                <div className="font-mono text-xs font-semibold text-amber-300">
                  Origin: {selectedVehicle.storeName}
                </div>
                <div className="text-sm font-bold">
                  {selectedVehicle.year} {selectedVehicle.modelName}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenWorkbench(selectedVehicle.id)}
                className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-xs hover:bg-white/25 whitespace-nowrap"
              >
                Open Case
              </button>
            </div>
          </div>

          <div className="flex-1 p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-[#0B1742]">
                Transfer Opportunity Comparison ({selectedVehicle.id})
              </div>
              {holdStrategy && (transferStrategy || repairTransferStrategy) && (
                <span className="font-mono text-[11px] font-semibold text-emerald-700 tabular-nums">
                  {(() => {
                    const bestTransfer = [transferStrategy, repairTransferStrategy]
                      .filter((s): s is NonNullable<typeof s> => Boolean(s && s.feasible))
                      .sort((a, b) => b.netRecovery - a.netRecovery)[0];
                    if (!bestTransfer) return 'Local hold stronger';
                    return `Transfer uplift ${formatINR(bestTransfer.benefitVsDoNothing, true)}`;
                  })()}
                </span>
              )}
            </div>

            {selectedVehicle.crossStoreOptions.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">
                This vehicle is already selling well in its current branch. No relocation is needed.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100">
                {selectedVehicle.crossStoreOptions.map((opt) => {
                  const destBranch = allBranches.find((b) => b.id === opt.storeId);
                  const straightKm = calculateStraightLineKm(
                    originBranch?.coordinates,
                    destBranch?.coordinates
                  );
                  const isActiveDest = selectedVehicle.selectedDestinationId === opt.storeId;
                  return (
                    <div key={opt.storeId} className="py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => openStoreDrawer(opt.storeId, 'details')}
                          className="font-semibold text-[#0B1742] hover:text-[#1D4ED8] hover:underline text-left"
                        >
                          {opt.storeName}
                        </button>
                        <span className="font-mono font-bold text-[#1D4ED8] tabular-nums">
                          {opt.compositeScore}/100 fit
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-slate-600 tabular-nums">
                        <span>{opt.expectedDaysAtStore}d est. sell</span>
                        <span>·</span>
                        <span>{formatINR(opt.transferCost)} carrier</span>
                        <span>·</span>
                        <span>{opt.transitDays}d transit</span>
                        {straightKm !== null && (
                          <>
                            <span>·</span>
                            <span>{straightKm} km straight-line</span>
                          </>
                        )}
                        {isActiveDest && (
                          <>
                            <span>·</span>
                            <span className="font-semibold text-emerald-700">Selected</span>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Interactive Zoom/Pan Network Map */}
        <section className="rounded-xl border border-slate-200 bg-[#0B1742] p-6 text-white lg:col-span-7 flex flex-col justify-between">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center">
                <h2 className="text-base font-bold text-white">
                  Interactive Regional Store Network Map
                </h2>
                <HelpHint
                  label="Interactive Store Map"
                  text="Drag canvas to pan, use + / - to zoom, hover a branch for status and demand, or click any branch node to open Store Details & Inventory Explorer."
                />
              </div>
              <p className="mt-0.5 text-xs text-sky-200/80">
                Lat/Lng geographic projection from {selectedVehicle.storeName}. Click a node to inspect store metadata or shortlist destination.
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom in map"
                className="flex h-7 w-7 items-center justify-center rounded-md bg-white/10 text-white hover:bg-white/20"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
                aria-label="Zoom out map"
                className="flex h-7 w-7 items-center justify-center rounded-md bg-white/10 text-white hover:bg-white/20"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={resetViewport}
                aria-label="Reset map view"
                className="inline-flex h-7 items-center gap-1 rounded-md bg-white/10 px-2 text-[11px] font-semibold text-white hover:bg-white/20"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>
          </div>

          <div className="relative mt-4 overflow-hidden rounded-xl bg-[#0F1F5C]/75 p-2">
            <svg
              viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
              className={`h-72 w-full select-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
              role="img"
              aria-label="Interactive dealership regional store network map"
              onPointerDown={handleSvgPointerDown}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerLeave={() => {
                handleSvgPointerUp();
                setHoveredBranchId(null);
              }}
            >
              <defs>
                <pattern id="vectraGrid" width="32" height="32" patternUnits="userSpaceOnUse">
                  <path
                    d="M 32 0 L 0 0 0 32"
                    fill="none"
                    stroke="rgba(255,255,255,0.06)"
                    strokeWidth="1"
                  />
                </pattern>
              </defs>
              <rect width={SVG_WIDTH} height={SVG_HEIGHT} fill="url(#vectraGrid)" rx="8" />

              <g
                transform={`translate(${SVG_WIDTH / 2 + pan.x}, ${SVG_HEIGHT / 2 + pan.y}) scale(${zoom}) translate(${-SVG_WIDTH / 2}, ${-SVG_HEIGHT / 2})`}
              >
                {selectedVehicle.crossStoreOptions.map((opt) => {
                  const destCoord = branchCoordMap.get(opt.storeId);
                  if (!destCoord || !filteredBranchIds.has(opt.storeId)) return null;
                  const isSelected = selectedVehicle.selectedDestinationId === opt.storeId;
                  const midX = (originCoord.x + destCoord.x) / 2;
                  const midY = (originCoord.y + destCoord.y) / 2 - 11;
                  const destBranch = allBranches.find((b) => b.id === opt.storeId);
                  const straightKm = calculateStraightLineKm(
                    originBranch?.coordinates,
                    destBranch?.coordinates
                  );

                  return (
                    <g key={opt.storeId}>
                      <line
                        x1={originCoord.x}
                        y1={originCoord.y}
                        x2={destCoord.x}
                        y2={destCoord.y}
                        stroke={
                          isSelected
                            ? '#EA580C'
                            : opt.feasible
                              ? '#60A5FA'
                              : 'rgba(148,163,184,0.35)'
                        }
                        strokeWidth={isSelected ? 3 : 1.75}
                        strokeDasharray={isSelected ? undefined : '5 4'}
                      />
                      <rect
                        x={midX - 42}
                        y={midY - 9}
                        width="84"
                        height="18"
                        rx="4"
                        fill="#0B1742"
                        stroke={isSelected ? '#EA580C' : 'rgba(255,255,255,0.22)'}
                      />
                      <text
                        x={midX}
                        y={midY + 3}
                        textAnchor="middle"
                        fill="#F8FAFC"
                        fontSize="8.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {straightKm !== null ? `${straightKm} km · ` : ''}
                        {formatINR(opt.transferCost)}
                      </text>
                    </g>
                  );
                })}

                {allBranches.map((branch) => {
                  const coord = branchCoordMap.get(branch.id);
                  if (!coord) return null;
                  const matchesFilter = filteredBranchIds.has(branch.id);
                  const isOrigin = selectedVehicle.storeId === branch.id;
                  const isSelected = selectedVehicle.selectedDestinationId === branch.id;
                  const isFocused = focusedBranchId === branch.id;
                  const candidate = selectedVehicle.crossStoreOptions.find(
                    (o) => o.storeId === branch.id
                  );

                  return (
                    <g
                      key={branch.id}
                      data-branch-node="true"
                      className="cursor-pointer"
                      style={{ opacity: matchesFilter ? 1 : 0.3 }}
                      onMouseEnter={() => setHoveredBranchId(branch.id)}
                      onMouseLeave={() =>
                        setHoveredBranchId((cur) => (cur === branch.id ? null : cur))
                      }
                      onClick={() => {
                        if (movedDuringDragRef.current) return;
                        openStoreDrawer(branch.id, 'details');
                      }}
                    >
                      {isFocused && (
                        <circle
                          cx={coord.x}
                          cy={coord.y}
                          r={21}
                          fill="none"
                          stroke="#FBBF24"
                          strokeWidth="2"
                          strokeDasharray="3 2"
                        />
                      )}
                      <circle
                        cx={coord.x}
                        cy={coord.y}
                        r={isOrigin || isSelected ? 15 : 13}
                        fill={
                          isOrigin
                            ? '#FFFFFF'
                            : isSelected
                              ? '#EA580C'
                              : candidate?.feasible
                                ? '#1D4ED8'
                                : '#475569'
                        }
                        stroke="#0B1742"
                        strokeWidth="3"
                      />
                      <text
                        x={coord.x}
                        y={coord.y + 3.5}
                        textAnchor="middle"
                        fill={isOrigin ? '#0B1742' : '#FFFFFF'}
                        fontSize="9"
                        fontWeight="700"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        {branch.id.replace('STORE-', '')}
                      </text>
                      <text
                        x={coord.x}
                        y={coord.y + 27}
                        textAnchor="middle"
                        fill="#E2E8F0"
                        fontSize="9.5"
                        fontWeight="600"
                      >
                        {coord.short}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>

            {/* Hover Tooltip */}
            {hoveredBranch && (
              <div className="pointer-events-none absolute left-3 top-3 max-w-xs rounded-lg border border-white/15 bg-[#071033]/95 px-3 py-2 text-xs text-white shadow-md">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-bold">{hoveredBranch.name}</span>
                  <span
                    className={`font-semibold ${
                      getStoreOpenStatus(hoveredBranch).status === 'Open'
                        ? 'text-emerald-300'
                        : 'text-amber-300'
                    }`}
                  >
                    {getStoreOpenStatus(hoveredBranch).status}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] text-sky-200 tabular-nums">
                  {hoveredBranch.inventoryCounts && (
                    <span>
                      {hoveredBranch.inventoryCounts.total} units ({hoveredBranch.inventoryCounts.available} avail)
                    </span>
                  )}
                  <span>EV {hoveredBranch.evDemandIndex}</span>
                  <span>SUV {hoveredBranch.suvDemandIndex}</span>
                  <span>Bay {hoveredBranch.serviceBayUtilization}%</span>
                </div>
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[11px] text-sky-200/85">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-white" />
                Origin ({selectedVehicle.storeId})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#EA580C]" />
                Selected Target
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#1D4ED8]" />
                Candidate Branch
              </span>
            </div>
            <span className="text-sky-200/75">
              Straight-line distances shown; road routing unavailable
            </span>
          </div>
        </section>
      </div>

      {/* Store Cards Grid */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {filteredBranches.map((branch) => {
          const matchedParts = branch.partsInStock.filter((part) =>
            normalizedQuery ? part.toLowerCase().includes(normalizedQuery) : true
          );
          const hasQueryMatch = normalizedQuery.length > 0 && matchedParts.length > 0;
          const candidate = selectedVehicle.crossStoreOptions.find(
            (o) => o.storeId === branch.id
          );
          const isCurrentOrigin = selectedVehicle.storeId === branch.id;
          const isSelectedDest = selectedVehicle.selectedDestinationId === branch.id;
          const isFocused = focusedBranchId === branch.id;
          const openStatus = getStoreOpenStatus(branch);
          const straightKm = calculateStraightLineKm(
            originBranch?.coordinates,
            branch.coordinates
          );

          return (
            <article
              key={branch.id}
              className={`flex flex-col justify-between rounded-xl border bg-white p-6 transition-all ${
                isSelectedDest
                  ? 'border-[#EA580C] ring-1 ring-[#EA580C]/35'
                  : hasQueryMatch || isFocused
                    ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]/25'
                    : 'border-slate-200'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <MapPin className="h-3.5 w-3.5 text-[#1D4ED8]" />
                      <span>{branch.city}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-semibold ${
                          openStatus.status === 'Open'
                            ? 'text-emerald-700'
                            : openStatus.status === 'Closed'
                              ? 'text-[#C2410C]'
                              : 'text-slate-500'
                        }`}
                      >
                        {openStatus.status}
                      </span>
                      {straightKm !== null && !isCurrentOrigin && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-700 tabular-nums">
                            {straightKm} km straight-line
                          </span>
                        </>
                      )}
                    </div>
                    <h2 className="mt-1 text-base font-bold text-[#0B1742]">{branch.name}</h2>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-[11px] text-slate-500">Workshop Load</div>
                    <div
                      className={`font-mono text-sm font-bold tabular-nums ${
                        branch.serviceBayUtilization >= 85
                          ? 'text-[#C2410C]'
                          : 'text-emerald-700'
                      }`}
                    >
                      {branch.serviceBayUtilization}% busy
                    </div>
                  </div>
                </div>

                {candidate && (
                  <div className="mt-4 rounded-xl bg-slate-50 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[#0B1742]">
                        Match Score: {candidate.compositeScore}/100
                      </span>
                      <div className="flex items-center gap-3 font-mono text-slate-700 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Truck className="h-3.5 w-3.5 text-[#1D4ED8]" />
                          {formatINR(candidate.transferCost)} ({candidate.transitDays}d)
                        </span>
                        <span>·</span>
                        <span>Sells in ~{candidate.expectedDaysAtStore}d</span>
                      </div>
                    </div>
                    <p className="mt-1.5 leading-relaxed text-slate-600">{candidate.rationale}</p>
                  </div>
                )}

                <div className="mt-4 grid grid-cols-3 gap-4 border-t border-slate-100 pt-4 text-xs">
                  {[
                    { label: 'EV Demand', val: branch.evDemandIndex, bar: 'bg-[#0F1F5C]' },
                    { label: 'SUV Demand', val: branch.suvDemandIndex, bar: 'bg-[#EA580C]' },
                    { label: 'Sedan Demand', val: branch.sedanDemandIndex, bar: 'bg-[#1D4ED8]' },
                  ].map((d) => (
                    <div key={d.label}>
                      <div className="flex items-center justify-between text-slate-500">
                        <span>{d.label}</span>
                        <span className="font-mono font-bold text-slate-900 tabular-nums">
                          {d.val}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div className={`h-full rounded-full ${d.bar}`} style={{ width: `${d.val}%` }} />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-4 border-t border-slate-100 pt-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                      <Wrench className="h-3.5 w-3.5 text-slate-400" />
                      Parts Available On-Site
                    </span>
                    {candidate?.partName && (
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          candidate.hasRequiredPart ? 'text-emerald-700' : 'text-[#C2410C]'
                        }`}
                      >
                        <PackageCheck className="h-3.5 w-3.5" />
                        {candidate.hasRequiredPart
                          ? 'Needed part in stock'
                          : `Part ETA ${candidate.partEtaDays ?? 4}d`}
                      </span>
                    )}
                  </div>

                  {matchedParts.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-400">
                      No parts matching &ldquo;{partQuery}&rdquo; at this branch.
                    </p>
                  ) : (
                    <ul className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
                      {matchedParts.map((part) => (
                        <li
                          key={part}
                          className={`text-xs ${
                            normalizedQuery ? 'font-semibold text-[#1D4ED8]' : 'text-slate-600'
                          }`}
                        >
                          • {part}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs">
                <button
                  type="button"
                  onClick={() => openStoreDrawer(branch.id, 'details')}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap"
                >
                  <Building2 className="h-3.5 w-3.5" />
                  Store Details &amp; Inventory
                </button>

                {isCurrentOrigin ? (
                  <span className="font-semibold text-slate-500">
                    Current Origin of {selectedVehicle.id}
                  </span>
                ) : candidate ? (
                  isSelectedDest ? (
                    <button
                      type="button"
                      onClick={() => onOpenWorkbench(selectedVehicle.id)}
                      className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap shrink-0"
                    >
                      <Check className="h-4 w-4" />
                      Selected Destination · View Case
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  ) : isManager ? (
                    <button
                      type="button"
                      disabled={!candidate.feasible}
                      onClick={() => onSelectDestination(selectedVehicle.id, branch.id)}
                      className="rounded-lg bg-[#0F1F5C] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap shrink-0"
                    >
                      {candidate.feasible ? `Select Destination` : 'Not Recommended'}
                    </button>
                  ) : canShortlistOnDraft ? (
                    <button
                      type="button"
                      disabled={!candidate.feasible}
                      onClick={() =>
                        onShortlistDestinationForCase!(activeDraftCase!.id, branch.id)
                      }
                      className="rounded-lg bg-[#0F1F5C] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap shrink-0"
                    >
                      Shortlist in Case Draft
                    </button>
                  ) : (
                    <span className="font-medium text-slate-400">
                      Manager Approval Required
                    </span>
                  )
                ) : (
                  <span className="text-slate-400">Not ranked for {selectedVehicle.id}</span>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {/* Buyer Demand Chart */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-bold text-[#0B1742]">
          Buyer Demand Across Dealership Branches
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Higher scores mean buyers in that neighborhood search for and purchase that vehicle type faster.
        </p>

        <div className="mt-4 h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={demandChartData} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#334155' }} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748B' }} />
              <Tooltip
                contentStyle={{
                  fontSize: '12px',
                  borderRadius: '10px',
                  borderColor: '#CBD5E1',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="EV" name="EV Demand" fill="#0B1742" radius={[5, 5, 0, 0]} />
              <Bar dataKey="SUV" name="SUV Demand" fill="#EA580C" radius={[5, 5, 0, 0]} />
              <Bar dataKey="Sedan" name="Sedan Demand" fill="#1D4ED8" radius={[5, 5, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Store Details & Inventory Explorer Slide-Over Drawer */}
      {focusedBranch && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/55"
          role="dialog"
          aria-modal="true"
          aria-label={`${focusedBranch.name} store details drawer`}
        >
          <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono font-semibold text-[#1D4ED8]">
                    {focusedBranch.id}
                  </span>
                  <span>·</span>
                  <span>{focusedBranch.city}</span>
                  <span>·</span>
                  <span
                    className={`font-semibold ${
                      getStoreOpenStatus(focusedBranch).status === 'Open'
                        ? 'text-emerald-700'
                        : getStoreOpenStatus(focusedBranch).status === 'Closed'
                          ? 'text-[#C2410C]'
                          : 'text-slate-500'
                    }`}
                  >
                    {getStoreOpenStatus(focusedBranch).status}
                  </span>
                </div>
                <h2 className="mt-0.5 text-lg font-bold text-[#0B1742]">
                  {focusedBranch.name}
                </h2>
              </div>

              <button
                type="button"
                onClick={() => setFocusedBranchId(null)}
                aria-label="Close store details drawer"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex items-center gap-1 border-b border-slate-200 px-6 py-2 bg-slate-50">
              <button
                type="button"
                onClick={() => setDrawerTab('details')}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  drawerTab === 'details'
                    ? 'bg-[#0B1742] text-white'
                    : 'text-slate-600 hover:bg-white'
                }`}
              >
                Store Details
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('inventory')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  drawerTab === 'inventory'
                    ? 'bg-[#0B1742] text-white'
                    : 'text-slate-600 hover:bg-white'
                }`}
              >
                Inventory Explorer
                {!canViewFocusedInventory && <Lock className="h-3 w-3 text-amber-400" />}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
              {drawerTab === 'details' && (
                <>
                  {/* Location, Straight-line Distance & Contact */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                      <div className="font-bold text-[#0B1742] flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-[#1D4ED8]" />
                        Address &amp; Coordinates
                      </div>
                      <p className="text-slate-700 leading-relaxed">
                        {focusedBranch.address || 'Address unavailable'}
                      </p>
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {focusedBranch.coordinates
                          ? `Lat ${focusedBranch.coordinates.lat.toFixed(4)}, Lng ${focusedBranch.coordinates.lng.toFixed(4)}`
                          : 'Coordinates unavailable'}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                      <div className="font-bold text-[#0B1742] flex items-center gap-1.5">
                        <Navigation className="h-3.5 w-3.5 text-[#EA580C]" />
                        Distance from Origin ({selectedVehicle.storeId})
                      </div>
                      {(() => {
                        if (focusedBranch.id === selectedVehicle.storeId) {
                          return (
                            <p className="font-semibold text-emerald-700">
                              Origin branch (0 km — vehicle is currently located here).
                            </p>
                          );
                        }
                        const km = calculateStraightLineKm(
                          originBranch?.coordinates,
                          focusedBranch.coordinates
                        );
                        return km !== null ? (
                          <div className="font-mono text-base font-bold text-[#0B1742] tabular-nums">
                            {km} km{' '}
                            <span className="font-sans text-xs font-medium text-slate-500">
                              straight-line distance
                            </span>
                          </div>
                        ) : (
                          <div className="font-semibold text-slate-500">
                            Straight-line distance unavailable (missing coordinates)
                          </div>
                        );
                      })()}
                      <p className="text-[11px] text-slate-500">
                        Road distance &amp; travel time unavailable without external routing service.
                      </p>
                    </div>
                  </div>

                  {/* Contact Links */}
                  <div className="rounded-xl border border-slate-200 p-4">
                    <div className="font-bold text-[#0B1742]">Branch Contacts</div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-4 text-slate-700">
                      <span>
                        Manager:{' '}
                        <strong className="text-[#0B1742]">
                          {focusedBranch.managerName || 'Unassigned'}
                        </strong>
                      </span>
                      {focusedBranch.phone && (
                        <a
                          href={`tel:${focusedBranch.phone.replace(/\s+/g, '')}`}
                          className="inline-flex items-center gap-1.5 font-semibold text-[#1D4ED8] hover:underline"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          {focusedBranch.phone}
                        </a>
                      )}
                      {focusedBranch.email && (
                        <a
                          href={`mailto:${focusedBranch.email}`}
                          className="inline-flex items-center gap-1.5 font-semibold text-[#1D4ED8] hover:underline"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          {focusedBranch.email}
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Inventory Summary Counts */}
                  {(() => {
                    const counts =
                      fetchedSummary ?? focusedBranch.inventoryCounts ?? null;
                    return (
                      <div className="rounded-xl border border-slate-200 p-4">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#0B1742]">Inventory Summary</span>
                          <span className="text-[11px] text-slate-500">
                            Workshop Load: {focusedBranch.serviceBayUtilization}%
                          </span>
                        </div>
                        {counts ? (
                          <div className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-6">
                            {[
                              { label: 'Total', val: counts.total },
                              { label: 'Available', val: counts.available },
                              { label: 'Reserved', val: counts.reserved },
                              { label: 'In Repair', val: counts.underRepair },
                              { label: 'In Transit', val: counts.inTransit },
                              { label: 'Sold', val: counts.sold },
                            ].map((item) => (
                              <div key={item.label} className="rounded-lg bg-slate-50 p-2.5">
                                <div className="text-[10px] text-slate-500">{item.label}</div>
                                <div className="mt-0.5 font-mono text-sm font-bold text-[#0B1742] tabular-nums">
                                  {item.val}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-2 text-slate-500">Inventory summary unavailable.</p>
                        )}
                      </div>
                    );
                  })()}

                  {/* Opening Hours */}
                  <div className="rounded-xl border border-slate-200 p-4">
                    {(() => {
                      const live = getStoreOpenStatus(focusedBranch);
                      const hoursList = formatStoreHoursList(focusedBranch);
                      return (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-bold text-[#0B1742]">
                              <Clock className="h-3.5 w-3.5 text-[#1D4ED8]" />
                              Opening Hours ({live.timezoneLabel})
                            </span>
                            <span
                              className={`font-semibold ${
                                live.status === 'Open'
                                  ? 'text-emerald-700'
                                  : live.status === 'Closed'
                                    ? 'text-[#C2410C]'
                                    : 'text-slate-500'
                              }`}
                            >
                              {live.status} · {live.todayHours}
                            </span>
                          </div>
                          {hoursList ? (
                            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                              {hoursList.map((row) => (
                                <div
                                  key={row.day}
                                  className={`rounded-lg px-2.5 py-1.5 ${
                                    live.currentDay === row.day
                                      ? 'bg-blue-50 text-[#0B1742] font-semibold'
                                      : 'bg-slate-50 text-slate-600'
                                  }`}
                                >
                                  <div className="text-[10px]">{row.day}</div>
                                  <div className="font-mono text-[11px] tabular-nums">
                                    {row.label}
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="mt-2 text-slate-500">
                              Opening hours have not been configured for this branch.
                            </p>
                          )}
                        </>
                      );
                    })()}
                  </div>

                  {/* Action Footer inside Drawer */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-4">
                    <div>
                      <div className="font-bold text-[#0B1742]">
                        Route {selectedVehicle.id} to {focusedBranch.name}?
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Sets recommended destination or shortlists in case draft; does not auto-execute dispatch.
                      </p>
                    </div>
                    {focusedBranch.id === selectedVehicle.storeId ? (
                      <span className="font-semibold text-slate-500">Current Origin Store</span>
                    ) : isManager ? (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectDestination(selectedVehicle.id, focusedBranch.id);
                          setFocusedBranchId(null);
                        }}
                        className="rounded-lg bg-[#0F1F5C] px-4 py-2 font-semibold text-white hover:bg-[#1D4ED8]"
                      >
                        Select Destination
                      </button>
                    ) : canShortlistOnDraft ? (
                      <button
                        type="button"
                        onClick={() => {
                          onShortlistDestinationForCase!(activeDraftCase!.id, focusedBranch.id);
                          setFocusedBranchId(null);
                        }}
                        className="rounded-lg bg-[#0F1F5C] px-4 py-2 font-semibold text-white hover:bg-[#1D4ED8]"
                      >
                        Shortlist in Draft Case
                      </button>
                    ) : (
                      <span className="font-semibold text-slate-500">
                        Manager Approval Required
                      </span>
                    )}
                  </div>
                </>
              )}

              {drawerTab === 'inventory' && (
                <>
                  {!canViewFocusedInventory ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-950">
                      <div className="flex items-center gap-2 font-bold">
                        <Lock className="h-4 w-4 text-[#C2410C]" />
                        Vehicle Inventory Restricted
                      </div>
                      <p className="mt-2 leading-relaxed">
                        Vehicle list restricted to assigned personnel. Store metadata and transfer matching remain available in the Store Details tab.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="relative flex-1 min-w-[180px]">
                          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                          <input
                            type="text"
                            value={invSearch}
                            onChange={(e) => setInvSearch(e.target.value)}
                            placeholder="Search ID, VIN, Reg #, Model..."
                            className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2.5 text-xs"
                          />
                        </div>

                        <select
                          value={invRiskFilter}
                          onChange={(e) => setInvRiskFilter(e.target.value as RiskTier | 'ALL')}
                          className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                        >
                          <option value="ALL">All Risks</option>
                          <option value="Critical">Critical</option>
                          <option value="At Risk">At Risk</option>
                          <option value="Nominal">Nominal</option>
                        </select>

                        <select
                          value={invStatusFilter}
                          onChange={(e) =>
                            setInvStatusFilter(e.target.value as VehicleOperationalStatus | 'ALL')
                          }
                          className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                        >
                          <option value="ALL">All Statuses</option>
                          <option value="Available">Available</option>
                          <option value="Reserved">Reserved</option>
                          <option value="Under Repair">Under Repair</option>
                          <option value="In Transit">In Transit</option>
                          <option value="Sold">Sold</option>
                        </select>

                        <select
                          value={invCategoryFilter}
                          onChange={(e) =>
                            setInvCategoryFilter(e.target.value as VehicleCategory | 'ALL')
                          }
                          className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                        >
                          <option value="ALL">All Categories</option>
                          <option value="EV Crossover">EV Crossover</option>
                          <option value="SUV">SUV</option>
                          <option value="Sedan">Sedan</option>
                          <option value="Hatchback">Hatchback</option>
                          <option value="MPV">MPV</option>
                        </select>

                        <select
                          value={invSort}
                          onChange={(e) => setInvSort(e.target.value as InventorySortKey)}
                          className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                        >
                          <option value="days_desc">Oldest Inventory First</option>
                          <option value="risk_desc">Highest Risk First</option>
                          <option value="price_desc">Price High → Low</option>
                          <option value="price_asc">Price Low → High</option>
                        </select>
                      </div>

                      {storeAnalyticsLoading ? (
                        <div className="space-y-3 py-6">
                          <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
                          <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
                        </div>
                      ) : storeAnalyticsError ? (
                        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
                          {storeAnalyticsError}
                        </div>
                      ) : filteredDrawerVehicles.length === 0 ? (
                        <div className="rounded-xl border border-slate-200 p-6 text-center text-slate-500">
                          No vehicles match these inventory filters at {focusedBranch.name}.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                          {filteredDrawerVehicles.map((v) => (
                            <div
                              key={v.id}
                              className="flex items-center justify-between gap-4 p-3.5 hover:bg-slate-50"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="h-12 w-20 overflow-hidden rounded-lg bg-slate-100 shrink-0">
                                  <VehicleImage
                                    vehicleId={v.id}
                                    modelName={v.modelName}
                                    imageUrl={v.imageUrl}
                                    authToken={authToken}
                                    className="h-full w-full"
                                  />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono font-bold text-[#0B1742]">
                                      {v.id}
                                    </span>
                                    <RiskStatus tier={v.riskTier} />
                                    <span className="text-[11px] text-slate-500">
                                      {v.operationalStatus ?? 'Available'}
                                    </span>
                                  </div>
                                  <div className="font-semibold text-slate-900 truncate">
                                    {v.year} {v.modelName} ({v.trim})
                                  </div>
                                  <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                    {v.daysInInventory}d held · {formatINR(v.listPrice)}
                                    {v.registrationNumber ? ` · ${v.registrationNumber}` : ''}
                                  </div>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  setFocusedBranchId(null);
                                  onOpenWorkbench(v.id);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-[#1D4ED8] hover:bg-blue-50 shrink-0"
                              >
                                Investigate
                                <ArrowRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
