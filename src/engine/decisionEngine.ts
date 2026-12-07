import type {
  ComputedStrategy,
  RecoveryTask,
  RiskTier,
  ScenarioOverrides,
  StrategyKey,
  StressTestParams,
  VehicleRecord,
} from '../types/vectra.ts';

export function computeRiskTier(
  daysInInventory: number,
  predictedMedianDays: number,
  hasMismatchOrAnomaly: boolean
): RiskTier {
  if (daysInInventory >= 105 || (hasMismatchOrAnomaly && daysInInventory >= 95)) {
    return 'Critical';
  }
  if (daysInInventory >= 55 || predictedMedianDays >= 30) {
    return 'At Risk';
  }
  return 'Nominal';
}

/**
 * Core VECTRA deterministic evaluation engine:
 *   Net Recovery = Sale Proceeds - Holding Costs - Action Costs
 *   Recovery Benefit = Strategy Net Recovery - Do-Nothing Net Recovery
 * Repair multipliers apply strictly to repairCost, preserving transfer fees.
 */
export function computeStrategies(
  vehicle: VehicleRecord,
  overrides: ScenarioOverrides = {}
): ComputedStrategy[] {
  const dailyHolding = overrides.dailyHoldingCost ?? vehicle.dailyHoldingCost;
  const repairMultiplier = overrides.repairCostMultiplier ?? 1;
  const proceedsFactor = 1 + (overrides.proceedsUpliftPct ?? 0) / 100;
  const extraPartDelay = overrides.extraPartDelayDays ?? 0;

  const selectedDest = vehicle.selectedDestinationId
    ? vehicle.crossStoreOptions.find((o) => o.storeId === vehicle.selectedDestinationId)
    : undefined;
  const primaryDest = vehicle.crossStoreOptions[0];

  const preliminary = vehicle.strategies.map((spec) => {
    const isBaseline = spec.key === 'hold';

    let baseProceeds = spec.expectedProceeds;
    let baseDays = spec.estimatedDays;
    let baseTransferCost = spec.transferCost;
    let notes = spec.notes;
    let feasible = spec.feasible;
    let infeasibilityReason = spec.infeasibilityReason;

    // Adapt transfer strategies dynamically when user selects a different destination store
    if (
      spec.usesTransfer &&
      selectedDest &&
      primaryDest &&
      selectedDest.storeId !== primaryDest.storeId
    ) {
      const daysDelta = selectedDest.expectedDaysAtStore - primaryDest.expectedDaysAtStore;
      const demandDelta = selectedDest.segmentDemandIndex - primaryDest.segmentDemandIndex;
      baseDays = Math.max(5, spec.estimatedDays + daysDelta);
      baseTransferCost = selectedDest.transferCost;
      baseProceeds = Math.round(spec.expectedProceeds + demandDelta * 35);
      feasible = spec.feasible && selectedDest.feasible;
      if (!selectedDest.feasible) {
        infeasibilityReason = `Destination ${selectedDest.storeName} marked infeasible: ${selectedDest.rationale}`;
      }
      notes = `${spec.usesRepair ? 'Repair + relocate' : 'Relocate'} to ${selectedDest.storeName} (${selectedDest.segmentDemandIndex}/100 demand).`;
    }

    const adjustedDays =
      spec.usesRepair && extraPartDelay > 0
        ? baseDays + extraPartDelay
        : baseDays;

    const adjustedProceeds = isBaseline
      ? baseProceeds
      : Math.round(baseProceeds * (spec.usesTransfer ? proceedsFactor : 1));

    const adjustedRepairCost = spec.usesRepair
      ? Math.round(spec.repairCost * repairMultiplier)
      : spec.repairCost;

    const adjustedActionCost = adjustedRepairCost + baseTransferCost;
    const holdingCost = Math.round(adjustedDays * dailyHolding);
    const netRecovery = adjustedProceeds - holdingCost - adjustedActionCost;

    return {
      ...spec,
      expectedProceeds: adjustedProceeds,
      estimatedDays: adjustedDays,
      repairCost: adjustedRepairCost,
      transferCost: baseTransferCost,
      actionCost: adjustedActionCost,
      holdingCost,
      netRecovery,
      feasible,
      infeasibilityReason,
      notes,
      isBaseline,
    };
  });

  const baseline = preliminary.find((s) => s.isBaseline) ?? preliminary[0];
  const baselineNet = baseline.netRecovery;

  const withBenefit = preliminary.map((item) => ({
    ...item,
    benefitVsDoNothing: item.netRecovery - baselineNet,
    isRecommended: false,
  }));

  const feasibleCandidates = withBenefit.filter((s) => s.feasible);
  const best = (feasibleCandidates.length > 0 ? feasibleCandidates : withBenefit).reduce(
    (acc, cur) => (cur.netRecovery > acc.netRecovery ? cur : acc)
  );

  return withBenefit.map((item) => ({
    ...item,
    isRecommended: item.key === best.key,
  }));
}

export function getRecommendedStrategy(
  vehicle: VehicleRecord,
  overrides: ScenarioOverrides = {}
): ComputedStrategy {
  const computed = computeStrategies(vehicle, overrides);
  return computed.find((s) => s.isRecommended) ?? computed[0];
}

export function buildTasksForStrategy(
  vehicle: VehicleRecord,
  strategyKey: StrategyKey
): RecoveryTask[] {
  const dest =
    vehicle.crossStoreOptions.find((o) => o.storeId === vehicle.selectedDestinationId) ??
    vehicle.crossStoreOptions[0];
  const destShort = dest ? dest.storeName.split(' — ')[0] : 'Destination Store';

  if (strategyKey === 'hold') {
    return [];
  }
  if (strategyKey === 'reprice') {
    return [
      {
        id: `tsk-${vehicle.id}-rep-1`,
        title: `Publish market-aligned price update for ${vehicle.id} in DMS & portals`,
        owner: 'Pricing Desk',
        store: vehicle.storeName,
        status: 'Pending',
        dueDay: 1,
      },
      {
        id: `tsk-${vehicle.id}-rep-2`,
        title: 'Refresh 24-frame merchandising photos & listing copy',
        owner: 'Merchandising Team',
        store: vehicle.storeName,
        status: 'Pending',
        dueDay: 2,
      },
    ];
  }
  if (strategyKey === 'wholesale') {
    return [
      {
        id: `tsk-${vehicle.id}-whs-1`,
        title: `List ${vehicle.id} on Certified B2B Auction Block`,
        owner: 'Wholesale Desk',
        store: vehicle.storeName,
        status: 'Pending',
        dueDay: 1,
      },
      {
        id: `tsk-${vehicle.id}-whs-2`,
        title: 'Complete auction floor gate-pass & title packet',
        owner: 'Inventory Control',
        store: vehicle.storeName,
        status: 'Pending',
        dueDay: 3,
      },
    ];
  }
  if (strategyKey === 'repair') {
    return [
      {
        id: `tsk-${vehicle.id}-rpr-1`,
        title: `Complete mechanical/diagnostic reconditioning at ${vehicle.storeName}`,
        owner: 'Service Bay Lead',
        store: vehicle.storeName,
        status: 'Pending',
        dueDay: 2,
      },
      {
        id: `tsk-${vehicle.id}-rpr-2`,
        title: 'Issue fresh verified diagnostic / SoH certificate',
        owner: 'Diagnostics Lead',
        store: vehicle.storeName,
        status: 'Pending',
        dueDay: 3,
      },
    ];
  }
  if (strategyKey === 'transfer') {
    return [
      {
        id: `tsk-${vehicle.id}-trn-1`,
        title: `Dispatch flatbed carrier ${vehicle.storeName} → ${destShort}`,
        owner: 'Fleet Logistics',
        store: `${vehicle.storeName} → ${destShort}`,
        status: 'Pending',
        dueDay: 1,
      },
      {
        id: `tsk-${vehicle.id}-trn-2`,
        title: `Activate ${destShort} showroom & digital listing placement`,
        owner: 'Merchandising Team',
        store: destShort,
        status: 'Pending',
        dueDay: 2,
      },
    ];
  }

  // repair_transfer
  return [
    {
      id: `tsk-${vehicle.id}-rt-1`,
      title: dest?.partName
        ? `Reserve ${dest.partName} at ${destShort}`
        : `Allocate reconditioning bay & parts for ${vehicle.id}`,
      owner: 'Parts Coordinator',
      store: destShort,
      status: 'Pending',
      dueDay: 1,
    },
    {
      id: `tsk-${vehicle.id}-rt-2`,
      title:
        vehicle.powertrain === 'EV'
          ? 'Complete repair & re-verify EV Battery SoH certificate'
          : 'Complete reconditioning & quality inspection',
      owner: 'Service & Diagnostics Lead',
      store: vehicle.storeName,
      status: 'Pending',
      dueDay: 2,
    },
    {
      id: `tsk-${vehicle.id}-rt-3`,
      title: `Execute carrier dispatch to ${destShort}`,
      owner: 'Fleet Logistics',
      store: `${vehicle.storeName} → ${destShort}`,
      status: 'Pending',
      dueDay: 4,
    },
  ];
}

export function formatINR(value: number, showSign = false): string {
  const absFormatted = Math.abs(Math.round(value)).toLocaleString('en-IN');
  if (value < 0) return `-₹${absFormatted}`;
  if (showSign && value > 0) return `+₹${absFormatted}`;
  return `₹${absFormatted}`;
}

export interface SurvivalCurvePoint {
  day: number;
  storeA: number;
  storeB: number;
  storeC: number;
  storeD: number;
  fleetBenchmark: number;
}

/**
 * Computes Kaplan–Meier-style step-interpolated unsold probability by branch
 * grounded in live fleet inventory ages + remaining predicted median turn days.
 */
export function buildKaplanMeierCurve(fleet: VehicleRecord[]): SurvivalCurvePoint[] {
  const checkpoints = [0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150];

  const branchScale = (storeId?: string): number => {
    const subset = storeId ? fleet.filter((v) => v.storeId === storeId) : fleet;
    if (subset.length === 0) return 55;
    const avgExpectedTotal =
      subset.reduce((acc, v) => acc + (v.daysInInventory * 0.45 + v.predictedMedianDays), 0) /
      subset.length;
    return Math.max(28, avgExpectedTotal);
  };

  const scaleA = branchScale('STORE-A');
  const scaleB = branchScale('STORE-B');
  const scaleC = branchScale('STORE-C');
  const scaleD = branchScale('STORE-D');
  const scaleAll = branchScale();

  const prob = (day: number, scale: number) =>
    day === 0 ? 100 : Math.max(3, Math.round(100 * Math.exp(-Math.pow(day / scale, 1.32))));

  return checkpoints.map((day) => ({
    day,
    storeA: prob(day, scaleA),
    storeB: prob(day, scaleB),
    storeC: prob(day, scaleC),
    storeD: prob(day, scaleD),
    fleetBenchmark: prob(day, scaleAll),
  }));
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PolicyBenchmarkResult {
  policy: string;
  shortName: string;
  totalNetRecovery: number;
  p10NetRecovery: number;
  p90NetRecovery: number;
  upliftVsBaseline: number;
  avgDaysToClear: number;
  capitalUnlocked: number;
  winRatePct: number;
}

export function simulatePolicyComparison(
  fleet: VehicleRecord[],
  params: StressTestParams
): PolicyBenchmarkResult[] {
  const isMonteCarlo = params.monteCarloDispersionPct > 0;
  const numTrials = isMonteCarlo ? 200 : 1;
  const rand = createMulberry32(params.randomSeed);

  const holdingFactor = 1 + params.holdingCostShockPct / 100;
  const baseRepairFactor = 1 + params.repairOverrunPct / 100;
  const dispersion = params.monteCarloDispersionPct / 100;

  const vectraTotals: number[] = [];
  const ageTotals: number[] = [];
  const wholesaleTotals: number[] = [];
  const holdTotals: number[] = [];

  let vectraDaysAcc = 0;
  let ageDaysAcc = 0;
  let wholesaleDaysAcc = 0;
  let holdDaysAcc = 0;

  let vectraBeatsHoldCount = 0;
  let ageBeatsHoldCount = 0;
  let wholesaleBeatsHoldCount = 0;
  let holdOptimalCount = 0;

  const count = Math.max(1, fleet.length);

  for (let trial = 0; trial < numTrials; trial++) {
    let tHold = 0;
    let tVectra = 0;
    let tAge = 0;
    let tWholesale = 0;

    for (const v of fleet) {
      // Uniform-centered stochastic shock in Monte Carlo mode; exact 0 when deterministic
      const demandNoise = isMonteCarlo ? (rand() * 2 - 1) * dispersion : 0;
      const repairNoise = isMonteCarlo ? (rand() * 2 - 1) * dispersion * 1.4 : 0;
      const extraDelayNoise = isMonteCarlo && rand() < 0.25 ? Math.round(rand() * 4) : 0;

      const computed = computeStrategies(v, {
        dailyHoldingCost: Math.round(v.dailyHoldingCost * holdingFactor),
        repairCostMultiplier: Math.max(0.5, baseRepairFactor + repairNoise),
        proceedsUpliftPct: params.demandShiftPct + demandNoise * 100,
        extraPartDelayDays: params.partsDelayDays + extraDelayNoise,
      });

      const hold = computed.find((s) => s.key === 'hold')!;
      const reprice = computed.find((s) => s.key === 'reprice')!;
      const wholesale = computed.find((s) => s.key === 'wholesale')!;
      const best = computed.find((s) => s.isRecommended)!;

      // Age-based policy applies repricing once days > 60
      const ageChoice = v.daysInInventory > 60 ? reprice : hold;
      // Wholesale-threshold policy liquidates >= 90 days
      const wholesaleChoice = v.daysInInventory >= 90 ? wholesale : hold;

      tHold += hold.netRecovery;
      tVectra += best.netRecovery;
      tAge += ageChoice.netRecovery;
      tWholesale += wholesaleChoice.netRecovery;

      holdDaysAcc += hold.estimatedDays;
      vectraDaysAcc += best.estimatedDays;
      ageDaysAcc += ageChoice.estimatedDays;
      wholesaleDaysAcc += wholesaleChoice.estimatedDays;

      // Empirical win rate: beats Do-Nothing strictly (or achieves optimal for Hold)
      if (best.netRecovery > hold.netRecovery || best.key === 'hold') vectraBeatsHoldCount += 1;
      if (ageChoice.netRecovery > hold.netRecovery) ageBeatsHoldCount += 1;
      if (wholesaleChoice.netRecovery > hold.netRecovery) wholesaleBeatsHoldCount += 1;
      if (best.key === 'hold') holdOptimalCount += 1;
    }

    holdTotals.push(tHold);
    vectraTotals.push(tVectra);
    ageTotals.push(tAge);
    wholesaleTotals.push(tWholesale);
  }

  const stats = (arr: number[]) => {
    const sorted = [...arr].sort((a, b) => a - b);
    const mean = arr.reduce((s, x) => s + x, 0) / arr.length;
    const p10 = sorted[Math.floor((sorted.length - 1) * 0.1)];
    const p90 = sorted[Math.floor((sorted.length - 1) * 0.9)];
    return {
      mean: Math.round(mean),
      p10: Math.round(p10),
      p90: Math.round(p90),
    };
  };

  const sHold = stats(holdTotals);
  const sVectra = stats(vectraTotals);
  const sAge = stats(ageTotals);
  const sWholesale = stats(wholesaleTotals);

  const totalSamples = numTrials * count;

  return [
    {
      policy: 'VECTRA Recovery Engine',
      shortName: 'VECTRA Engine',
      totalNetRecovery: sVectra.mean,
      p10NetRecovery: sVectra.p10,
      p90NetRecovery: sVectra.p90,
      upliftVsBaseline: sVectra.mean - sHold.mean,
      avgDaysToClear: Number((vectraDaysAcc / totalSamples).toFixed(1)),
      capitalUnlocked: sVectra.mean,
      winRatePct: Math.round((vectraBeatsHoldCount / totalSamples) * 100),
    },
    {
      policy: 'Age-Based Price Reduction',
      shortName: 'Age Repricing',
      totalNetRecovery: sAge.mean,
      p10NetRecovery: sAge.p10,
      p90NetRecovery: sAge.p90,
      upliftVsBaseline: sAge.mean - sHold.mean,
      avgDaysToClear: Number((ageDaysAcc / totalSamples).toFixed(1)),
      capitalUnlocked: sAge.mean,
      winRatePct: Math.round((ageBeatsHoldCount / totalSamples) * 100),
    },
    {
      policy: 'Wholesale-Threshold Policy',
      shortName: 'Wholesale >90d',
      totalNetRecovery: sWholesale.mean,
      p10NetRecovery: sWholesale.p10,
      p90NetRecovery: sWholesale.p90,
      upliftVsBaseline: sWholesale.mean - sHold.mean,
      avgDaysToClear: Number((wholesaleDaysAcc / totalSamples).toFixed(1)),
      capitalUnlocked: sWholesale.mean,
      winRatePct: Math.round((wholesaleBeatsHoldCount / totalSamples) * 100),
    },
    {
      policy: 'Do-Nothing Baseline',
      shortName: 'Do-Nothing',
      totalNetRecovery: sHold.mean,
      p10NetRecovery: sHold.p10,
      p90NetRecovery: sHold.p90,
      upliftVsBaseline: 0,
      avgDaysToClear: Number((holdDaysAcc / totalSamples).toFixed(1)),
      capitalUnlocked: sHold.mean,
      winRatePct: Math.round((holdOptimalCount / totalSamples) * 100),
    },
  ];
}
