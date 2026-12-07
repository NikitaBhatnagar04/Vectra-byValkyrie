import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  FilePlus2,
  FileUp,
  Lock,
  MapPin,
  PackageSearch,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react';
import { computeStrategies, formatINR } from '../engine/decisionEngine';
import type {
  GroundedBriefResponse,
  PartsInventoryItem,
  RecoveryCase,
  RecoveryCaseLifecycleStatus,
  RecoveryProblemCategory,
  SessionUser,
  StoreBranch,
  StrategyKey,
  VehicleCategory,
  VehicleDocument,
  VehicleInspectionRecord,
  VehicleRecord,
} from '../types/vectra';
import { calculateStraightLineKm } from '../utils/geoAndHours';
import { RiskStatus, VehicleImage } from './ui/VectraUI';

export type WorkspaceActionFocus =
  | 'new_case'
  | 'diagnose'
  | 'sourcing'
  | 'submit_plan';

interface RecoveryWorkspaceProps {
  user: SessionUser;
  authToken: string;
  fleet: VehicleRecord[];
  stores: StoreBranch[];
  networkBranches: StoreBranch[];
  recoveryCases: RecoveryCase[];
  partsInventory: PartsInventoryItem[];
  initialFocus?: WorkspaceActionFocus;
  initialVehicleId?: string;
  onOpenAddVehicle: () => void;
  onInspectVehicle: (vehicleId: string) => void;
  onUploadDocument: (
    vehicleId: string,
    file: File,
    category: VehicleDocument['category'],
    isImage: boolean
  ) => Promise<void>;
  onCreateRecoveryCase: (payload: {
    vehicleId: string;
    problemCategory: RecoveryProblemCategory;
    description: string;
    interventionReason: string;
    observations: string;
    evidenceDocIds?: string[];
    inspection?: Omit<VehicleInspectionRecord, 'inspectedBy' | 'inspectedAt'>;
    selectedStrategyKey?: StrategyKey;
    selectedDestinationStoreId?: string;
    selectedPartsSourceId?: string;
    partsPlanNote?: string;
    estimatedCost?: number;
    estimatedTimelineDays?: number;
    strategyRationale?: string;
    submitImmediately?: boolean;
    approveImmediately?: boolean;
  }) => Promise<RecoveryCase | null>;
  onUpdateRecoveryCase: (
    caseId: string,
    payload: {
      problemCategory?: RecoveryProblemCategory;
      description?: string;
      interventionReason?: string;
      observations?: string;
      evidenceDocIds?: string[];
      inspection?: Omit<VehicleInspectionRecord, 'inspectedBy' | 'inspectedAt'>;
      selectedStrategyKey?: StrategyKey;
      selectedDestinationStoreId?: string;
      selectedPartsSourceId?: string;
      partsPlanNote?: string;
      estimatedCost?: number;
      estimatedTimelineDays?: number;
      strategyRationale?: string;
    }
  ) => Promise<RecoveryCase | null>;
  onSubmitRecoveryCase: (
    caseId: string,
    payload?: {
      selectedStrategyKey?: StrategyKey;
      selectedDestinationStoreId?: string;
      selectedPartsSourceId?: string;
      partsPlanNote?: string;
      strategyRationale?: string;
    }
  ) => Promise<RecoveryCase | null>;
  onReviewRecoveryCase: (
    caseId: string,
    decision: 'Under Manager Review' | 'Approved' | 'Rejected' | 'Revision Requested',
    reason?: string
  ) => Promise<RecoveryCase | null>;
  onLogExecution: (
    caseId: string,
    stage: 'Execution in Progress' | 'Completed',
    note: string
  ) => Promise<RecoveryCase | null>;
  onRecordOutcome: (
    caseId: string,
    payload: {
      actualSaleProceeds: number;
      actualTotalCost: number;
      daysToClose: number;
      outcomeNotes: string;
      markVehicleSold?: boolean;
    }
  ) => Promise<RecoveryCase | null>;
  onCreatePart: (payload: {
    storeId: string;
    partCode: string;
    partName: string;
    category: string;
    compatibleCategories: VehicleCategory[];
    quantity: number;
    unitPrice: number;
    leadTimeDays: number;
  }) => Promise<boolean>;
}

const PROBLEM_CATEGORIES: RecoveryProblemCategory[] = [
  'Slow-Moving / Over-Aged Inventory',
  'Mechanical / Repair Required',
  'Missing Parts / Sourcing Delay',
  'Pricing Mismatch',
  'Low Local Branch Demand',
  'Missing or Outdated Documentation',
  'Inspection / Diagnostic Failure',
  'Transfer Candidate',
  'Wholesale / Liquidation Candidate',
  'Other',
];

const STATUS_STYLE: Record<RecoveryCaseLifecycleStatus, string> = {
  Draft: 'text-slate-700',
  'Submitted for Review': 'text-[#1D4ED8]',
  'Under Manager Review': 'text-[#1D4ED8]',
  Approved: 'text-emerald-700',
  Rejected: 'text-red-700',
  'Revision Requested': 'text-[#C2410C]',
  'Execution in Progress': 'text-[#EA580C]',
  Completed: 'text-emerald-700',
  'Outcome Recorded': 'text-[#0B1742]',
};

type ListFilter =
  | 'all'
  | 'mine'
  | 'drafts'
  | 'review'
  | 'revision'
  | 'executing'
  | 'completed';

export function RecoveryWorkspace({
  user,
  authToken,
  fleet,
  stores,
  networkBranches,
  recoveryCases,
  partsInventory,
  initialFocus = 'new_case',
  initialVehicleId,
  onOpenAddVehicle,
  onInspectVehicle,
  onUploadDocument,
  onCreateRecoveryCase,
  onUpdateRecoveryCase,
  onSubmitRecoveryCase,
  onReviewRecoveryCase,
  onLogExecution,
  onRecordOutcome,
  onCreatePart,
}: RecoveryWorkspaceProps) {
  const isManager = user.role === 'MANAGER';
  const [actionFocus, setActionFocus] = useState<WorkspaceActionFocus>(initialFocus);
  const [listFilter, setListFilter] = useState<ListFilter>('all');

  // Vehicle search before creating a case
  const [vehicleSearch, setVehicleSearch] = useState('');
  const [searchResults, setSearchResults] = useState<VehicleRecord[] | null>(null);
  const [searchingVehicles, setSearchingVehicles] = useState(false);

  // Active case vs New Case mode
  // Employees default to an editable Draft/Revision Requested case or 'NEW' so they can immediately build & submit plans
  const [activeCaseId, setActiveCaseId] = useState<string | 'NEW'>(() => {
    if (user.role !== 'MANAGER') {
      const editable = recoveryCases.find(
        (c) => c.status === 'Draft' || c.status === 'Revision Requested'
      );
      return editable ? editable.id : 'NEW';
    }
    return recoveryCases[0]?.id ?? 'NEW';
  });
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(
    initialVehicleId || recoveryCases[0]?.vehicleId || fleet[0]?.id || ''
  );
  const [selectedEvidenceDocIds, setSelectedEvidenceDocIds] = useState<string[]>([]);

  // Case core form fields
  const [problemCategory, setProblemCategory] = useState<RecoveryProblemCategory>(
    'Slow-Moving / Over-Aged Inventory'
  );
  const [description, setDescription] = useState('');
  const [interventionReason, setInterventionReason] = useState('');
  const [observations, setObservations] = useState('');

  // Physical & technical diagnosis fields
  const [exteriorCondition, setExteriorCondition] = useState('Clean — minor lot dust');
  const [interiorCondition, setInteriorCondition] = useState('Clean — odor free');
  const [mechanicalCondition, setMechanicalCondition] = useState('Operational — routine check');
  const [electricalCondition, setElectricalCondition] = useState('Checked — no warning codes');
  const [batteryCondition, setBatteryCondition] = useState('94% SoH nominal');
  const [tyreCondition, setTyreCondition] = useState('75% tread remaining');
  const [documentationStatus, setDocumentationStatus] = useState('Title & RC verified');
  const [faults, setFaults] = useState('');
  const [requiredRepairs, setRequiredRepairs] = useState('');
  const [missingParts, setMissingParts] = useState('');
  const [estimatedRepairCost, setEstimatedRepairCost] = useState(0);
  const [estimatedRepairDays, setEstimatedRepairDays] = useState(2);
  const [pricingDemandNotes, setPricingDemandNotes] = useState('');
  const [ageingReasons, setAgeingReasons] = useState('');
  const [blockerTagsText, setBlockerTagsText] = useState('');

  // Sourcing & Plan Builder
  const [partQuery, setPartQuery] = useState('');
  const [discoveredParts, setDiscoveredParts] = useState<PartsInventoryItem[]>(partsInventory);
  const [partsLoading, setPartsLoading] = useState(false);
  const [selectedPartsSourceId, setSelectedPartsSourceId] = useState<string>('');
  const [partsPlanNote, setPartsPlanNote] = useState('');
  const [selectedDestinationStoreId, setSelectedDestinationStoreId] = useState<string>('');
  const [selectedStrategyKey, setSelectedStrategyKey] = useState<StrategyKey>('reprice');
  const [strategyRationale, setStrategyRationale] = useState('');

  // Add part mini-form
  const [showAddPart, setShowAddPart] = useState(false);
  const [newPartStoreId, setNewPartStoreId] = useState(stores[0]?.id ?? '');
  const [newPartCode, setNewPartCode] = useState('');
  const [newPartName, setNewPartName] = useState('');
  const [newPartPrice, setNewPartPrice] = useState(6500);
  const [newPartQty, setNewPartQty] = useState(2);

  // Review / Execution / Outcome forms
  const [reviewReason, setReviewReason] = useState('');
  const [execStage, setExecStage] = useState<'Execution in Progress' | 'Completed'>(
    'Execution in Progress'
  );
  const [execNote, setExecNote] = useState('');
  const [actualProceeds, setActualProceeds] = useState(0);
  const [actualCost, setActualCost] = useState(0);
  const [daysToClose, setDaysToClose] = useState(14);
  const [outcomeNotes, setOutcomeNotes] = useState('');
  const [markSold, setMarkSold] = useState(true);

  // AI brief + loading flags
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [briefData, setBriefData] = useState<GroundedBriefResponse | null>(null);

  useEffect(() => {
    setActionFocus(initialFocus);
    if (!isManager && (initialFocus === 'submit_plan' || initialFocus === 'new_case')) {
      const current = recoveryCases.find((c) => c.id === activeCaseId);
      const isCurrentEditable =
        !current ||
        current.status === 'Draft' ||
        current.status === 'Revision Requested';
      if (!isCurrentEditable) {
        const editable = recoveryCases.find(
          (c) => c.status === 'Draft' || c.status === 'Revision Requested'
        );
        setActiveCaseId(editable ? editable.id : 'NEW');
      }
    }
  }, [initialFocus]);

  useEffect(() => {
    if (initialVehicleId) {
      setSelectedVehicleId(initialVehicleId);
      const matchingCase = recoveryCases.find((c) => c.vehicleId === initialVehicleId);
      if (matchingCase) {
        setActiveCaseId(matchingCase.id);
      } else {
        setActiveCaseId('NEW');
      }
    }
  }, [initialVehicleId]);

  const activeCase = useMemo(
    () =>
      activeCaseId === 'NEW'
        ? null
        : recoveryCases.find((c) => c.id === activeCaseId) ?? null,
    [activeCaseId, recoveryCases]
  );

  const activeVehicle = useMemo(() => {
    const targetId = activeCase ? activeCase.vehicleId : selectedVehicleId;
    return fleet.find((v) => v.id === targetId) ?? fleet[0] ?? null;
  }, [activeCase, selectedVehicleId, fleet]);

  // Populate editor form whenever switching active case
  useEffect(() => {
    setBriefData(null);
    setBriefError(null);
    if (activeCase) {
      setSelectedVehicleId(activeCase.vehicleId);
      setProblemCategory(activeCase.problemCategory);
      setDescription(activeCase.description);
      setInterventionReason(activeCase.interventionReason);
      setObservations(activeCase.observations);
      if (activeCase.inspection) {
        setExteriorCondition(activeCase.inspection.exteriorCondition);
        setInteriorCondition(activeCase.inspection.interiorCondition);
        setMechanicalCondition(activeCase.inspection.mechanicalCondition);
        setElectricalCondition(activeCase.inspection.electricalCondition);
        setBatteryCondition(activeCase.inspection.batteryCondition ?? '');
        setTyreCondition(activeCase.inspection.tyreCondition);
        setDocumentationStatus(activeCase.inspection.documentationStatus);
        setFaults(activeCase.inspection.faults);
        setRequiredRepairs(activeCase.inspection.requiredRepairs);
        setMissingParts(activeCase.inspection.missingParts);
        setEstimatedRepairCost(activeCase.inspection.estimatedRepairCost);
        setEstimatedRepairDays(activeCase.inspection.estimatedRepairDays);
        setPricingDemandNotes(activeCase.inspection.pricingDemandNotes);
        setAgeingReasons(activeCase.inspection.ageingReasons);
        setBlockerTagsText(activeCase.inspection.blockerTags.join(', '));
      } else {
        setFaults('');
        setRequiredRepairs('');
        setMissingParts('');
        setEstimatedRepairCost(0);
        setEstimatedRepairDays(2);
        setPricingDemandNotes('');
        setAgeingReasons('');
        setBlockerTagsText('');
      }
      setSelectedStrategyKey(activeCase.selectedStrategyKey ?? 'reprice');
      setSelectedDestinationStoreId(activeCase.selectedDestinationStoreId ?? '');
      setSelectedPartsSourceId(activeCase.selectedPartsSourceId ?? '');
      setPartsPlanNote(activeCase.partsPlanNote ?? '');
      setStrategyRationale(activeCase.strategyRationale ?? '');
      setActualProceeds(activeCase.decisionSnapshot?.expectedProceeds ?? 19500);
      setActualCost(activeCase.decisionSnapshot?.actionCost ?? 0);
      setDaysToClose(activeCase.decisionSnapshot?.estimatedDays ?? 14);
    } else if (activeVehicle) {
      setProblemCategory(
        activeVehicle.blockers[0]?.category === 'Pricing'
          ? 'Pricing Mismatch'
          : activeVehicle.blockers[0]?.category === 'Condition'
            ? 'Mechanical / Repair Required'
            : 'Slow-Moving / Over-Aged Inventory'
      );
      setDescription(
        activeVehicle.blockers[0]?.evidence ??
          `${activeVehicle.id} held ${activeVehicle.daysInInventory} days at ${activeVehicle.storeName}; requires structured intervention.`
      );
      setInterventionReason(
        `Projected ${activeVehicle.predictedMedianDays}d remaining turn at ${formatINR(activeVehicle.dailyHoldingCost)}/day holding cost.`
      );
      setObservations(activeVehicle.vehicleCondition ?? '');
      setSelectedDestinationStoreId(activeVehicle.selectedDestinationId ?? '');
      const rec = computeStrategies(activeVehicle).find((s) => s.isRecommended);
      if (rec) {
        setSelectedStrategyKey(rec.key);
        setStrategyRationale(rec.notes);
      }
    }
    if (activeVehicle) {
      const allDocIds = (activeVehicle.documents ?? []).map((d) => d.id);
      if (activeCase && activeCase.evidenceDocIds.length > 0) {
        const merged = Array.from(new Set([...activeCase.evidenceDocIds, ...allDocIds]));
        setSelectedEvidenceDocIds(merged);
      } else {
        setSelectedEvidenceDocIds(allDocIds);
      }
    } else {
      setSelectedEvidenceDocIds([]);
    }
  }, [activeCase?.id, activeVehicle?.id, activeVehicle?.documents?.length]);

  // Employee edit lock rule
  const isLockedForCurrentUser = useMemo(() => {
    if (!activeCase) return false;
    if (isManager) {
      return activeCase.status === 'Outcome Recorded';
    }
    return (
      activeCase.status !== 'Draft' &&
      activeCase.status !== 'Revision Requested'
    );
  }, [activeCase, isManager]);

  // Compute deterministic strategy matrix reflecting selected destination
  const computedStrategies = useMemo(() => {
    if (!activeVehicle) return [];
    const draftVehicle: VehicleRecord = selectedDestinationStoreId
      ? { ...activeVehicle, selectedDestinationId: selectedDestinationStoreId }
      : activeVehicle;
    return computeStrategies(draftVehicle);
  }, [activeVehicle, selectedDestinationStoreId]);

  const selectedStrategyObj = useMemo(
    () =>
      computedStrategies.find((s) => s.key === selectedStrategyKey) ??
      computedStrategies.find((s) => s.isRecommended) ??
      computedStrategies[0],
    [computedStrategies, selectedStrategyKey]
  );

  // Live parts discovery search via /api/parts?mode=discover
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      setPartsLoading(true);
      try {
        const res = await fetch(
          `/api/parts?mode=discover&q=${encodeURIComponent(partQuery)}`,
          { headers: { Authorization: `Bearer ${authToken}` } }
        );
        const data = await res.json();
        if (active && res.ok && Array.isArray(data.parts)) {
          setDiscoveredParts(data.parts as PartsInventoryItem[]);
        }
      } catch {
        // fallback to prop partsInventory
      } finally {
        if (active) setPartsLoading(false);
      }
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [partQuery, authToken, partsInventory]);

  // Vehicle search before adding new vehicle
  const handleVehicleSearch = async (query: string) => {
    setVehicleSearch(query);
    if (!query.trim()) {
      setSearchResults(null);
      return;
    }
    setSearchingVehicles(true);
    try {
      const res = await fetch(
        `/api/vehicles/search?q=${encodeURIComponent(query)}`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      );
      const data = await res.json();
      if (res.ok && Array.isArray(data.vehicles)) {
        setSearchResults(data.vehicles as VehicleRecord[]);
      }
    } finally {
      setSearchingVehicles(false);
    }
  };

  const visibleSearchFleet = searchResults ?? fleet;

  const filteredCases = useMemo(() => {
    return recoveryCases.filter((c) => {
      if (listFilter === 'mine') return c.createdByUserId === user.id;
      if (listFilter === 'drafts') return c.status === 'Draft';
      if (listFilter === 'review')
        return (
          c.status === 'Submitted for Review' ||
          c.status === 'Under Manager Review'
        );
      if (listFilter === 'revision') return c.status === 'Revision Requested';
      if (listFilter === 'executing')
        return c.status === 'Approved' || c.status === 'Execution in Progress';
      if (listFilter === 'completed')
        return c.status === 'Completed' || c.status === 'Outcome Recorded';
      return true;
    });
  }, [recoveryCases, listFilter, user.id]);

  const buildInspectionPayload = (): Omit<
    VehicleInspectionRecord,
    'inspectedBy' | 'inspectedAt'
  > => ({
    exteriorCondition,
    interiorCondition,
    mechanicalCondition,
    electricalCondition,
    batteryCondition: batteryCondition.trim() || undefined,
    tyreCondition,
    documentationStatus,
    faults,
    requiredRepairs,
    missingParts,
    estimatedRepairCost: Number(estimatedRepairCost) || 0,
    estimatedRepairDays: Number(estimatedRepairDays) || 0,
    pricingDemandNotes,
    ageingReasons,
    blockerTags: blockerTagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  });

  const handleSaveOrSubmit = async (
    mode: 'draft' | 'submit_for_review' | 'manager_save' | 'manager_approve'
  ) => {
    if (!activeVehicle) return;
    setSaving(true);
    try {
      const effectiveEvidenceIds =
        selectedEvidenceDocIds.length > 0
          ? selectedEvidenceDocIds
          : (activeVehicle.documents ?? []).map((d) => d.id);

      if (!activeCase) {
        const created = await onCreateRecoveryCase({
          vehicleId: activeVehicle.id,
          problemCategory,
          description:
            description.trim() ||
            `Recovery assessment opened for ${activeVehicle.id}.`,
          interventionReason:
            interventionReason.trim() ||
            `Age ${activeVehicle.daysInInventory}d / holding burn ${formatINR(activeVehicle.dailyHoldingCost)}/day.`,
          observations:
            observations.trim() || 'Branch diagnostic inspection logged.',
          evidenceDocIds: effectiveEvidenceIds,
          inspection: buildInspectionPayload(),
          selectedStrategyKey,
          selectedDestinationStoreId: selectedDestinationStoreId || undefined,
          selectedPartsSourceId: selectedPartsSourceId || undefined,
          partsPlanNote: partsPlanNote.trim() || undefined,
          estimatedCost: selectedStrategyObj?.actionCost,
          estimatedTimelineDays: selectedStrategyObj?.estimatedDays,
          strategyRationale: strategyRationale.trim() || selectedStrategyObj?.notes,
          submitImmediately: !isManager && mode === 'submit_for_review',
          approveImmediately: isManager && mode === 'manager_approve',
        });
        if (created) {
          setActiveCaseId(created.id);
        }
      } else {
        const updated = await onUpdateRecoveryCase(activeCase.id, {
          problemCategory,
          description: description.trim(),
          interventionReason: interventionReason.trim(),
          observations: observations.trim(),
          evidenceDocIds: effectiveEvidenceIds,
          inspection: buildInspectionPayload(),
          selectedStrategyKey,
          selectedDestinationStoreId: selectedDestinationStoreId || '',
          selectedPartsSourceId: selectedPartsSourceId || '',
          partsPlanNote: partsPlanNote.trim(),
          estimatedCost: selectedStrategyObj?.actionCost,
          estimatedTimelineDays: selectedStrategyObj?.estimatedDays,
          strategyRationale: strategyRationale.trim(),
        });
        if (updated && !isManager && mode === 'submit_for_review') {
          await onSubmitRecoveryCase(updated.id, {
            selectedStrategyKey,
            selectedDestinationStoreId: selectedDestinationStoreId || undefined,
            selectedPartsSourceId: selectedPartsSourceId || undefined,
            partsPlanNote: partsPlanNote.trim() || undefined,
            strategyRationale:
              strategyRationale.trim() || selectedStrategyObj?.notes,
          });
        } else if (updated && isManager && mode === 'manager_approve') {
          await onReviewRecoveryCase(
            updated.id,
            'Approved',
            reviewReason.trim() || 'Approved directly by Manager in Recovery Workspace.'
          );
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const handleUploadAttachment = async (
    e: React.ChangeEvent<HTMLInputElement>,
    isImage: boolean
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeVehicle) return;
    setUploading(true);
    try {
      await onUploadDocument(
        activeVehicle.id,
        file,
        isImage ? 'Other' : 'Inspection',
        isImage
      );
    } finally {
      setUploading(false);
    }
  };

  const handleGenerateBrief = async () => {
    if (!activeVehicle) return;
    setBriefLoading(true);
    setBriefError(null);
    try {
      const res = await fetch('/api/explain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ vehicleId: activeVehicle.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Could not generate AI explanation.');
      setBriefData(data as GroundedBriefResponse);
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : 'Failed to reach explanation service.');
    } finally {
      setBriefLoading(false);
    }
  };

  const originStore = networkBranches.find(
    (b) => b.id === activeVehicle?.storeId
  );

  const handleCreatePartSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPartCode.trim() || !newPartName.trim() || !newPartStoreId) return;
    const ok = await onCreatePart({
      storeId: newPartStoreId,
      partCode: newPartCode.trim().toUpperCase(),
      partName: newPartName.trim(),
      category: 'Recovery Service',
      compatibleCategories: ['EV Crossover', 'SUV', 'Sedan', 'Hatchback'],
      quantity: Number(newPartQty),
      unitPrice: Number(newPartPrice),
      leadTimeDays: 0,
    });
    if (ok) {
      setNewPartCode('');
      setNewPartName('');
      setShowAddPart(false);
    }
  };

  return (
    <div className="vectra-enter space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-semibold text-[#1D4ED8]">
            Central Recovery Operations · {isManager ? 'Manager Review & Oversight' : 'Employee Field Operations'}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0B1742]">
            Recovery Workspace
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Search vehicles, log yard diagnostics, discover cross-store parts &amp; destinations, and build structured recovery plans for review.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenAddVehicle}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#0B1742] hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5 text-[#1D4ED8]" />
            Add Vehicle
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveCaseId('NEW');
              setActionFocus('new_case');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#EA580C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC4E07]"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            New Recovery Case
          </button>
        </div>
      </div>

      {/* 4 Primary Action Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {
            id: 'new_case' as const,
            step: 'A',
            title: 'New Recovery Case',
            desc: 'Search stock, register unit, classify problem & attach evidence',
            icon: FilePlus2,
            onClick: () => {
              setActiveCaseId('NEW');
              setActionFocus('new_case');
            },
          },
          {
            id: 'diagnose' as const,
            step: 'B',
            title: 'Diagnose Vehicle',
            desc: 'Record physical/technical faults vs VECTRA SHAP predictions',
            icon: Wrench,
            onClick: () => setActionFocus('diagnose'),
          },
          {
            id: 'sourcing' as const,
            step: 'C',
            title: 'Find Destination & Parts',
            desc: 'Search branch parts, demo catalog & straight-line branch routes',
            icon: PackageSearch,
            onClick: () => setActionFocus('sourcing'),
          },
          {
            id: 'submit_plan' as const,
            step: 'D',
            title: isManager ? 'Manager Review & Outcomes' : 'Send Plan for Manager Review',
            desc: isManager
              ? 'Review employee packages, authorise plans, or record closed outcomes'
              : 'Package vehicle data, reports, destination store & strategy for Manager review',
            icon: isManager ? ShieldCheck : Send,
            onClick: () => setActionFocus('submit_plan'),
          },
        ].map((card) => {
          const Icon = card.icon;
          const active = actionFocus === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={card.onClick}
              className={`rounded-xl border p-4 text-left transition-all ${
                active
                  ? 'border-[#1D4ED8] bg-[#0B1742] text-white'
                  : 'border-slate-200 bg-white text-[#0B1742] hover:border-[#1D4ED8]/50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`font-mono text-xs font-bold ${
                    active ? 'text-amber-300' : 'text-[#EA580C]'
                  }`}
                >
                  Step {card.step}
                </span>
                <Icon
                  className={`h-4 w-4 ${active ? 'text-amber-300' : 'text-[#1D4ED8]'}`}
                />
              </div>
              <div className="mt-2 text-sm font-bold">{card.title}</div>
              <p
                className={`mt-1 text-xs leading-relaxed ${
                  active ? 'text-sky-100/85' : 'text-slate-500'
                }`}
              >
                {card.desc}
              </p>
            </button>
          );
        })}
      </section>

      {/* Main Split Workspace: Case Queue (Left) + Case Editor & Intelligence (Right) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Lifecycle Filter + Case List */}
        <aside className="space-y-4 lg:col-span-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#0B1742]">
                Recovery Cases ({filteredCases.length})
              </h2>
              <button
                type="button"
                onClick={() => {
                  setActiveCaseId('NEW');
                  setActionFocus('new_case');
                }}
                className="text-xs font-semibold text-[#EA580C] hover:underline"
              >
                + New Draft
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'mine', label: 'Mine' },
                  { id: 'drafts', label: 'Drafts' },
                  { id: 'review', label: 'Awaiting Review' },
                  { id: 'revision', label: 'Revision' },
                  { id: 'executing', label: 'Approved / Active' },
                  { id: 'completed', label: 'Completed' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setListFilter(tab.id)}
                  className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                    listFilter === tab.id
                      ? 'bg-[#0B1742] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="mt-4 max-h-[540px] divide-y divide-slate-100 overflow-y-auto">
              {filteredCases.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  No recovery cases match this filter. Click &ldquo;+ New Draft&rdquo; to create one.
                </p>
              ) : (
                filteredCases.map((rc) => {
                  const isSelected = activeCaseId === rc.id;
                  return (
                    <button
                      key={rc.id}
                      type="button"
                      onClick={() => setActiveCaseId(rc.id)}
                      className={`block w-full py-3 px-2.5 text-left transition-colors rounded-lg ${
                        isSelected ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-[#0B1742]">
                          {rc.id}
                        </span>
                        <span className={`text-[11px] font-bold ${STATUS_STYLE[rc.status]}`}>
                          {rc.status}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs font-semibold text-slate-800">
                        {rc.vehicleId} · {rc.vehicleModelName}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-500">
                        <span>{rc.problemCategory}</span>
                        {rc.decisionSnapshot && (
                          <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                            {formatINR(rc.decisionSnapshot.benefitVsDoNothing, true)}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        {/* Right: Active Case Workspace */}
        <section className="space-y-5 lg:col-span-8">
          {/* Step A: Vehicle Selector + Search existing before creating */}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-[#1D4ED8]">
                    {activeCase ? activeCase.id : 'NEW RECOVERY CASE DRAFT'}
                  </span>
                  {activeCase && (
                    <>
                      <span className="text-slate-300">·</span>
                      <span className={`font-bold ${STATUS_STYLE[activeCase.status]}`}>
                        {activeCase.status}
                      </span>
                    </>
                  )}
                </div>
                <h2 className="mt-0.5 text-base font-bold text-[#0B1742]">
                  {activeVehicle
                    ? `${activeVehicle.id} · ${activeVehicle.year} ${activeVehicle.modelName}`
                    : 'Select or Add a Vehicle'}
                </h2>
              </div>

              {activeVehicle && (
                <button
                  type="button"
                  onClick={() => onInspectVehicle(activeVehicle.id)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap"
                >
                  Open Full Vehicle Analysis
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {activeCaseId === 'NEW' && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#0B1742]">
                    Search Existing Store Vehicles Before Adding a New Record
                  </span>
                  <button
                    type="button"
                    onClick={onOpenAddVehicle}
                    className="font-semibold text-[#EA580C] hover:underline"
                  >
                    Vehicle not listed? Add New Vehicle →
                  </button>
                </div>
                <div className="mt-2.5 flex flex-col gap-2.5 sm:flex-row">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={vehicleSearch}
                      onChange={(e) => void handleVehicleSearch(e.target.value)}
                      placeholder="Search by ID, VIN, registration number, make or model..."
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900"
                    />
                  </div>
                  <select
                    value={selectedVehicleId}
                    onChange={(e) => setSelectedVehicleId(e.target.value)}
                    aria-label="Choose vehicle for new recovery case"
                    className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                  >
                    {visibleSearchFleet.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.id} — {v.modelName} ({v.registrationNumber ?? v.vin})
                      </option>
                    ))}
                  </select>
                </div>
                {searchingVehicles && (
                  <p className="mt-1.5 text-[11px] text-slate-500">Searching store inventory...</p>
                )}
                {!searchingVehicles && vehicleSearch.trim() && visibleSearchFleet.length === 0 && (
                  <p className="mt-1.5 text-[11px] text-[#C2410C]">
                    No existing vehicle matched &ldquo;{vehicleSearch}&rdquo;. Use &ldquo;Add New Vehicle&rdquo; to register it in your assigned store.
                  </p>
                )}
              </div>
            )}

            {/* Lock / Revision Callout */}
            {activeCase?.status === 'Revision Requested' && activeCase.managerReview?.reason && (
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#C2410C]" />
                <div>
                  <div className="font-bold">
                    Manager Requested Revisions ({activeCase.managerReview.reviewerName})
                  </div>
                  <p className="mt-0.5">{activeCase.managerReview.reason}</p>
                </div>
              </div>
            )}

            {isLockedForCurrentUser && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-[#1D4ED8] shrink-0" />
                  <span>
                    This case is currently <strong>{activeCase?.status}</strong>. Employee edits are locked unless a Manager requests revisions.
                  </span>
                </div>
                {!isManager && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveCaseId('NEW');
                      setActionFocus('new_case');
                    }}
                    className="rounded-lg bg-[#EA580C] px-3 py-1.5 font-semibold text-white hover:bg-[#DC4E07] whitespace-nowrap"
                  >
                    + Start New Editable Draft
                  </button>
                )}
              </div>
            )}

            {/* Selected Vehicle Strip */}
            {activeVehicle && (
              <div className="mt-4 flex flex-wrap items-center gap-4 rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs">
                <div className="h-14 w-24 overflow-hidden rounded-lg bg-slate-200 shrink-0">
                  <VehicleImage
                    vehicleId={activeVehicle.id}
                    modelName={activeVehicle.modelName}
                    imageUrl={activeVehicle.imageUrl}
                    authToken={authToken}
                    className="h-full w-full"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <RiskStatus tier={activeVehicle.riskTier} />
                    <span className="text-slate-300">·</span>
                    <span className="font-mono font-semibold text-slate-700 tabular-nums">
                      {activeVehicle.daysInInventory}d held
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono text-slate-600 tabular-nums">
                      List {formatINR(activeVehicle.listPrice)}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-600">{activeVehicle.storeName}</span>
                  </div>
                  <p className="text-slate-500">
                    Reg: <span className="font-mono">{activeVehicle.registrationNumber ?? 'N/A'}</span> · VIN:{' '}
                    <span className="font-mono">{activeVehicle.vin}</span>
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Workflow Section Switcher inside Case */}
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 text-xs">
            {(
              [
                { id: 'new_case', label: '1. Problem & Evidence' },
                { id: 'diagnose', label: '2. Diagnosis & Model Signals' },
                { id: 'sourcing', label: '3. Destination & Parts' },
                {
                  id: 'submit_plan',
                  label: isManager
                    ? '4. Review, Approval & Outcomes'
                    : '4. Package & Send for Review',
                },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActionFocus(t.id)}
                className={`rounded-lg px-3.5 py-2 font-semibold transition-colors ${
                  actionFocus === t.id
                    ? 'bg-[#0B1742] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* PANEL 1: PROBLEM CLASSIFICATION & EVIDENCE */}
          {actionFocus === 'new_case' && activeVehicle && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 text-xs">
              <h3 className="text-sm font-bold text-[#0B1742]">
                Case Classification &amp; Employee Field Observations
              </h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block font-semibold text-slate-700">
                    Problem Category *
                  </label>
                  <select
                    disabled={isLockedForCurrentUser}
                    value={problemCategory}
                    onChange={(e) =>
                      setProblemCategory(e.target.value as RecoveryProblemCategory)
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-900 disabled:opacity-60"
                  >
                    {PROBLEM_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">
                    Reason for Intervention *
                  </label>
                  <input
                    type="text"
                    disabled={isLockedForCurrentUser}
                    value={interventionReason}
                    onChange={(e) => setInterventionReason(e.target.value)}
                    placeholder="Why is action needed now?"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 disabled:opacity-60"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700">
                  Case Description *
                </label>
                <textarea
                  rows={3}
                  disabled={isLockedForCurrentUser}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the inventory blockage, mechanical issue, or branch mismatch..."
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-slate-900 disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700">
                  Employee Yard Observations (Distinct from Model Predictions)
                </label>
                <textarea
                  rows={2}
                  disabled={isLockedForCurrentUser}
                  value={observations}
                  onChange={(e) => setObservations(e.target.value)}
                  placeholder="Customer feedback, walk-around notes, test-drive impressions..."
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-slate-900 disabled:opacity-60"
                />
              </div>

              <div className="border-t border-slate-100 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-[#0B1742]">
                      Uploaded Evidence Documents &amp; Photos ({activeVehicle.documents?.length ?? 0})
                    </div>
                    <p className="text-slate-500">
                      Files attach directly to {activeVehicle.id} and persist across refreshes.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50">
                      <FileUp className="h-3.5 w-3.5 text-[#1D4ED8]" />
                      {uploading ? 'Uploading...' : 'Attach PDF / Report'}
                      <input
                        type="file"
                        accept=".pdf,.csv,.txt"
                        disabled={uploading}
                        onChange={(e) => void handleUploadAttachment(e, false)}
                        className="sr-only"
                      />
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#0B1742] px-3 py-1.5 font-semibold text-white hover:bg-[#1D4ED8]">
                      <Camera className="h-3.5 w-3.5 text-amber-300" />
                      {uploading ? 'Uploading...' : 'Attach Photo'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={uploading}
                        onChange={(e) => void handleUploadAttachment(e, true)}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
                {(activeVehicle.documents ?? []).length > 0 && (
                  <ul className="mt-3 divide-y divide-slate-100">
                    {(activeVehicle.documents ?? []).map((d) => (
                      <li key={d.id} className="flex items-center justify-between py-2">
                        <span className="font-medium text-slate-800">
                          {d.name} <span className="text-slate-400">({d.category})</span>
                        </span>
                        <span className="text-slate-500">
                          {d.uploadedBy} · {d.uploadedAt}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* PANEL 2: PHYSICAL DIAGNOSIS VS MODEL PREDICTIONS & AI */}
          {actionFocus === 'diagnose' && activeVehicle && (
            <div className="space-y-5 text-xs">
              <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1742]">
                      Physical &amp; Technical Yard Inspection
                    </h3>
                    <p className="text-slate-500">
                      Employee-recorded inspection findings (stored separately from statistical VECTRA predictions).
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {[
                    { label: 'Exterior Condition', val: exteriorCondition, set: setExteriorCondition },
                    { label: 'Interior Condition', val: interiorCondition, set: setInteriorCondition },
                    { label: 'Mechanical Health', val: mechanicalCondition, set: setMechanicalCondition },
                    { label: 'Electrical Systems', val: electricalCondition, set: setElectricalCondition },
                    { label: 'Battery / HV Status', val: batteryCondition, set: setBatteryCondition },
                    { label: 'Tyres & Brakes', val: tyreCondition, set: setTyreCondition },
                  ].map((field) => (
                    <div key={field.label}>
                      <label className="block font-semibold text-slate-700">{field.label}</label>
                      <input
                        type="text"
                        disabled={isLockedForCurrentUser}
                        value={field.val}
                        onChange={(e) => field.set(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-900 disabled:opacity-60"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block font-semibold text-slate-700">
                      Identified Faults &amp; Defects
                    </label>
                    <input
                      type="text"
                      disabled={isLockedForCurrentUser}
                      value={faults}
                      onChange={(e) => setFaults(e.target.value)}
                      placeholder="e.g. Radar bracket misaligned, front bumper scuff"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700">
                      Documentation Verification Status
                    </label>
                    <input
                      type="text"
                      disabled={isLockedForCurrentUser}
                      value={documentationStatus}
                      onChange={(e) => setDocumentationStatus(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 disabled:opacity-60"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700">
                      Required Repairs &amp; Missing Parts
                    </label>
                    <input
                      type="text"
                      disabled={isLockedForCurrentUser}
                      value={requiredRepairs}
                      onChange={(e) => setRequiredRepairs(e.target.value)}
                      placeholder="Workshop work or parts needed"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700">
                      Est. Repair Cost (₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      disabled={isLockedForCurrentUser}
                      value={estimatedRepairCost}
                      onChange={(e) => setEstimatedRepairCost(Number(e.target.value))}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700">
                      Est. Repair Days
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      disabled={isLockedForCurrentUser}
                      value={estimatedRepairDays}
                      onChange={(e) => setEstimatedRepairDays(Number(e.target.value))}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900 disabled:opacity-60"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block font-semibold text-slate-700">
                      Pricing / Demand Observations
                    </label>
                    <input
                      type="text"
                      disabled={isLockedForCurrentUser}
                      value={pricingDemandNotes}
                      onChange={(e) => setPricingDemandNotes(e.target.value)}
                      placeholder="Local shopper feedback or competitor pricing gap"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700">
                      Blocker Tags (comma-separated)
                    </label>
                    <input
                      type="text"
                      disabled={isLockedForCurrentUser}
                      value={blockerTagsText}
                      onChange={(e) => setBlockerTagsText(e.target.value)}
                      placeholder="Pricing, Parts, Stale Inspection"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 disabled:opacity-60"
                    />
                  </div>
                </div>
              </div>

              {/* Distinct VECTRA Statistical Model Predictions + AI Brief */}
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#1D4ED8]">
                    VECTRA Statistical Model Signals
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-3">
                    <div>
                      <div className="text-slate-500">Predicted Turn Window</div>
                      <div className="font-mono text-sm font-bold text-[#0B1742] tabular-nums">
                        {activeVehicle.predictedMedianDays}d ({activeVehicle.confidenceInterval[0]}–{activeVehicle.confidenceInterval[1]}d)
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Anomaly Score</div>
                      <div className="font-mono text-sm font-bold text-[#0B1742] tabular-nums">
                        {activeVehicle.anomalyScore.toFixed(2)}
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                    {activeVehicle.blockers.length === 0 ? (
                      <p className="text-emerald-700 font-semibold">No algorithmic delay blockers active.</p>
                    ) : (
                      activeVehicle.blockers.map((b) => (
                        <div key={b.id}>
                          <div className="flex justify-between font-semibold text-[#0B1742]">
                            <span>{b.factor}</span>
                            <span className="font-mono text-[#C2410C]">+{b.impactDays}d</span>
                          </div>
                          <p className="text-slate-600">{b.evidence}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#EA580C]">
                      Grounded AI Explanation
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleGenerateBrief()}
                      disabled={briefLoading}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1742] px-3 py-1.5 font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                      {briefLoading ? 'Explaining...' : 'Explain Case'}
                    </button>
                  </div>
                  {briefError && (
                    <p className="mt-3 text-red-700">{briefError}</p>
                  )}
                  {briefData ? (
                    <div className="mt-3 space-y-2 text-slate-700">
                      <p className="font-medium text-[#0B1742]">{briefData.executiveSummary}</p>
                      <ul className="space-y-1">
                        {briefData.keyDrivers.map((d, i) => (
                          <li key={i}>• {d}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <p className="mt-3 text-slate-500">
                      Generate a plain-language grounded summary referencing exact deterministic numbers for this vehicle before submitting your plan.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* PANEL 3: DESTINATION STORE & PARTS DISCOVERY */}
          {actionFocus === 'sourcing' && activeVehicle && (
            <div className="space-y-5 text-xs">
              {/* Destination Candidate Selector */}
              <div className="rounded-xl border border-slate-200 bg-white p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1742]">
                      Candidate Destination Branches
                    </h3>
                    <p className="text-slate-500">
                      Shortlist a destination store for your recovery plan (does not execute a transfer until Manager approves). Distances are straight-line Haversine km.
                    </p>
                  </div>
                </div>

                {activeVehicle.crossStoreOptions.length === 0 ? (
                  <p className="mt-4 text-slate-500">
                    No cross-store relocation candidates scored for {activeVehicle.id}.
                  </p>
                ) : (
                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {activeVehicle.crossStoreOptions.map((opt) => {
                      const destBranch = networkBranches.find((b) => b.id === opt.storeId);
                      const straightKm = calculateStraightLineKm(
                        originStore?.coordinates,
                        destBranch?.coordinates
                      );
                      const isChosen = selectedDestinationStoreId === opt.storeId;
                      return (
                        <button
                          key={opt.storeId}
                          type="button"
                          disabled={isLockedForCurrentUser}
                          onClick={() =>
                            setSelectedDestinationStoreId(isChosen ? '' : opt.storeId)
                          }
                          className={`rounded-xl border p-4 text-left transition-colors disabled:opacity-70 ${
                            isChosen
                              ? 'border-[#EA580C] bg-orange-50/70'
                              : 'border-slate-200 bg-slate-50 hover:border-[#1D4ED8]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-[#0B1742]">{opt.storeName}</span>
                            <span className="font-mono font-bold text-[#1D4ED8] tabular-nums">
                              {opt.compositeScore}/100 fit
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-slate-600 tabular-nums">
                            <span>{opt.segmentDemandIndex}/100 demand</span>
                            <span>·</span>
                            <span>{formatINR(opt.transferCost)} carrier</span>
                            <span>·</span>
                            <span>
                              {straightKm !== null
                                ? `${straightKm} km straight-line`
                                : 'Distance unavailable'}
                            </span>
                          </div>
                          <p className="mt-1.5 text-slate-600">{opt.rationale}</p>
                          <div className="mt-2 font-semibold text-[#EA580C]">
                            {isChosen ? 'Shortlisted in Plan ✓' : 'Click to Shortlist Destination'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Parts Availability & Supplier Catalog Search */}
              <div className="rounded-xl border border-slate-200 bg-white p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1742]">
                      Parts Availability &amp; Sourcing Discovery
                    </h3>
                    <p className="text-slate-500">
                      Compares verified dealership <strong>Store Stock</strong> alongside clearly labeled <strong>Demo Supplier Catalog</strong> options.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={partQuery}
                        onChange={(e) => setPartQuery(e.target.value)}
                        placeholder="Search part name or code..."
                        className="h-8 w-48 rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-2.5 text-xs"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAddPart((v) => !v)}
                      className="h-8 rounded-lg border border-slate-200 px-3 font-semibold text-[#0B1742] hover:bg-slate-50 whitespace-nowrap"
                    >
                      + Log Store Part
                    </button>
                  </div>
                </div>

                {showAddPart && (
                  <form
                    onSubmit={(e) => void handleCreatePartSubmit(e)}
                    className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-5"
                  >
                    <select
                      value={newPartStoreId}
                      onChange={(e) => setNewPartStoreId(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold"
                    >
                      {stores.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.id}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      value={newPartCode}
                      onChange={(e) => setNewPartCode(e.target.value.toUpperCase())}
                      placeholder="Code (e.g. PRT-901)"
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={newPartName}
                      onChange={(e) => setNewPartName(e.target.value)}
                      placeholder="Part name"
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                    />
                    <input
                      type="number"
                      min={100}
                      value={newPartPrice}
                      onChange={(e) => setNewPartPrice(Number(e.target.value))}
                      placeholder="Price ₹"
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-[#0B1742] px-3 py-1.5 font-semibold text-white hover:bg-[#1D4ED8]"
                    >
                      Save Part Stock
                    </button>
                  </form>
                )}

                {partsLoading ? (
                  <p className="mt-4 text-slate-500">Searching parts inventory...</p>
                ) : (
                  <div className="mt-4 max-h-64 divide-y divide-slate-100 overflow-y-auto">
                    {discoveredParts.map((part) => {
                      const isPicked = selectedPartsSourceId === part.id;
                      const isDemo = part.sourceType === 'Demo Supplier Catalog';
                      return (
                        <div
                          key={part.id}
                          className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-[#0B1742]">
                                {part.partCode}
                              </span>
                              <span className="font-semibold text-slate-900">
                                {part.partName}
                              </span>
                              <span
                                className={`font-semibold ${
                                  isDemo ? 'text-[#C2410C]' : 'text-emerald-700'
                                }`}
                              >
                                [{part.sourceType}]
                              </span>
                            </div>
                            <div className="mt-0.5 text-slate-500 tabular-nums">
                              {part.storeName} · Qty {part.quantity} · {formatINR(part.unitPrice)} · Lead {part.leadTimeDays}d ({part.availability})
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isLockedForCurrentUser}
                            onClick={() => {
                              setSelectedPartsSourceId(isPicked ? '' : part.id);
                              if (!isPicked) {
                                setPartsPlanNote(
                                  `${part.partName} via ${part.storeName} (${part.sourceType}, ETA ${part.leadTimeDays}d, ${formatINR(part.unitPrice)})`
                                );
                              }
                            }}
                            className={`rounded-lg px-3 py-1.5 font-semibold whitespace-nowrap ${
                              isPicked
                                ? 'bg-[#EA580C] text-white'
                                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {isPicked ? 'Selected Source ✓' : 'Use in Plan'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="mt-4">
                  <label className="block font-semibold text-slate-700">
                    Parts Sourcing Note
                  </label>
                  <input
                    type="text"
                    disabled={isLockedForCurrentUser}
                    value={partsPlanNote}
                    onChange={(e) => setPartsPlanNote(e.target.value)}
                    placeholder="Selected store transfer part or supplier lead time notes..."
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 disabled:opacity-60"
                  />
                </div>
              </div>
            </div>
          )}

          {/* PANEL 4: RECOVERY STRATEGY PLAN, SUBMISSION & MANAGER REVIEW */}
          {actionFocus === 'submit_plan' && activeVehicle && (
            <div className="space-y-5 text-xs">
              <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-[#0B1742]">
                    Compare Recovery Strategies (Deterministic VECTRA Engine)
                  </h3>
                  <p className="text-slate-500">
                    Select the recommended or alternative strategy, confirm rationale, and submit for Manager approval.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {computedStrategies.map((st) => {
                    const isSelected = selectedStrategyKey === st.key;
                    return (
                      <button
                        key={st.key}
                        type="button"
                        disabled={!st.feasible || isLockedForCurrentUser}
                        onClick={() => {
                          setSelectedStrategyKey(st.key);
                          if (!strategyRationale.trim()) setStrategyRationale(st.notes);
                        }}
                        className={`rounded-xl border p-4 text-left transition-all disabled:opacity-50 ${
                          isSelected
                            ? 'border-[#EA580C] bg-orange-50/75'
                            : 'border-slate-200 bg-white hover:border-[#1D4ED8]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#0B1742]">{st.label}</span>
                          {st.isRecommended && (
                            <span className="font-semibold text-[#C2410C]">
                              #1 Optimal
                            </span>
                          )}
                        </div>
                        <div className="mt-2 grid grid-cols-3 gap-2 font-mono tabular-nums">
                          <div>
                            <div className="text-[10px] text-slate-500">Net Cash</div>
                            <div className="font-bold text-[#0B1742]">
                              {formatINR(st.netRecovery)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">vs Hold</div>
                            <div
                              className={`font-bold ${
                                st.benefitVsDoNothing >= 0 ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {formatINR(st.benefitVsDoNothing, true)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Timeline</div>
                            <div className="font-bold text-slate-800">{st.estimatedDays}d</div>
                          </div>
                        </div>
                        <p className="mt-2 text-slate-600">
                          {st.feasible ? st.notes : st.infeasibilityReason}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div>
                  <label className="block font-semibold text-slate-700">
                    Proposed Plan Rationale &amp; Execution Steps *
                  </label>
                  <textarea
                    rows={3}
                    disabled={isLockedForCurrentUser}
                    value={strategyRationale}
                    onChange={(e) => setStrategyRationale(e.target.value)}
                    placeholder="Explain why this option unlocks maximum recovery and confirm readiness..."
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-slate-900 disabled:opacity-60"
                  />
                </div>

                {/* EMPLOYEE SUBMISSION PACKAGE: Data, Attached Reports, Store & Plan */}
                {!isManager && !isLockedForCurrentUser && (
                  <div className="rounded-xl border border-[#1D4ED8]/25 bg-slate-50 p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-bold text-[#0B1742]">
                          Employee Submission Package for Manager Review
                        </h4>
                        <p className="text-[11px] text-slate-500">
                          Confirm vehicle data, attached reports/photos, suggested destination store, and parts plan to send to your Manager.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100">
                          <FileUp className="h-3.5 w-3.5 text-[#1D4ED8]" />
                          {uploading ? 'Uploading...' : 'Attach Report / PDF'}
                          <input
                            type="file"
                            accept=".pdf,.csv,.txt"
                            disabled={uploading}
                            onChange={(e) => void handleUploadAttachment(e, false)}
                            className="sr-only"
                          />
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#0B1742] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8]">
                          <Camera className="h-3.5 w-3.5 text-amber-300" />
                          {uploading ? 'Uploading...' : 'Attach Photo'}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            disabled={uploading}
                            onChange={(e) => void handleUploadAttachment(e, true)}
                            className="sr-only"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block font-semibold text-slate-700">
                          Suggested Destination Store (Optional for Transfers)
                        </label>
                        <select
                          value={selectedDestinationStoreId}
                          onChange={(e) => setSelectedDestinationStoreId(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-800"
                        >
                          <option value="">Keep at Current Branch ({activeVehicle.storeName})</option>
                          {networkBranches
                            .filter((b) => b.id !== activeVehicle.storeId)
                            .map((b) => {
                              const km = calculateStraightLineKm(
                                originStore?.coordinates,
                                b.coordinates
                              );
                              return (
                                <option key={b.id} value={b.id}>
                                  {b.name} ({b.city}){km !== null ? ` · ${km} km` : ''}
                                </option>
                              );
                            })}
                        </select>
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-700">
                          Parts Sourcing Summary
                        </label>
                        <input
                          type="text"
                          value={partsPlanNote}
                          onChange={(e) => setPartsPlanNote(e.target.value)}
                          placeholder="No parts needed, or specify branch/supplier part..."
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900"
                        />
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-white p-3">
                      <div className="font-semibold text-[#0B1742]">
                        Reports &amp; Evidence Included ({selectedEvidenceDocIds.length} of {(activeVehicle.documents ?? []).length} files)
                      </div>
                      {(activeVehicle.documents ?? []).length === 0 ? (
                        <p className="mt-1 text-[11px] text-slate-500">
                          No reports or inspection photos attached yet. Use &ldquo;Attach Report / PDF&rdquo; or &ldquo;Attach Photo&rdquo; above to include supporting evidence.
                        </p>
                      ) : (
                        <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {(activeVehicle.documents ?? []).map((doc) => {
                            const checked = selectedEvidenceDocIds.includes(doc.id);
                            return (
                              <label
                                key={doc.id}
                                className="flex items-center gap-2 rounded-md border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedEvidenceDocIds((prev) =>
                                      checked
                                        ? prev.filter((id) => id !== doc.id)
                                        : [...prev, doc.id]
                                    )
                                  }
                                />
                                <span className="truncate font-medium">{doc.name}</span>
                                <span className="text-slate-400 shrink-0">({doc.category})</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-[11px] text-slate-600">
                      <span>
                        Sending: <strong>{activeVehicle.id}</strong> · {problemCategory} ·{' '}
                        <strong>{selectedStrategyObj?.label}</strong>
                        {selectedDestinationStoreId ? ` → ${selectedDestinationStoreId}` : ''}
                      </span>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSaveOrSubmit('draft')}
                          className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#0B1742] hover:bg-slate-50 disabled:opacity-50"
                        >
                          {saving ? 'Saving...' : 'Save Draft'}
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSaveOrSubmit('submit_for_review')}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#EA580C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC4E07] disabled:opacity-50"
                        >
                          <Send className="h-3.5 w-3.5" />
                          {saving ? 'Sending...' : 'Send Data, Reports & Plan to Manager Review'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* MANAGER-ONLY DIRECT SAVE / AUTHORISE (NO EMPLOYEE SUBMISSION BUTTON IN MANAGER SPACE) */}
                {isManager && !isLockedForCurrentUser && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                    <span className="text-[11px] text-slate-500">
                      {activeCase
                        ? 'Save updates to this case or review/approve below.'
                        : 'Save & directly authorise a manager-initiated recovery plan.'}
                    </span>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveOrSubmit('manager_save')}
                        className="rounded-lg border border-slate-200 bg-white px-4 py-2 font-semibold text-[#0B1742] hover:bg-slate-50 disabled:opacity-50"
                      >
                        {saving ? 'Saving...' : 'Save Case Updates'}
                      </button>
                      {(!activeCase ||
                        activeCase.status === 'Draft' ||
                        activeCase.status === 'Revision Requested') && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSaveOrSubmit('manager_approve')}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {saving ? 'Authorising...' : 'Save & Approve Plan'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Submitted Package Snapshot for Manager Review */}
              {isManager && activeCase && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-2.5">
                  <div className="font-bold text-[#0B1742]">
                    Submitted Case Package Summary ({activeCase.createdByName})
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-[11px] text-slate-700">
                    <div>
                      <span className="text-slate-500">Problem &amp; Est. Repair:</span>{' '}
                      <strong>{activeCase.problemCategory}</strong>
                      {activeCase.inspection
                        ? ` (${formatINR(activeCase.inspection.estimatedRepairCost)})`
                        : ''}
                    </div>
                    <div>
                      <span className="text-slate-500">Destination Store:</span>{' '}
                      <strong>
                        {activeCase.selectedDestinationStoreId
                          ? networkBranches.find(
                              (b) => b.id === activeCase.selectedDestinationStoreId
                            )?.name ?? activeCase.selectedDestinationStoreId
                          : 'Retain at originating branch'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500">Attached Reports/Files:</span>{' '}
                      <strong>
                        {Math.max(
                          activeCase.evidenceDocIds.length,
                          (activeVehicle.documents ?? []).length
                        )}{' '}
                        file(s)
                      </strong>
                    </div>
                  </div>
                  {activeCase.partsPlanNote && (
                    <div className="text-[11px] text-slate-700">
                      <span className="text-slate-500">Parts Sourcing:</span>{' '}
                      {activeCase.partsPlanNote}
                    </div>
                  )}
                </div>
              )}

              {/* Manager Review Panel (Strictly Manager Only) */}
              {isManager &&
                activeCase &&
                (activeCase.status === 'Submitted for Review' ||
                  activeCase.status === 'Under Manager Review') && (
                  <div className="rounded-xl border border-[#1D4ED8]/30 bg-blue-50/40 p-6 space-y-4">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0B1742]">
                      <ShieldCheck className="h-4 w-4 text-[#1D4ED8]" />
                      Manager Review &amp; Authorisation
                    </div>
                    <input
                      type="text"
                      value={reviewReason}
                      onChange={(e) => setReviewReason(e.target.value)}
                      placeholder="Review note (required for Request Revision or Reject)..."
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900"
                    />
                    <div className="flex flex-wrap items-center gap-2.5">
                      {activeCase.status === 'Submitted for Review' && (
                        <button
                          type="button"
                          onClick={() =>
                            void onReviewRecoveryCase(
                              activeCase.id,
                              'Under Manager Review'
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-semibold text-slate-800 hover:bg-slate-50"
                        >
                          <Clock className="h-3.5 w-3.5 text-[#1D4ED8]" />
                          Start Manager Review
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void onReviewRecoveryCase(
                            activeCase.id,
                            'Approved',
                            reviewReason.trim() || undefined
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve Recovery Plan
                      </button>
                      <button
                        type="button"
                        disabled={!reviewReason.trim()}
                        onClick={() =>
                          void onReviewRecoveryCase(
                            activeCase.id,
                            'Revision Requested',
                            reviewReason.trim()
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#EA580C] px-3.5 py-2 font-semibold text-white hover:bg-[#DC4E07] disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Request Revision
                      </button>
                      <button
                        type="button"
                        disabled={!reviewReason.trim()}
                        onClick={() =>
                          void onReviewRecoveryCase(
                            activeCase.id,
                            'Rejected',
                            reviewReason.trim()
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3.5 py-2 font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject Plan
                      </button>
                    </div>
                  </div>
                )}

              {/* Execution Tracking (After Approval) */}
              {activeCase &&
                (activeCase.status === 'Approved' ||
                  activeCase.status === 'Execution in Progress') && (
                  <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0B1742]">
                      <ClipboardCheck className="h-4 w-4 text-emerald-700" />
                      Log Execution Progress &amp; Completion
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <select
                        value={execStage}
                        onChange={(e) =>
                          setExecStage(
                            e.target.value as 'Execution in Progress' | 'Completed'
                          )
                        }
                        className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold"
                      >
                        <option value="Execution in Progress">Execution in Progress</option>
                        <option value="Completed">Completed</option>
                      </select>
                      <input
                        type="text"
                        value={execNote}
                        onChange={(e) => setExecNote(e.target.value)}
                        placeholder="Describe repair, repricing, or dispatch milestone..."
                        className="sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!execNote.trim()}
                      onClick={async () => {
                        const updated = await onLogExecution(
                          activeCase.id,
                          execStage,
                          execNote.trim()
                        );
                        if (updated) setExecNote('');
                      }}
                      className="rounded-lg bg-[#0B1742] px-4 py-2 font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                    >
                      Save Execution Update
                    </button>
                  </div>
                )}

              {/* Manager Final Outcome Recording */}
              {isManager &&
                activeCase &&
                (activeCase.status === 'Approved' ||
                  activeCase.status === 'Execution in Progress' ||
                  activeCase.status === 'Completed') && (
                  <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0B1742]">
                      <FileCheck2 className="h-4 w-4 text-[#EA580C]" />
                      Record Final Recovery Outcome (Manager Only)
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="block font-semibold text-slate-700">
                          Actual Sale Proceeds (₹)
                        </label>
                        <input
                          type="number"
                          value={actualProceeds}
                          onChange={(e) => setActualProceeds(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700">
                          Actual Total Cost (₹)
                        </label>
                        <input
                          type="number"
                          value={actualCost}
                          onChange={(e) => setActualCost(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700">
                          Days to Close
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={daysToClose}
                          onChange={(e) => setDaysToClose(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      value={outcomeNotes}
                      onChange={(e) => setOutcomeNotes(e.target.value)}
                      placeholder="Final buyer/auction close summary..."
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                    />
                    <div className="flex items-center justify-between">
                      <label className="inline-flex items-center gap-2 text-slate-700">
                        <input
                          type="checkbox"
                          checked={markSold}
                          onChange={(e) => setMarkSold(e.target.checked)}
                        />
                        Mark vehicle operational status as Sold
                      </label>
                      <button
                        type="button"
                        disabled={!outcomeNotes.trim()}
                        onClick={() =>
                          void onRecordOutcome(activeCase.id, {
                            actualSaleProceeds: actualProceeds,
                            actualTotalCost: actualCost,
                            daysToClose,
                            outcomeNotes: outcomeNotes.trim(),
                            markVehicleSold: markSold,
                          })
                        }
                        className="rounded-lg bg-[#EA580C] px-4 py-2 font-semibold text-white hover:bg-[#DC4E07] disabled:opacity-50"
                      >
                        Record Outcome &amp; Close Case
                      </button>
                    </div>
                  </div>
                )}

              {/* Final Recorded Outcome Summary */}
              {activeCase?.finalOutcome && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
                  <div className="font-bold text-emerald-900">
                    Final Outcome Recorded by {activeCase.finalOutcome.recordedByName} ({activeCase.finalOutcome.recordedAt})
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-4 font-mono tabular-nums">
                    <div>
                      <span className="text-emerald-700">Proceeds:</span>{' '}
                      {formatINR(activeCase.finalOutcome.actualSaleProceeds)}
                    </div>
                    <div>
                      <span className="text-emerald-700">Actual Net:</span>{' '}
                      <strong>{formatINR(activeCase.finalOutcome.actualRecoveryNet)}</strong>
                    </div>
                    <div>
                      <span className="text-emerald-700">Closed In:</span>{' '}
                      {activeCase.finalOutcome.daysToClose}d
                    </div>
                  </div>
                  <p className="mt-2 text-emerald-900">{activeCase.finalOutcome.outcomeNotes}</p>
                </div>
              )}
            </div>
          )}

          {/* Save / Next footer visible on tabs 1–3 when editable */}
          {actionFocus !== 'submit_plan' && !isLockedForCurrentUser && activeVehicle && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-xs">
              <span className="text-slate-500">
                {isManager
                  ? 'Proceed through steps or open Step 4 to review and authorise recovery plans.'
                  : 'Save your progress anytime as a Draft, or proceed to Step 4 to package & send for Manager review.'}
              </span>
              <div className="flex items-center gap-2.5">
                {!isManager && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveOrSubmit('draft')}
                    className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 font-semibold text-[#0B1742] hover:bg-slate-50 disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save Draft'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setActionFocus(
                      actionFocus === 'new_case'
                        ? 'diagnose'
                        : actionFocus === 'diagnose'
                          ? 'sourcing'
                          : 'submit_plan'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1742] px-4 py-2 font-semibold text-white hover:bg-[#1D4ED8]"
                >
                  Next Step
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Case Audit History */}
          {activeCase && activeCase.statusHistory.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 text-xs">
              <h3 className="font-bold text-[#0B1742]">Case Lifecycle Timeline</h3>
              <div className="mt-3 space-y-2">
                {activeCase.statusHistory.map((h) => (
                  <div
                    key={h.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 last:border-0 last:pb-0"
                  >
                    <div>
                      <span className="font-semibold text-[#0B1742]">{h.toStatus}</span>
                      {h.note && <span className="ml-2 text-slate-600">— {h.note}</span>}
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {h.actorName} ({h.actorRole}) · {h.timestamp}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
