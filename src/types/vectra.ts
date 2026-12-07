export type RiskTier = 'Critical' | 'At Risk' | 'Nominal';

export type PowertrainType = 'EV' | 'Hybrid' | 'ICE';

export type VehicleCategory =
  | 'SUV'
  | 'Sedan'
  | 'Hatchback'
  | 'EV Crossover'
  | 'MPV';

export type VehicleOperationalStatus =
  | 'Available'
  | 'Reserved'
  | 'Under Repair'
  | 'In Transit'
  | 'Sold';

export type StrategyKey =
  | 'hold'
  | 'reprice'
  | 'repair'
  | 'transfer'
  | 'repair_transfer'
  | 'wholesale';

export type ApprovalStatus =
  | 'Pending Approval'
  | 'Approved'
  | 'Rejected'
  | 'Reassessment Required';

export type RecoveryCaseLifecycleStatus =
  | 'Draft'
  | 'Submitted for Review'
  | 'Under Manager Review'
  | 'Approved'
  | 'Rejected'
  | 'Revision Requested'
  | 'Execution in Progress'
  | 'Completed'
  | 'Outcome Recorded';

export type RecoveryProblemCategory =
  | 'Slow-Moving / Over-Aged Inventory'
  | 'Mechanical / Repair Required'
  | 'Missing Parts / Sourcing Delay'
  | 'Pricing Mismatch'
  | 'Low Local Branch Demand'
  | 'Missing or Outdated Documentation'
  | 'Inspection / Diagnostic Failure'
  | 'Transfer Candidate'
  | 'Wholesale / Liquidation Candidate'
  | 'Other';

export type UserRole = 'MANAGER' | 'EMPLOYEE';

export type AccountStatus = 'Active' | 'Deactivated';

export type PipelineStage =
  | 'Identified'
  | 'Diagnosed'
  | 'Recommended'
  | 'Awaiting Approval'
  | 'Executing';

export type OperatorRole = 'General Manager' | 'Inventory Analyst';

export type WeekdayKey = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';

export interface DailyOpeningHours {
  open: string;
  close: string;
  closed?: boolean;
}

export interface StoreCoordinates {
  lat: number;
  lng: number;
}

export interface OrganizationInfo {
  id: string;
  name: string;
  region: string;
}

export interface UserAccount {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: UserRole;
  assignedStoreIds: string[];
  status: AccountStatus;
  phone?: string;
  jobTitle?: string;
  hasPassword: boolean;
  hasPendingInvite: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface SessionUser {
  id: string;
  organizationId: string;
  organizationName: string;
  name: string;
  email: string;
  role: UserRole;
  assignedStoreIds: string[];
}

export interface VehicleDocument {
  id: string;
  name: string;
  category: 'Inspection' | 'Battery SoH' | 'Service' | 'Title' | 'Other';
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string;
  uploadedAt: string;
  url: string;
}

export interface ShapBlocker {
  id: string;
  factor: string;
  category: 'Pricing' | 'Demand' | 'Listing' | 'Condition' | 'Stale Evidence';
  impactDays: number;
  ruleCode: string;
  evidence: string;
  severity: 'High' | 'Medium' | 'Low';
}

export interface DiagnosticEvidence {
  reportId: string;
  extractedAt: string;
  reportAgeDays: number;
  freshness: 'Fresh' | 'Stale' | 'Missing';
  completenessScore: number;
  consistencyCheck: 'Passed' | 'Mismatch';
  batterySoH?: number;
  batteryChemistry?: string;
  thermalHealth?: string;
  odometerAtReport: number;
  currentOdometer: number;
  anomalyFlag: boolean;
  anomalyReason?: string;
  ocrConfidence: number;
}

export interface CrossStoreOption {
  storeId: string;
  storeName: string;
  city: string;
  segmentDemandIndex: number;
  expectedDaysAtStore: number;
  transferCost: number;
  transitDays: number;
  hasRequiredPart: boolean;
  partName?: string;
  partEtaDays?: number;
  compositeScore: number;
  feasible: boolean;
  rationale: string;
}

export interface StrategyBaseSpec {
  key: StrategyKey;
  label: string;
  expectedProceeds: number;
  estimatedDays: number;
  repairCost: number;
  transferCost: number;
  actionCost: number;
  usesRepair: boolean;
  usesTransfer: boolean;
  feasible: boolean;
  infeasibilityReason?: string;
  notes: string;
}

export interface ComputedStrategy extends StrategyBaseSpec {
  holdingCost: number;
  netRecovery: number;
  benefitVsDoNothing: number;
  isRecommended: boolean;
  isBaseline: boolean;
}

export interface RecoveryTask {
  id: string;
  title: string;
  owner: string;
  assignedEmployeeId?: string;
  store: string;
  status: 'Pending' | 'In Progress' | 'Completed';
  dueDay: number;
  completionNotes?: string;
  evidenceDocId?: string;
  completedAt?: string;
}

export interface CaseEvent {
  id: string;
  timestamp: string;
  actor: string;
  eventType:
    | 'Detection'
    | 'Verification'
    | 'Discovery'
    | 'Decision'
    | 'Approval'
    | 'Rejection'
    | 'Reassessment'
    | 'Execution';
  summary: string;
}

export interface VehicleRecord {
  id: string;
  organizationId?: string;
  vin: string;
  registrationNumber?: string;
  make?: string;
  modelName: string;
  variant?: string;
  trim: string;
  year: number;
  powertrain: PowertrainType;
  vehicleCategory?: VehicleCategory;
  storeId: string;
  storeName: string;
  selectedDestinationId?: string;
  acquisitionDate?: string;
  inventoryDate?: string;
  acquisitionCost?: number;
  vehicleCondition?: string;
  operationalStatus?: VehicleOperationalStatus;
  daysInInventory: number;
  riskTier: RiskTier;
  predictedMedianDays: number;
  confidenceInterval: [number, number];
  dailyHoldingCost: number;
  listPrice: number;
  marketBenchmarkPrice: number;
  anomalyScore: number;
  imageUrl?: string;
  documents?: VehicleDocument[];
  assignedEmployeeId?: string;
  updatedAt?: string;
  blockers: ShapBlocker[];
  diagnostic: DiagnosticEvidence;
  crossStoreOptions: CrossStoreOption[];
  strategies: StrategyBaseSpec[];
  approvalStatus: ApprovalStatus;
  rejectionReason?: string;
  tasks: RecoveryTask[];
  events: CaseEvent[];
}

export interface StoreBranch {
  id: string;
  organizationId?: string;
  name: string;
  city: string;
  address?: string;
  phone?: string;
  email?: string;
  managerName?: string;
  status?: 'Active' | 'Inactive';
  createdAt?: string;
  coordinates?: StoreCoordinates;
  timezone?: string;
  openingHours?: Record<WeekdayKey, DailyOpeningHours>;
  evDemandIndex: number;
  suvDemandIndex: number;
  sedanDemandIndex: number;
  serviceBayUtilization: number;
  partsInStock: string[];
  avgTurnDays: number;
  activeAgedUnits: number;
  inventoryCounts?: {
    total: number;
    available: number;
    reserved: number;
    underRepair: number;
    inTransit: number;
    sold: number;
  };
}

export interface PartsInventoryItem {
  id: string;
  organizationId: string;
  storeId: string;
  storeName: string;
  partCode: string;
  partName: string;
  category: string;
  compatibleCategories: VehicleCategory[];
  quantity: number;
  unitPrice: number;
  leadTimeDays: number;
  availability: 'In Stock' | 'Low Stock' | 'Out of Stock' | 'Delayed';
  sourceType: 'Store Stock' | 'Demo Supplier Catalog';
  supplierNote?: string;
}

export interface VehicleInspectionRecord {
  exteriorCondition: string;
  interiorCondition: string;
  mechanicalCondition: string;
  electricalCondition: string;
  batteryCondition?: string;
  tyreCondition: string;
  documentationStatus: string;
  faults: string;
  requiredRepairs: string;
  missingParts: string;
  estimatedRepairCost: number;
  estimatedRepairDays: number;
  pricingDemandNotes: string;
  ageingReasons: string;
  blockerTags: string[];
  inspectedBy: string;
  inspectedAt: string;
}

export interface RecoveryCaseDecisionSnapshot {
  recommendedKey: StrategyKey;
  recommendedLabel: string;
  selectedKey: StrategyKey;
  selectedLabel: string;
  expectedProceeds: number;
  holdingCost: number;
  actionCost: number;
  netRecovery: number;
  benefitVsDoNothing: number;
  estimatedDays: number;
  computedAt: string;
}

export interface RecoveryCase {
  id: string;
  organizationId: string;
  vehicleId: string;
  vehicleModelName: string;
  originatingStoreId: string;
  originatingStoreName: string;
  createdByUserId: string;
  createdByName: string;
  status: RecoveryCaseLifecycleStatus;
  problemCategory: RecoveryProblemCategory;
  description: string;
  interventionReason: string;
  observations: string;
  evidenceDocIds: string[];
  inspection?: VehicleInspectionRecord;
  selectedStrategyKey?: StrategyKey;
  selectedDestinationStoreId?: string;
  selectedPartsSourceId?: string;
  partsPlanNote?: string;
  estimatedCost?: number;
  estimatedTimelineDays?: number;
  strategyRationale?: string;
  decisionSnapshot?: RecoveryCaseDecisionSnapshot;
  managerReview?: {
    reviewerId: string;
    reviewerName: string;
    reviewedAt: string;
    decision: 'Approved' | 'Rejected' | 'Revision Requested';
    reason?: string;
  };
  executionUpdates: Array<{
    id: string;
    timestamp: string;
    actorId: string;
    actorName: string;
    stage: 'Execution in Progress' | 'Completed';
    note: string;
    evidenceDocIds?: string[];
  }>;
  finalOutcome?: {
    recordedAt: string;
    recordedById: string;
    recordedByName: string;
    actualSaleProceeds: number;
    actualTotalCost: number;
    actualRecoveryNet: number;
    daysToClose: number;
    outcomeNotes: string;
  };
  statusHistory: Array<{
    id: string;
    timestamp: string;
    actorId: string;
    actorName: string;
    actorRole: UserRole | 'SYSTEM';
    fromStatus?: RecoveryCaseLifecycleStatus;
    toStatus: RecoveryCaseLifecycleStatus;
    note?: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export type AuditCategory =
  | 'Authentication'
  | 'Employee'
  | 'Store'
  | 'Vehicle'
  | 'Import'
  | 'Decision'
  | 'Approval'
  | 'Task'
  | 'Report'
  | 'Assumptions'
  | 'RecoveryCase'
  | 'Parts';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  organizationId: string;
  userId: string;
  userName: string;
  userRole: UserRole | 'SYSTEM';
  action: string;
  category: AuditCategory;
  affectedRecordId: string;
  affectedRecordLabel: string;
  storeId?: string;
  storeName?: string;
  previousValue?: string;
  newValue?: string;
  details?: string;
}

export interface ScenarioOverrides {
  dailyHoldingCost?: number;
  repairCostMultiplier?: number;
  proceedsUpliftPct?: number;
  extraPartDelayDays?: number;
}

export interface StressTestParams {
  holdingCostShockPct: number;
  repairOverrunPct: number;
  partsDelayDays: number;
  demandShiftPct: number;
  monteCarloDispersionPct: number;
  randomSeed: number;
}

export interface GroundedBriefResponse {
  executiveSummary: string;
  keyDrivers: string[];
  risksAndAssumptions: string[];
}

export interface CsvImportPreviewRow {
  rowNumber: number;
  id: string;
  vin: string;
  modelName: string;
  trim: string;
  year: number;
  powertrain: PowertrainType;
  storeId: string;
  daysInInventory: number;
  listPrice: number;
  marketBenchmarkPrice: number;
  dailyHoldingCost: number;
  valid: boolean;
  errors: string[];
}

export interface ManagerReportPayload {
  generatedAt: string;
  organizationName: string;
  filters: { storeId: string; from?: string; to?: string };
  executiveSummary: {
    totalStores: number;
    activeStores: number;
    totalVehicles: number;
    healthyVehicles: number;
    atRiskVehicles: number;
    criticalVehicles: number;
    pendingApprovals: number;
    totalPotentialUplift: number;
    realisedUplift: number;
    trappedCapital: number;
  };
  storePerformance: Array<{
    storeId: string;
    storeName: string;
    city: string;
    status: string;
    vehicleCount: number;
    agedCount: number;
    criticalCount: number;
    avgDaysHeld: number;
    expectedUplift: number;
    realisedUplift: number;
  }>;
  vehicleIntelligence: {
    vehicles: Array<{
      id: string;
      modelName: string;
      storeName: string;
      daysInInventory: number;
      predictedMedianDays: number;
      riskTier: RiskTier;
      anomalyScore: number;
      topBlocker: string;
      recommendedStrategy: string;
      expectedNetRecovery: number;
      expectedUplift: number;
      approvalStatus: ApprovalStatus;
    }>;
    modelBenchmarks: {
      maeDays: number;
      cIndex: number;
      precisionAt10Pct: number;
      note: string;
    };
  };
  recoveryPerformance: {
    totalExpectedNetRecovery: number;
    totalHoldingCost: number;
    totalRepairSpend: number;
    totalTransferSpend: number;
    totalExpectedUplift: number;
    totalRealisedUplift: number;
    strategyCounts: Record<string, number>;
  };
  employeeOperations: {
    totalEmployees: number;
    activeEmployees: number;
    totalTasks: number;
    completedTasks: number;
    pendingTasks: number;
    overdueTasks: number;
    workload: Array<{
      employeeId: string;
      name: string;
      role: UserRole;
      assignedStores: string;
      assignedTasks: number;
      completedTasks: number;
      overdueTasks: number;
    }>;
  };
  auditSummary: AuditLogEntry[];
}
