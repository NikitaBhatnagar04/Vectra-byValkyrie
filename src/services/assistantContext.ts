import type {
  RecoveryTask,
  SessionUser,
  StoreBranch,
  VehicleRecord,
} from '../types/vectra';
import { getRecommendedStrategy } from '../engine/decisionEngine';

export interface AuthorizedAssistantSnapshot {
  organizationId: string;
  organizationName: string;
  userId: string;
  userRole: SessionUser['role'];
  accessibleStoreIds: string[];
  stores: Array<{
    id: string;
    name: string;
    city: string;
    activeAgedUnits: number;
  }>;
  vehicles: Array<{
    id: string;
    modelName: string;
    storeId: string;
    storeName: string;
    daysInInventory: number;
    riskTier: string;
    approvalStatus: string;
    recommendedAction: string;
    expectedUplift?: number;
  }>;
  openTasks: Array<{
    vehicleId: string;
    taskId: string;
    title: string;
    owner: string;
    status: RecoveryTask['status'];
    dueDay: number;
  }>;
}

/**
 * Architectural boundary for a future contextual VECTRA AI assistant.
 * Filters all organisational records strictly by the caller's organisation,
 * role, and assigned store permissions before prompt assembly.
 */
export function buildAuthorizedAssistantContext(
  user: SessionUser,
  stores: StoreBranch[],
  fleet: VehicleRecord[]
): AuthorizedAssistantSnapshot {
  const canAccessStore = (storeId: string) =>
    user.role === 'MANAGER' || user.assignedStoreIds.includes(storeId);

  const authorizedStores = stores.filter(
    (s) => (!s.organizationId || s.organizationId === user.organizationId) && canAccessStore(s.id)
  );
  const authorizedVehicles = fleet.filter(
    (v) => (!v.organizationId || v.organizationId === user.organizationId) && canAccessStore(v.storeId)
  );

  return {
    organizationId: user.organizationId,
    organizationName: user.organizationName,
    userId: user.id,
    userRole: user.role,
    accessibleStoreIds: authorizedStores.map((s) => s.id),
    stores: authorizedStores.map((s) => ({
      id: s.id,
      name: s.name,
      city: s.city,
      activeAgedUnits: s.activeAgedUnits,
    })),
    vehicles: authorizedVehicles.map((v) => {
      const rec = getRecommendedStrategy(v);
      return {
        id: v.id,
        modelName: v.modelName,
        storeId: v.storeId,
        storeName: v.storeName,
        daysInInventory: v.daysInInventory,
        riskTier: v.riskTier,
        approvalStatus: v.approvalStatus,
        recommendedAction: rec.label,
        // Employees only see operational recommendations, not org-wide financial uplift metrics
        ...(user.role === 'MANAGER' ? { expectedUplift: rec.benefitVsDoNothing } : {}),
      };
    }),
    openTasks: authorizedVehicles.flatMap((v) =>
      v.tasks
        .filter((t) => t.status !== 'Completed')
        .map((t) => ({
          vehicleId: v.id,
          taskId: t.id,
          title: t.title,
          owner: t.owner,
          status: t.status,
          dueDay: t.dueDay,
        }))
    ),
  };
}
