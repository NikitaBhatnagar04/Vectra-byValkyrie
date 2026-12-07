import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Menu, Sparkles } from 'lucide-react';
import type { NavTab } from './components/Sidebar';
import { Sidebar } from './components/Sidebar';
import { AuthGate } from './components/AuthGate';
import { FleetOverview } from './components/FleetOverview';
import { EmployeeDashboard } from './components/EmployeeDashboard';
import {
  RecoveryWorkspace,
  type WorkspaceActionFocus,
} from './components/RecoveryWorkspace';
import { CaseWorkbench } from './components/CaseWorkbench';
import { CrossStoreNetwork } from './components/CrossStoreNetwork';
import { OrchestrationQueue } from './components/OrchestrationQueue';
import { ValidationStressLab } from './components/ValidationStressLab';
import { StoreManagement } from './components/StoreManagement';
import { EmployeeManagement } from './components/EmployeeManagement';
import { AuditLogView } from './components/AuditLogView';
import { ReportsView } from './components/ReportsView';
import { VehicleManagementModal } from './components/VehicleManagementModal';
import { AiAssistantWidget } from './components/AiAssistantWidget';
import { ToastBanner } from './components/ui/VectraUI';
import type {
  DailyOpeningHours,
  OrganizationInfo,
  PartsInventoryItem,
  PowertrainType,
  RecoveryCase,
  RecoveryProblemCategory,
  RecoveryTask,
  SessionUser,
  StoreBranch,
  StoreCoordinates,
  StrategyKey,
  UserAccount,
  UserRole,
  VehicleCategory,
  VehicleDocument,
  VehicleInspectionRecord,
  VehicleOperationalStatus,
  VehicleRecord,
  WeekdayKey,
} from './types/vectra';

const TAB_LABELS: Record<NavTab, string> = {
  overview: 'Dashboard',
  workspace: 'Recovery Workspace',
  workbench: 'Vehicle Analysis',
  network: 'Store Matching',
  orchestration: 'Tasks & Approvals',
  validation: 'Model Testing',
  stores: 'Manage Stores',
  employees: 'Manage Employees',
  reports: 'Reports',
  audit: 'Audit Log',
};

const MANAGER_ONLY_TABS: NavTab[] = [
  'validation',
  'stores',
  'employees',
  'reports',
  'audit',
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read selected file.'));
    reader.readAsDataURL(file);
  });
}

export default function App() {
  // Authentication status & in-memory Bearer session token (never stored in Web Storage)
  const [authChecking, setAuthChecking] = useState(true);
  const [needsManagerSetup, setNeedsManagerSetup] = useState(true);
  const [envPasscodeConfigured, setEnvPasscodeConfigured] = useState(false);
  const [organization, setOrganization] = useState<OrganizationInfo>({
    id: 'org-valkyrie',
    name: 'Valkyrie Automotive Group',
    region: 'Metro Dealership Network',
  });
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);

  // Workspace data (hydrated exclusively from PostgreSQL API responses after authentication)
  const [fleet, setFleet] = useState<VehicleRecord[]>([]);
  const [branches, setBranches] = useState<StoreBranch[]>([]);
  const [networkBranches, setNetworkBranches] = useState<StoreBranch[]>([]);
  const [employees, setEmployees] = useState<UserAccount[]>([]);
  const [recoveryCases, setRecoveryCases] = useState<RecoveryCase[]>([]);
  const [partsInventory, setPartsInventory] = useState<PartsInventoryItem[]>([]);

  // Navigation & UI state
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const [workspaceFocus, setWorkspaceFocus] =
    useState<WorkspaceActionFocus>('new_case');
  const [workspaceVehicleId, setWorkspaceVehicleId] = useState<string | undefined>(
    undefined
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);

  // Vehicle Add / Edit / CSV modal state
  const [vehicleModal, setVehicleModal] = useState<{
    open: boolean;
    mode: 'manual' | 'csv' | 'edit';
    vehicle: VehicleRecord | null;
  }>({ open: false, mode: 'manual', vehicle: null });

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const checkAuthStatus = useCallback(async () => {
    setAuthChecking(true);
    try {
      const res = await fetch('/api/auth/status');
      const data = await res.json();
      setNeedsManagerSetup(Boolean(data?.needsManagerSetup));
      setEnvPasscodeConfigured(Boolean(data?.envPasscodeConfigured));
      if (data?.organization) setOrganization(data.organization);
    } catch {
      // keep defaults if server is starting
    } finally {
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

  const applyWorkspacePayload = useCallback((payload: Record<string, unknown>) => {
    if (payload?.user) setCurrentUser(payload.user as SessionUser);
    if (payload?.organization) setOrganization(payload.organization as OrganizationInfo);
    if (Array.isArray(payload?.fleet)) {
      const nextFleet = payload.fleet as VehicleRecord[];
      setFleet(nextFleet);
      setSelectedVehicleId((prev) =>
        nextFleet.some((v) => v.id === prev) ? prev : nextFleet[0]?.id ?? ''
      );
    }
    if (Array.isArray(payload?.branches)) {
      setBranches(payload.branches as StoreBranch[]);
    }
    if (Array.isArray(payload?.networkBranches)) {
      setNetworkBranches(payload.networkBranches as StoreBranch[]);
    }
    if (Array.isArray(payload?.employees)) {
      setEmployees(payload.employees as UserAccount[]);
    }
    if (Array.isArray(payload?.recoveryCases)) {
      setRecoveryCases(payload.recoveryCases as RecoveryCase[]);
    }
    if (Array.isArray(payload?.partsInventory)) {
      setPartsInventory(payload.partsInventory as PartsInventoryItem[]);
    }
  }, []);

  const handleAuthenticated = useCallback(
    (payload: Record<string, unknown>) => {
      const token = typeof payload?.token === 'string' ? payload.token : null;
      setAuthToken(token);
      applyWorkspacePayload(payload);
      setActiveTab('overview');
      setActionError(null);
      setNeedsManagerSetup(false);
    },
    [applyWorkspacePayload]
  );

  const handleSignOut = useCallback(() => {
    const tokenToRevoke = authToken;
    if (tokenToRevoke) {
      void fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenToRevoke}` },
      }).catch(() => {});
    }
    setAuthToken(null);
    setCurrentUser(null);
    setFleet([]);
    setBranches([]);
    setNetworkBranches([]);
    setEmployees([]);
    setRecoveryCases([]);
    setPartsInventory([]);
    setSelectedVehicleId('');
    setWorkspaceVehicleId(undefined);
    setAssistantOpen(false);
    setActiveTab('overview');
    setActionError(null);
    void checkAuthStatus();
  }, [authToken, checkAuthStatus]);

  const apiRequest = useCallback(
    async (
      url: string,
      options: { method?: string; body?: unknown } = {},
      successMessage?: string
    ): Promise<Record<string, unknown> | null> => {
      if (!authToken) return null;
      setActionError(null);
      try {
        const res = await fetch(url, {
          method: options.method ?? 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        });
        const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (res.status === 401) {
          handleSignOut();
          showToast('error', 'Your session expired. Please sign in again.');
          return null;
        }
        if (!res.ok) {
          const msg =
            typeof payload?.error === 'string'
              ? payload.error
              : `Request failed (${res.status}).`;
          throw new Error(msg);
        }
        applyWorkspacePayload(payload);
        if (successMessage) {
          showToast('success', successMessage);
        }
        return payload;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Operation could not be completed.';
        setActionError(msg);
        showToast('error', msg);
        return null;
      }
    },
    [authToken, applyWorkspacePayload, handleSignOut, showToast]
  );

  // Enforce Manager-only tab guard
  const safeActiveTab: NavTab =
    currentUser?.role !== 'MANAGER' && MANAGER_ONLY_TABS.includes(activeTab)
      ? 'overview'
      : activeTab;

  const selectedVehicle = useMemo(
    () => fleet.find((v) => v.id === selectedVehicleId) ?? fleet[0] ?? null,
    [fleet, selectedVehicleId]
  );

  const pendingApprovalCount = useMemo(
    () =>
      fleet.filter(
        (v) =>
          v.approvalStatus === 'Pending Approval' ||
          v.approvalStatus === 'Reassessment Required'
      ).length +
      recoveryCases.filter(
        (c) =>
          c.status === 'Submitted for Review' ||
          c.status === 'Under Manager Review'
      ).length,
    [fleet, recoveryCases]
  );

  const activeDraftCase = useMemo(() => {
    if (!selectedVehicle) return null;
    return (
      recoveryCases.find(
        (c) =>
          c.vehicleId === selectedVehicle.id &&
          (c.status === 'Draft' || c.status === 'Revision Requested')
      ) ?? null
    );
  }, [recoveryCases, selectedVehicle]);

  const handleOpenVehicleCase = (vehicleId: string) => {
    setSelectedVehicleId(vehicleId);
    setActiveTab('workbench');
  };

  const handleOpenRecoveryWorkspace = (
    focus: WorkspaceActionFocus = 'new_case',
    vehicleId?: string
  ) => {
    setWorkspaceFocus(focus);
    setWorkspaceVehicleId(vehicleId);
    if (vehicleId) {
      setSelectedVehicleId(vehicleId);
    }
    setActiveTab('workspace');
  };

  const handleReverifyDiagnostic = (vehicleId: string) => {
    void apiRequest(
      `/api/fleet/${encodeURIComponent(vehicleId)}/reverify`,
      { method: 'POST' },
      `Inspection and battery evidence refreshed and saved for ${vehicleId}.`
    );
  };

  const handleSelectDestination = (vehicleId: string, storeId: string) => {
    void apiRequest(
      `/api/fleet/${encodeURIComponent(vehicleId)}/destination`,
      { method: 'POST', body: { storeId } },
      `Updated destination branch for ${vehicleId} and recalculated recovery returns.`
    );
  };

  const handleApproveCase = (vehicleId: string) => {
    void apiRequest(
      `/api/fleet/${encodeURIComponent(vehicleId)}/approve`,
      { method: 'POST' },
      `Recovery plan approved for ${vehicleId}. Execution tasks are now active.`
    );
  };

  const handleRejectCase = (vehicleId: string, reason: string) => {
    void apiRequest(
      `/api/fleet/${encodeURIComponent(vehicleId)}/reject`,
      { method: 'POST', body: { reason } },
      `Recommendation returned for ${vehicleId} with manager rationale logged.`
    );
  };

  const handleToggleTask = (vehicleId: string, taskId: string) => {
    void apiRequest(
      `/api/fleet/${encodeURIComponent(vehicleId)}/tasks/${encodeURIComponent(taskId)}/toggle`,
      { method: 'POST' },
      `Task progress saved for ${vehicleId}.`
    );
  };

  const handleUpdateTaskDetailed = (
    vehicleId: string,
    taskId: string,
    payload: {
      status: RecoveryTask['status'];
      completionNotes?: string;
      evidenceDocId?: string;
    }
  ) => {
    void apiRequest(
      `/api/fleet/${encodeURIComponent(vehicleId)}/tasks/${encodeURIComponent(taskId)}/toggle`,
      { method: 'POST', body: payload },
      `Task update saved for ${vehicleId}.`
    );
  };

  const handleAddTask = (
    vehicleId: string,
    task: {
      title: string;
      owner: string;
      store: string;
      dueDay: number;
      assignedEmployeeId?: string;
    }
  ) => {
    void apiRequest(
      `/api/fleet/${encodeURIComponent(vehicleId)}/tasks`,
      { method: 'POST', body: task },
      `New action task logged for ${vehicleId}.`
    );
  };

  const handleSimulateReassessment = (vehicleId: string) => {
    void apiRequest(
      `/api/fleet/${encodeURIComponent(vehicleId)}/reassess`,
      { method: 'POST' },
      `Re-evaluated ${vehicleId} after 7-day market shift and updated priority queue.`
    );
  };

  const handleResetFleet = () => {
    void apiRequest(
      '/api/fleet/reset',
      { method: 'POST' },
      'Demo inventory and approvals restored to initial state.'
    );
  };

  const handleUploadDocument = async (
    vehicleId: string,
    file: File,
    category: VehicleDocument['category'],
    isImage: boolean
  ) => {
    if (file.size > 3 * 1024 * 1024) {
      showToast('error', 'Uploaded file must be 3 MB or smaller.');
      return;
    }
    const base64Data = await fileToBase64(file);
    await apiRequest(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/files`,
      {
        method: 'POST',
        body: {
          name: file.name,
          mimeType: file.type || (isImage ? 'image/jpeg' : 'application/pdf'),
          base64Data,
          category,
          isImage,
        },
      },
      `Uploaded ${file.name} to ${vehicleId}.`
    );
  };

  // Recovery Cases & Parts handlers
  const handleCreateRecoveryCase = async (payload: {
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
  }): Promise<RecoveryCase | null> => {
    const res = await apiRequest(
      '/api/recovery-cases',
      { method: 'POST', body: payload },
      payload.approveImmediately
        ? `Created and directly approved recovery plan for ${payload.vehicleId}.`
        : payload.submitImmediately
          ? `Submitted recovery plan, reports, and data for ${payload.vehicleId} to Manager Review.`
          : `Saved recovery case draft for ${payload.vehicleId}.`
    );
    return (res?.recoveryCase as RecoveryCase | undefined) ?? null;
  };

  const handleUpdateRecoveryCase = async (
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
  ): Promise<RecoveryCase | null> => {
    const res = await apiRequest(
      `/api/recovery-cases/${encodeURIComponent(caseId)}`,
      { method: 'PATCH', body: payload },
      `Updated recovery case ${caseId}.`
    );
    return (res?.recoveryCase as RecoveryCase | undefined) ?? null;
  };

  const handleSubmitRecoveryCase = async (
    caseId: string,
    payload?: {
      selectedStrategyKey?: StrategyKey;
      selectedDestinationStoreId?: string;
      selectedPartsSourceId?: string;
      partsPlanNote?: string;
      strategyRationale?: string;
    }
  ): Promise<RecoveryCase | null> => {
    const res = await apiRequest(
      `/api/recovery-cases/${encodeURIComponent(caseId)}/submit`,
      { method: 'POST', body: payload ?? {} },
      `Submitted ${caseId} for Manager approval.`
    );
    return (res?.recoveryCase as RecoveryCase | undefined) ?? null;
  };

  const handleReviewRecoveryCase = async (
    caseId: string,
    decision: 'Under Manager Review' | 'Approved' | 'Rejected' | 'Revision Requested',
    reason?: string
  ): Promise<RecoveryCase | null> => {
    const res = await apiRequest(
      `/api/recovery-cases/${encodeURIComponent(caseId)}/review`,
      { method: 'POST', body: { decision, reason } },
      `Recorded manager decision (${decision}) for ${caseId}.`
    );
    return (res?.recoveryCase as RecoveryCase | undefined) ?? null;
  };

  const handleLogExecution = async (
    caseId: string,
    stage: 'Execution in Progress' | 'Completed',
    note: string
  ): Promise<RecoveryCase | null> => {
    const res = await apiRequest(
      `/api/recovery-cases/${encodeURIComponent(caseId)}/execute`,
      { method: 'POST', body: { stage, note } },
      `Logged ${stage} update for ${caseId}.`
    );
    return (res?.recoveryCase as RecoveryCase | undefined) ?? null;
  };

  const handleRecordOutcome = async (
    caseId: string,
    payload: {
      actualSaleProceeds: number;
      actualTotalCost: number;
      daysToClose: number;
      outcomeNotes: string;
      markVehicleSold?: boolean;
    }
  ): Promise<RecoveryCase | null> => {
    const res = await apiRequest(
      `/api/recovery-cases/${encodeURIComponent(caseId)}/outcome`,
      { method: 'POST', body: payload },
      `Final outcome recorded for ${caseId}.`
    );
    return (res?.recoveryCase as RecoveryCase | undefined) ?? null;
  };

  const handleCreatePart = async (payload: {
    storeId: string;
    partCode: string;
    partName: string;
    category: string;
    compatibleCategories: VehicleCategory[];
    quantity: number;
    unitPrice: number;
    leadTimeDays: number;
  }): Promise<boolean> => {
    const res = await apiRequest(
      '/api/parts',
      { method: 'POST', body: payload },
      `Added ${payload.partName} to ${payload.storeId} stock.`
    );
    return Boolean(res);
  };

  const handleShortlistDestinationForCase = (caseId: string, storeId: string) => {
    void handleUpdateRecoveryCase(caseId, {
      selectedDestinationStoreId: storeId,
    });
  };

  // Store CRUD handlers
  const handleCreateStore = async (payload: {
    id?: string;
    name: string;
    city: string;
    address: string;
    phone: string;
    email: string;
    managerName: string;
    coordinates?: StoreCoordinates;
    timezone?: string;
    openingHours?: Record<WeekdayKey, DailyOpeningHours>;
    evDemandIndex: number;
    suvDemandIndex: number;
    sedanDemandIndex: number;
    serviceBayUtilization: number;
    partsInStock: string[];
  }) => {
    const res = await apiRequest(
      '/api/stores',
      { method: 'POST', body: payload },
      `Created branch ${payload.name}.`
    );
    return Boolean(res);
  };

  const handleUpdateStore = async (
    storeId: string,
    payload: Partial<StoreBranch>
  ) => {
    const res = await apiRequest(
      `/api/stores/${encodeURIComponent(storeId)}`,
      { method: 'PATCH', body: payload },
      `Updated store details for ${storeId}.`
    );
    return Boolean(res);
  };

  const handleToggleStoreStatus = async (
    storeId: string,
    status: 'Active' | 'Inactive'
  ) => {
    await apiRequest(
      `/api/stores/${encodeURIComponent(storeId)}/status`,
      { method: 'POST', body: { status } },
      `Store ${storeId} marked ${status}.`
    );
  };

  // Employee CRUD handlers
  const handleCreateEmployee = async (payload: {
    name: string;
    email: string;
    role: UserRole;
    assignedStoreIds: string[];
    password?: string;
    phone?: string;
    jobTitle?: string;
  }) => {
    const res = await apiRequest(
      '/api/employees',
      { method: 'POST', body: payload },
      `Created account for ${payload.name}.`
    );
    return {
      ok: Boolean(res),
      inviteCode: typeof res?.inviteCode === 'string' ? res.inviteCode : undefined,
    };
  };

  const handleUpdateEmployee = async (
    employeeId: string,
    payload: {
      name?: string;
      role?: UserRole;
      assignedStoreIds?: string[];
      phone?: string;
      jobTitle?: string;
      newPassword?: string;
    }
  ) => {
    const res = await apiRequest(
      `/api/employees/${encodeURIComponent(employeeId)}`,
      { method: 'PATCH', body: payload },
      'Updated team member permissions.'
    );
    return Boolean(res);
  };

  const handleToggleEmployeeStatus = async (
    employeeId: string,
    status: 'Active' | 'Deactivated'
  ) => {
    await apiRequest(
      `/api/employees/${encodeURIComponent(employeeId)}/status`,
      { method: 'POST', body: { status } },
      `Account marked ${status}.`
    );
  };

  const handleRegenerateInvite = async (employeeId: string) => {
    const res = await apiRequest(
      `/api/employees/${encodeURIComponent(employeeId)}/invite`,
      { method: 'POST' },
      'Generated a fresh one-time onboarding invite code.'
    );
    return {
      ok: Boolean(res),
      inviteCode: typeof res?.inviteCode === 'string' ? res.inviteCode : undefined,
    };
  };

  // Vehicle Create / Edit / CSV Import handlers
  const handleCreateVehicle = async (payload: {
    id: string;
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
    acquisitionDate?: string;
    inventoryDate?: string;
    acquisitionCost?: number;
    vehicleCondition?: string;
    operationalStatus?: VehicleOperationalStatus;
    daysInInventory: number;
    listPrice: number;
    marketBenchmarkPrice: number;
    dailyHoldingCost: number;
    assignedEmployeeId?: string;
    initialAttachment?: {
      file: File;
      category: VehicleDocument['category'];
      isImage: boolean;
    };
  }) => {
    const { initialAttachment, ...vehicleBody } = payload;
    const res = await apiRequest(
      '/api/vehicles',
      { method: 'POST', body: vehicleBody },
      `Added vehicle ${payload.id} (${payload.modelName}) to fleet.`
    );
    if (res) {
      setSelectedVehicleId(payload.id);
      if (initialAttachment) {
        await handleUploadDocument(
          payload.id,
          initialAttachment.file,
          initialAttachment.category,
          initialAttachment.isImage
        );
      }
    }
    return Boolean(res);
  };

  const handleUpdateVehicle = async (
    vehicleId: string,
    payload: {
      registrationNumber?: string;
      make?: string;
      modelName: string;
      variant?: string;
      trim: string;
      year: number;
      vehicleCategory?: VehicleCategory;
      storeId: string;
      acquisitionDate?: string;
      inventoryDate?: string;
      acquisitionCost?: number;
      vehicleCondition?: string;
      operationalStatus?: VehicleOperationalStatus;
      daysInInventory: number;
      listPrice: number;
      marketBenchmarkPrice: number;
      dailyHoldingCost: number;
      assignedEmployeeId?: string;
    }
  ) => {
    const res = await apiRequest(
      `/api/vehicles/${encodeURIComponent(vehicleId)}`,
      { method: 'PATCH', body: payload },
      `Updated vehicle ${vehicleId}.`
    );
    return Boolean(res);
  };

  const handleImportCsvRows = async (
    rows: Array<{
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
    }>
  ) => {
    const res = await apiRequest(
      '/api/vehicles/import',
      { method: 'POST', body: { rows } },
      `Imported ${rows.length} vehicle records.`
    );
    return Boolean(res);
  };

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF9F5] text-sm font-medium text-slate-600">
        Initialising VECTRA workspace...
      </div>
    );
  }

  if (!authToken || !currentUser) {
    return (
      <AuthGate
        needsManagerSetup={needsManagerSetup}
        envPasscodeConfigured={envPasscodeConfigured}
        organization={organization}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const isManager = currentUser.role === 'MANAGER';

  return (
    <div className="flex min-h-screen bg-[#FAF9F5] text-slate-900">
      <Sidebar
        user={currentUser}
        activeTab={safeActiveTab}
        onSelectTab={setActiveTab}
        pendingApprovalCount={pendingApprovalCount}
        selectedVehicleId={selectedVehicle?.id ?? ''}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSignOut={handleSignOut}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean 3-Zone Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-8 border-b border-slate-200/80 bg-white/95 px-4 backdrop-blur-xs sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className="font-display font-bold text-[#0B1742] hover:text-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                VECTRA
              </button>
              <span className="text-slate-300" aria-hidden="true">/</span>
              <span className="font-medium text-slate-700 whitespace-nowrap truncate">
                {TAB_LABELS[safeActiveTab]}
              </span>
              {(safeActiveTab === 'workbench' || safeActiveTab === 'network') &&
                selectedVehicle && (
                  <>
                    <span className="text-slate-300" aria-hidden="true">/</span>
                    <span className="font-mono text-xs font-semibold text-[#1D4ED8] whitespace-nowrap shrink-0">
                      {selectedVehicle.id}
                    </span>
                  </>
                )}
            </nav>
          </div>

          <button
            type="button"
            onClick={() => setAssistantOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F1F5C] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-300" />
            AI Assistant
          </button>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="mx-auto max-w-[1240px]">
            <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

            {safeActiveTab === 'overview' &&
              (isManager ? (
                <FleetOverview
                  fleet={fleet}
                  branches={branches}
                  employees={employees}
                  authToken={authToken}
                  selectedVehicleId={selectedVehicle?.id ?? ''}
                  onSelectVehicle={handleOpenVehicleCase}
                  onNavigateTab={setActiveTab}
                  onOpenQuickAddVehicle={() =>
                    setVehicleModal({ open: true, mode: 'manual', vehicle: null })
                  }
                  onOpenQuickImportCsv={() =>
                    setVehicleModal({ open: true, mode: 'csv', vehicle: null })
                  }
                />
              ) : (
                <EmployeeDashboard
                  user={currentUser}
                  authToken={authToken}
                  stores={branches}
                  fleet={fleet}
                  recoveryCases={recoveryCases}
                  onInspectVehicle={handleOpenVehicleCase}
                  onUpdateTask={handleUpdateTaskDetailed}
                  onUploadDocument={handleUploadDocument}
                  onOpenTasksView={() => setActiveTab('orchestration')}
                  onOpenRecoveryWorkspace={handleOpenRecoveryWorkspace}
                  onOpenAddVehicle={() =>
                    setVehicleModal({ open: true, mode: 'manual', vehicle: null })
                  }
                />
              ))}

            {safeActiveTab === 'workspace' && (
              <RecoveryWorkspace
                user={currentUser}
                authToken={authToken}
                fleet={fleet}
                stores={branches}
                networkBranches={networkBranches}
                recoveryCases={recoveryCases}
                partsInventory={partsInventory}
                initialFocus={workspaceFocus}
                initialVehicleId={workspaceVehicleId}
                onOpenAddVehicle={() =>
                  setVehicleModal({ open: true, mode: 'manual', vehicle: null })
                }
                onInspectVehicle={handleOpenVehicleCase}
                onUploadDocument={handleUploadDocument}
                onCreateRecoveryCase={handleCreateRecoveryCase}
                onUpdateRecoveryCase={handleUpdateRecoveryCase}
                onSubmitRecoveryCase={handleSubmitRecoveryCase}
                onReviewRecoveryCase={handleReviewRecoveryCase}
                onLogExecution={handleLogExecution}
                onRecordOutcome={handleRecordOutcome}
                onCreatePart={handleCreatePart}
              />
            )}

            {safeActiveTab === 'workbench' &&
              (selectedVehicle ? (
                <CaseWorkbench
                  fleet={fleet}
                  vehicle={selectedVehicle}
                  userRole={currentUser.role}
                  authToken={authToken}
                  onSelectVehicle={(id) => setSelectedVehicleId(id)}
                  onEditVehicle={(v) =>
                    setVehicleModal({ open: true, mode: 'edit', vehicle: v })
                  }
                  onUploadDocument={handleUploadDocument}
                  onReverifyDiagnostic={handleReverifyDiagnostic}
                  onSelectDestination={handleSelectDestination}
                  onApproveCase={handleApproveCase}
                  onToggleTask={handleToggleTask}
                  onOpenStoreNetwork={() => setActiveTab('network')}
                  onRouteToOrchestration={() => setActiveTab('orchestration')}
                />
              ) : (
                <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-600">
                  No vehicles are available in your current store scope.
                </div>
              ))}

            {safeActiveTab === 'network' &&
              (selectedVehicle ? (
                <CrossStoreNetwork
                  fleet={fleet}
                  branches={branches}
                  networkBranches={networkBranches}
                  assignedStoreIds={currentUser.assignedStoreIds}
                  selectedVehicle={selectedVehicle}
                  userRole={currentUser.role}
                  authToken={authToken}
                  activeDraftCase={activeDraftCase}
                  onChangeVehicle={(id) => setSelectedVehicleId(id)}
                  onSelectDestination={handleSelectDestination}
                  onShortlistDestinationForCase={handleShortlistDestinationForCase}
                  onOpenWorkbench={handleOpenVehicleCase}
                />
              ) : (
                <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-600">
                  No vehicles are available in your current store scope.
                </div>
              ))}

            {safeActiveTab === 'orchestration' && (
              <OrchestrationQueue
                fleet={fleet}
                userRole={currentUser.role}
                authToken={authToken}
                employees={employees}
                actionError={actionError}
                onDismissError={() => setActionError(null)}
                onApproveCase={handleApproveCase}
                onRejectCase={handleRejectCase}
                onToggleTask={handleToggleTask}
                onAddTask={handleAddTask}
                onSimulateReassessment={handleSimulateReassessment}
                onResetFleet={handleResetFleet}
                onInspectCase={handleOpenVehicleCase}
              />
            )}

            {safeActiveTab === 'validation' && isManager && (
              <ValidationStressLab fleet={fleet} recoveryCases={recoveryCases} />
            )}

            {safeActiveTab === 'stores' && isManager && (
              <StoreManagement
                stores={branches}
                fleet={fleet}
                employees={employees}
                onCreateStore={handleCreateStore}
                onUpdateStore={handleUpdateStore}
                onToggleStoreStatus={handleToggleStoreStatus}
                onInspectVehicle={handleOpenVehicleCase}
                onNavigateEmployees={() => setActiveTab('employees')}
              />
            )}

            {safeActiveTab === 'employees' && isManager && (
              <EmployeeManagement
                currentUserId={currentUser.id}
                employees={employees}
                stores={branches}
                fleet={fleet}
                onCreateEmployee={handleCreateEmployee}
                onUpdateEmployee={handleUpdateEmployee}
                onToggleEmployeeStatus={handleToggleEmployeeStatus}
                onRegenerateInvite={handleRegenerateInvite}
              />
            )}

            {safeActiveTab === 'reports' && isManager && (
              <ReportsView
                authToken={authToken}
                stores={branches}
                onToast={showToast}
              />
            )}

            {safeActiveTab === 'audit' && isManager && (
              <AuditLogView authToken={authToken} stores={branches} />
            )}
          </div>
        </main>
      </div>

      <VehicleManagementModal
        key={`${vehicleModal.open}-${vehicleModal.mode}-${vehicleModal.vehicle?.id ?? 'new'}`}
        open={vehicleModal.open}
        initialMode={
          !isManager && vehicleModal.mode === 'csv' ? 'manual' : vehicleModal.mode
        }
        vehicleToEdit={vehicleModal.vehicle}
        userRole={currentUser.role}
        stores={branches}
        employees={employees}
        existingFleet={fleet}
        onClose={() =>
          setVehicleModal((prev) => ({ ...prev, open: false, vehicle: null }))
        }
        onCreateVehicle={handleCreateVehicle}
        onUpdateVehicle={handleUpdateVehicle}
        onImportCsvRows={handleImportCsvRows}
      />

      <AiAssistantWidget
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        user={currentUser}
        authToken={authToken}
        activeTab={safeActiveTab}
        selectedVehicleId={selectedVehicle?.id}
      />
    </div>
  );
}
