import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Prisma } from '@prisma/client';
import { prisma, UPLOADS_DIR } from './db.ts';
import { DEFAULT_ORG, ensureOrganizationAndRoles, seedBaselineDemoData } from './seedData.ts';
import {
  generateInviteCode,
  generateOpaqueSessionToken,
  hashInviteToken,
  hashPassword,
  hashSessionToken,
  safeUploadPath,
  verifyEnvManagerPasscode,
  verifyPassword,
} from './security.ts';
import {
  buildTasksForStrategy,
  computeRiskTier,
  computeStrategies,
  formatINR,
  getRecommendedStrategy,
} from '../src/engine/decisionEngine.ts';
import type {
  AuditCategory,
  AuditLogEntry,
  CaseEvent,
  CrossStoreOption,
  DailyOpeningHours,
  ManagerReportPayload,
  OrganizationInfo,
  PartsInventoryItem,
  PowertrainType,
  RecoveryCase,
  RecoveryCaseDecisionSnapshot,
  RecoveryCaseLifecycleStatus,
  RecoveryProblemCategory,
  RecoveryTask,
  SessionUser,
  ShapBlocker,
  StoreBranch,
  StoreCoordinates,
  StrategyBaseSpec,
  StrategyKey,
  UserAccount,
  UserRole,
  VehicleCategory,
  VehicleDocument,
  VehicleInspectionRecord,
  VehicleOperationalStatus,
  VehicleRecord,
  WeekdayKey,
} from '../src/types/vectra.ts';

export { UPLOADS_DIR };

export function currentTimestamp(): string {
  return new Date().toISOString().slice(0, 16).replace('T', ' ');
}

function formatDbTimestamp(dt: Date | null | undefined): string {
  if (!dt) return currentTimestamp();
  return dt.toISOString().slice(0, 16).replace('T', ' ');
}

export function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}

const VEHICLE_INCLUDE = Prisma.validator<Prisma.VehicleInclude>()({
  store: true,
  diagnosis: true,
  blockers: { orderBy: { impactDays: 'desc' } },
  strategies: true,
  transfers: { include: { toStore: true }, orderBy: { compositeScore: 'desc' } },
  documents: { orderBy: { uploadedAt: 'desc' } },
  tasks: { orderBy: [{ dueDay: 'asc' }, { createdAt: 'asc' }] },
});

type VehicleWithRelations = Prisma.VehicleGetPayload<{ include: typeof VEHICLE_INCLUDE }>;

const CASE_INCLUDE = Prisma.validator<Prisma.RecoveryCaseInclude>()({
  financialCalculation: true,
  approvals: { orderBy: { reviewedAt: 'desc' }, take: 1 },
});

type CaseWithRelations = Prisma.RecoveryCaseGetPayload<{ include: typeof CASE_INCLUDE }>;

type UserWithAssignments = Prisma.UserGetPayload<{
  include: { storeAssignments: true; organization: true };
}>;

function toPublicUser(user: Prisma.UserGetPayload<{ include: { storeAssignments: true } }>): UserAccount {
  return {
    id: user.id,
    organizationId: user.organizationId,
    name: user.name,
    email: user.email,
    role: (user.role === 'MANAGER' ? 'MANAGER' : 'EMPLOYEE') as UserRole,
    assignedStoreIds: user.storeAssignments.map((a) => a.storeId),
    status: (user.status === 'Deactivated' ? 'Deactivated' : 'Active'),
    phone: user.phone ?? undefined,
    jobTitle: user.jobTitle ?? undefined,
    hasPassword: Boolean(user.passwordHash),
    hasPendingInvite: Boolean(user.inviteTokenHash),
    createdAt: formatDbTimestamp(user.createdAt),
    updatedAt: formatDbTimestamp(user.updatedAt),
    lastLoginAt: user.lastLoginAt ? formatDbTimestamp(user.lastLoginAt) : undefined,
  };
}

function toSessionUser(user: UserWithAssignments): SessionUser {
  return {
    id: user.id,
    organizationId: user.organizationId,
    organizationName: user.organization.name,
    name: user.name,
    email: user.email,
    role: (user.role === 'MANAGER' ? 'MANAGER' : 'EMPLOYEE') as UserRole,
    assignedStoreIds: user.storeAssignments.map((a) => a.storeId),
  };
}

function toStoreBranch(store: Prisma.StoreGetPayload<object>, activeAgedUnits: number): StoreBranch {
  return {
    id: store.id,
    organizationId: store.organizationId,
    name: store.name,
    city: store.city,
    address: store.address ?? undefined,
    phone: store.phone ?? undefined,
    email: store.email ?? undefined,
    managerName: store.managerName ?? undefined,
    status: store.status === 'Inactive' ? 'Inactive' : 'Active',
    createdAt: formatDbTimestamp(store.createdAt).slice(0, 10),
    coordinates:
      store.lat !== null && store.lng !== null
        ? { lat: store.lat, lng: store.lng }
        : undefined,
    timezone: store.timezone ?? undefined,
    openingHours: store.openingHours
      ? (store.openingHours as unknown as Record<WeekdayKey, DailyOpeningHours>)
      : undefined,
    evDemandIndex: store.evDemandIndex,
    suvDemandIndex: store.suvDemandIndex,
    sedanDemandIndex: store.sedanDemandIndex,
    serviceBayUtilization: store.serviceBayUtilization,
    partsInStock: [...store.partsInStock],
    avgTurnDays: store.avgTurnDays,
    activeAgedUnits,
  };
}

const STRATEGY_ORDER: StrategyKey[] = [
  'hold',
  'reprice',
  'repair',
  'transfer',
  'repair_transfer',
  'wholesale',
];

function toVehicleRecord(v: VehicleWithRelations): VehicleRecord {
  const shortStore = v.store.name.split(' — ')[0];
  const orderedStrategies: StrategyBaseSpec[] = [...v.strategies]
    .sort(
      (a, b) =>
        STRATEGY_ORDER.indexOf(a.key as StrategyKey) -
        STRATEGY_ORDER.indexOf(b.key as StrategyKey)
    )
    .map((s) => ({
      key: s.key as StrategyKey,
      label: s.label,
      expectedProceeds: s.expectedProceeds,
      estimatedDays: s.estimatedDays,
      repairCost: s.repairCost,
      transferCost: s.transferCost,
      actionCost: s.actionCost,
      usesRepair: s.usesRepair,
      usesTransfer: s.usesTransfer,
      feasible: s.feasible,
      infeasibilityReason: s.infeasibilityReason ?? undefined,
      notes: s.notes,
    }));

  const crossStoreOptions: CrossStoreOption[] = v.transfers.map((t) => ({
    storeId: t.toStoreId,
    storeName: t.toStore.name,
    city: t.toStore.city,
    segmentDemandIndex: t.segmentDemandIndex,
    expectedDaysAtStore: t.expectedDaysAtStore,
    transferCost: t.transferCost,
    transitDays: t.transitDays,
    hasRequiredPart: t.hasRequiredPart,
    partName: t.partName ?? undefined,
    partEtaDays: t.partEtaDays ?? undefined,
    compositeScore: t.compositeScore,
    feasible: t.feasible,
    rationale: t.rationale,
  }));

  const documents: VehicleDocument[] = v.documents.map((d) => ({
    id: d.id,
    name: d.originalName,
    category: d.category as VehicleDocument['category'],
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    uploadedBy: d.uploadedBy,
    uploadedAt: formatDbTimestamp(d.uploadedAt),
    url: d.filePath ? `/api/files/${d.id}` : '',
  }));

  const blockers: ShapBlocker[] = v.blockers.map((b) => ({
    id: b.id,
    factor: b.factor,
    category: b.category as ShapBlocker['category'],
    impactDays: b.impactDays,
    ruleCode: b.ruleCode,
    evidence: b.evidence,
    severity: b.severity as ShapBlocker['severity'],
  }));

  const tasks: RecoveryTask[] = v.tasks.map((t) => ({
    id: t.id,
    title: t.title,
    owner: t.owner,
    assignedEmployeeId: t.assignedEmployeeId ?? undefined,
    store: t.store,
    status: t.status as RecoveryTask['status'],
    dueDay: t.dueDay,
    completionNotes: t.completionNotes ?? undefined,
    evidenceDocId: t.evidenceDocId ?? undefined,
    completedAt: t.completedAt ? formatDbTimestamp(t.completedAt) : undefined,
  }));

  const events = Array.isArray(v.eventsJson)
    ? (v.eventsJson as unknown as CaseEvent[])
    : [];

  return {
    id: v.id,
    organizationId: v.organizationId,
    vin: v.vin,
    registrationNumber: v.registrationNumber ?? undefined,
    make: v.make ?? undefined,
    modelName: v.modelName,
    variant: v.variant ?? undefined,
    trim: v.trim,
    year: v.year,
    powertrain: v.powertrain as PowertrainType,
    vehicleCategory: (v.vehicleCategory ?? undefined) as VehicleCategory | undefined,
    storeId: v.storeId,
    storeName: shortStore,
    selectedDestinationId: v.selectedDestinationId ?? undefined,
    acquisitionDate: v.acquisitionDate ?? undefined,
    inventoryDate: v.inventoryDate ?? undefined,
    acquisitionCost: v.acquisitionCost ?? undefined,
    vehicleCondition: v.vehicleCondition ?? undefined,
    operationalStatus: v.operationalStatus as VehicleOperationalStatus,
    daysInInventory: v.daysInInventory,
    riskTier: v.riskTier as VehicleRecord['riskTier'],
    predictedMedianDays: v.predictedMedianDays,
    confidenceInterval: [v.confidenceLow, v.confidenceHigh],
    dailyHoldingCost: v.dailyHoldingCost,
    listPrice: v.listPrice,
    marketBenchmarkPrice: v.marketBenchmarkPrice,
    anomalyScore: v.anomalyScore,
    imageUrl: v.imageUrl ?? undefined,
    documents,
    assignedEmployeeId: v.assignedEmployeeId ?? undefined,
    updatedAt: formatDbTimestamp(v.updatedAt),
    blockers,
    diagnostic: v.diagnosis
      ? {
          reportId: v.diagnosis.reportId,
          extractedAt: v.diagnosis.extractedAt,
          reportAgeDays: v.diagnosis.reportAgeDays,
          freshness: v.diagnosis.freshness as VehicleRecord['diagnostic']['freshness'],
          completenessScore: v.diagnosis.completenessScore,
          consistencyCheck:
            v.diagnosis.consistencyCheck as VehicleRecord['diagnostic']['consistencyCheck'],
          batterySoH: v.diagnosis.batterySoH ?? undefined,
          batteryChemistry: v.diagnosis.batteryChemistry ?? undefined,
          thermalHealth: v.diagnosis.thermalHealth ?? undefined,
          odometerAtReport: v.diagnosis.odometerAtReport,
          currentOdometer: v.diagnosis.currentOdometer,
          anomalyFlag: v.diagnosis.anomalyFlag,
          anomalyReason: v.diagnosis.anomalyReason ?? undefined,
          ocrConfidence: v.diagnosis.ocrConfidence,
        }
      : {
          reportId: `DIAG-${v.id}`,
          extractedAt: formatDbTimestamp(v.createdAt).slice(0, 10),
          reportAgeDays: 0,
          freshness: 'Missing',
          completenessScore: 0,
          consistencyCheck: 'Passed',
          odometerAtReport: 0,
          currentOdometer: 0,
          anomalyFlag: false,
          ocrConfidence: 0,
        },
    crossStoreOptions,
    strategies: orderedStrategies,
    approvalStatus: v.approvalStatus as VehicleRecord['approvalStatus'],
    rejectionReason: v.rejectionReason ?? undefined,
    tasks,
    events,
  };
}

function toRecoveryCase(c: CaseWithRelations): RecoveryCase {
  const latestApproval = c.approvals[0];
  const snapshot: RecoveryCaseDecisionSnapshot | undefined = c.financialCalculation
    ? {
        recommendedKey: c.financialCalculation.recommendedKey as StrategyKey,
        recommendedLabel: c.financialCalculation.recommendedLabel,
        selectedKey: c.financialCalculation.selectedKey as StrategyKey,
        selectedLabel: c.financialCalculation.selectedLabel,
        expectedProceeds: c.financialCalculation.expectedProceeds,
        holdingCost: c.financialCalculation.holdingCost,
        actionCost: c.financialCalculation.actionCost,
        netRecovery: c.financialCalculation.netRecovery,
        benefitVsDoNothing: c.financialCalculation.benefitVsDoNothing,
        estimatedDays: c.financialCalculation.estimatedDays,
        computedAt: formatDbTimestamp(c.financialCalculation.computedAt),
      }
    : undefined;

  return {
    id: c.id,
    organizationId: c.organizationId,
    vehicleId: c.vehicleId,
    vehicleModelName: c.vehicleModelName,
    originatingStoreId: c.originatingStoreId,
    originatingStoreName: c.originatingStoreName,
    createdByUserId: c.createdByUserId ?? 'system-seed',
    createdByName: c.createdByName,
    status: c.status as RecoveryCaseLifecycleStatus,
    problemCategory: c.problemCategory as RecoveryProblemCategory,
    description: c.description,
    interventionReason: c.interventionReason,
    observations: c.observations,
    evidenceDocIds: [...c.evidenceDocIds],
    inspection: c.inspectionJson
      ? (c.inspectionJson as unknown as VehicleInspectionRecord)
      : undefined,
    selectedStrategyKey: (c.selectedStrategyKey ?? undefined) as StrategyKey | undefined,
    selectedDestinationStoreId: c.selectedDestinationStoreId ?? undefined,
    selectedPartsSourceId: c.selectedPartsSourceId ?? undefined,
    partsPlanNote: c.partsPlanNote ?? undefined,
    estimatedCost: c.estimatedCost ?? undefined,
    estimatedTimelineDays: c.estimatedTimelineDays ?? undefined,
    strategyRationale: c.strategyRationale ?? undefined,
    decisionSnapshot: snapshot,
    managerReview: latestApproval
      ? {
          reviewerId: latestApproval.reviewerId,
          reviewerName: latestApproval.reviewerName,
          reviewedAt: formatDbTimestamp(latestApproval.reviewedAt),
          decision: latestApproval.decision as 'Approved' | 'Rejected' | 'Revision Requested',
          reason: latestApproval.reason ?? undefined,
        }
      : undefined,
    executionUpdates: Array.isArray(c.executionUpdatesJson)
      ? (c.executionUpdatesJson as unknown as RecoveryCase['executionUpdates'])
      : [],
    statusHistory: Array.isArray(c.statusHistoryJson)
      ? (c.statusHistoryJson as unknown as RecoveryCase['statusHistory'])
      : [],
    finalOutcome: c.finalOutcomeJson
      ? (c.finalOutcomeJson as unknown as RecoveryCase['finalOutcome'])
      : undefined,
    createdAt: formatDbTimestamp(c.createdAt),
    updatedAt: formatDbTimestamp(c.updatedAt),
  };
}

function toPartItem(p: Prisma.PartInventoryGetPayload<object>): PartsInventoryItem {
  return {
    id: p.id,
    organizationId: p.organizationId,
    storeId: p.storeId,
    storeName: p.storeName,
    partCode: p.partCode,
    partName: p.partName,
    category: p.category,
    compatibleCategories: p.compatibleCategories as VehicleCategory[],
    quantity: p.quantity,
    unitPrice: p.unitPrice,
    leadTimeDays: p.leadTimeDays,
    availability: p.availability as PartsInventoryItem['availability'],
    sourceType: p.sourceType as PartsInventoryItem['sourceType'],
    supplierNote: p.supplierNote ?? undefined,
  };
}

function toAuditEntry(a: Prisma.AuditLogGetPayload<object>): AuditLogEntry {
  return {
    id: a.id,
    timestamp: formatDbTimestamp(a.timestamp),
    organizationId: a.organizationId,
    userId: a.userId,
    userName: a.userName,
    userRole: a.userRole as AuditLogEntry['userRole'],
    action: a.action,
    category: a.category as AuditCategory,
    affectedRecordId: a.affectedRecordId,
    affectedRecordLabel: a.affectedRecordLabel,
    storeId: a.storeId ?? undefined,
    storeName: a.storeName ?? undefined,
    previousValue: a.previousValue ?? undefined,
    newValue: a.newValue ?? undefined,
    details: a.details ?? undefined,
  };
}

async function writeAudit(
  tx: Prisma.TransactionClient,
  organizationId: string,
  entry: Omit<AuditLogEntry, 'id' | 'timestamp' | 'organizationId'>
): Promise<void> {
  await tx.auditLog.create({
    data: {
      id: `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      organizationId,
      userId: entry.userId,
      userName: entry.userName,
      userRole: entry.userRole,
      action: entry.action,
      category: entry.category,
      affectedRecordId: entry.affectedRecordId,
      affectedRecordLabel: entry.affectedRecordLabel,
      storeId: entry.storeId ?? null,
      storeName: entry.storeName ?? null,
      previousValue: entry.previousValue ?? null,
      newValue: entry.newValue ?? null,
      details: entry.details ?? null,
    },
  });
}

async function createPersistedSession(
  tx: Prisma.TransactionClient,
  user: Pick<SessionUser, 'id' | 'organizationId' | 'role'>
): Promise<string> {
  const { rawToken, tokenHash, expiresAt } = generateOpaqueSessionToken();
  await tx.session.create({
    data: {
      tokenHash,
      userId: user.id,
      organizationId: user.organizationId,
      role: user.role,
      expiresAt,
    },
  });
  return rawToken;
}

class PgStore {
  async initialize(): Promise<void> {
    await seedBaselineDemoData(prisma);
  }

  // ==================== AUTH & SESSIONS ====================

  async getOrganization(): Promise<OrganizationInfo> {
    const org = await prisma.organization.findFirst({ orderBy: { createdAt: 'asc' } });
    if (!org) {
      await ensureOrganizationAndRoles(prisma);
      return DEFAULT_ORG;
    }
    return { id: org.id, name: org.name, region: org.region };
  }

  async needsManagerSetup(): Promise<boolean> {
    const count = await prisma.user.count({
      where: {
        role: 'MANAGER',
        status: 'Active',
        passwordHash: { not: null },
      },
    });
    return count === 0;
  }

  async setupInitialManager(input: {
    name: string;
    email: string;
    password: string;
    organizationName?: string;
  }): Promise<{ user: SessionUser; token: string } | { error: string }> {
    return prisma.$transaction(async (tx) => {
      await ensureOrganizationAndRoles(tx);

      const managerCount = await tx.user.count({
        where: { role: 'MANAGER', status: 'Active', passwordHash: { not: null } },
      });
      if (managerCount > 0) {
        return { error: 'Manager account is already configured for this organisation.' };
      }

      const org = await tx.organization.findFirst({ orderBy: { createdAt: 'asc' } });
      const orgId = org?.id ?? DEFAULT_ORG.id;
      let orgName = org?.name ?? DEFAULT_ORG.name;
      if (input.organizationName?.trim()) {
        const updatedOrg = await tx.organization.update({
          where: { id: orgId },
          data: { name: input.organizationName.trim() },
        });
        orgName = updatedOrg.name;
      }

      const email = input.email.trim().toLowerCase();
      const now = new Date();
      const manager = await tx.user.create({
        data: {
          id: `usr-mgr-${Date.now()}`,
          organizationId: orgId,
          name: input.name,
          email,
          role: 'MANAGER',
          status: 'Active',
          jobTitle: 'Organisation General Manager',
          passwordHash: hashPassword(input.password),
          lastLoginAt: now,
          isSyntheticDemo: false,
        },
        include: { storeAssignments: true, organization: true },
      });

      const sessionUser = toSessionUser({ ...manager, organization: { ...manager.organization, name: orgName } });
      const token = await createPersistedSession(tx, sessionUser);

      await writeAudit(tx, orgId, {
        userId: manager.id,
        userName: manager.name,
        userRole: 'MANAGER',
        action: 'Claimed initial Organisation Manager account & signed in',
        category: 'Authentication',
        affectedRecordId: manager.id,
        affectedRecordLabel: `${manager.name} (${manager.email})`,
        newValue: 'MANAGER · Active',
      });

      return { user: sessionUser, token };
    });
  }

  async loginUser(
    emailRaw: string,
    password: string
  ): Promise<{ user: SessionUser; token: string } | { error: string; status: number }> {
    const email = emailRaw.trim().toLowerCase();

    return prisma.$transaction(async (tx) => {
      const org = (await tx.organization.findFirst()) ?? DEFAULT_ORG;
      const existing = await tx.user.findUnique({
        where: { email },
        include: { storeAssignments: true, organization: true },
      });

      if (verifyEnvManagerPasscode(password)) {
        let manager = existing;
        const now = new Date();
        if (!manager) {
          manager = await tx.user.create({
            data: {
              id: `usr-mgr-${Date.now()}`,
              organizationId: org.id,
              name: email.split('@')[0] || 'Organisation Manager',
              email,
              role: 'MANAGER',
              status: 'Active',
              jobTitle: 'Organisation Manager',
              lastLoginAt: now,
              isSyntheticDemo: false,
            },
            include: { storeAssignments: true, organization: true },
          });
        } else if (manager.status !== 'Active') {
          return { error: 'This account has been deactivated.', status: 403 };
        } else {
          manager = await tx.user.update({
            where: { id: manager.id },
            data: { lastLoginAt: now },
            include: { storeAssignments: true, organization: true },
          });
        }

        const sessionUser = toSessionUser(manager);
        const token = await createPersistedSession(tx, sessionUser);
        await writeAudit(tx, org.id, {
          userId: manager.id,
          userName: manager.name,
          userRole: manager.role as UserRole,
          action: 'Signed in via Manager passcode',
          category: 'Authentication',
          affectedRecordId: manager.id,
          affectedRecordLabel: manager.email,
        });
        return { user: sessionUser, token };
      }

      if (!existing || !existing.passwordHash) {
        return { error: 'Invalid email or password.', status: 401 };
      }

      if (existing.status !== 'Active') {
        await writeAudit(tx, org.id, {
          userId: existing.id,
          userName: existing.name,
          userRole: existing.role as UserRole,
          action: 'Blocked sign-in attempt on deactivated account',
          category: 'Authentication',
          affectedRecordId: existing.id,
          affectedRecordLabel: existing.email,
        });
        return {
          error: 'This account is deactivated. Contact your Organisation Manager.',
          status: 403,
        };
      }

      if (!verifyPassword(password, existing.passwordHash)) {
        return { error: 'Invalid email or password.', status: 401 };
      }

      const updated = await tx.user.update({
        where: { id: existing.id },
        data: { lastLoginAt: new Date() },
        include: { storeAssignments: true, organization: true },
      });

      const sessionUser = toSessionUser(updated);
      const token = await createPersistedSession(tx, sessionUser);
      await writeAudit(tx, org.id, {
        userId: updated.id,
        userName: updated.name,
        userRole: updated.role as UserRole,
        action: `Signed in (${updated.role})`,
        category: 'Authentication',
        affectedRecordId: updated.id,
        affectedRecordLabel: `${updated.name} (${updated.email})`,
      });

      return { user: sessionUser, token };
    });
  }

  async acceptInvite(input: {
    email: string;
    inviteCode: string;
    password: string;
  }): Promise<{ user: SessionUser; token: string } | { error: string; status: number }> {
    const email = input.email.trim().toLowerCase();

    return prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { email },
        include: { storeAssignments: true, organization: true },
      });
      if (!user || !user.inviteTokenHash) {
        return { error: 'Invite code or email is invalid or already activated.', status: 400 };
      }
      if (user.status !== 'Active') {
        return { error: 'This invited account is deactivated.', status: 403 };
      }
      if (user.inviteExpiresAt && Date.now() > user.inviteExpiresAt.getTime()) {
        return { error: 'Invite code has expired. Ask your Manager for a new code.', status: 400 };
      }

      const providedHash = hashInviteToken(input.inviteCode.trim());
      const a = Buffer.from(providedHash, 'utf8');
      const b = Buffer.from(user.inviteTokenHash, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return { error: 'Invite code does not match.', status: 401 };
      }

      const updated = await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash: hashPassword(input.password),
          inviteTokenHash: null,
          inviteExpiresAt: null,
          lastLoginAt: new Date(),
        },
        include: { storeAssignments: true, organization: true },
      });

      const sessionUser = toSessionUser(updated);
      const token = await createPersistedSession(tx, sessionUser);
      await writeAudit(tx, updated.organizationId, {
        userId: updated.id,
        userName: updated.name,
        userRole: updated.role as UserRole,
        action: 'Activated employee invite & set password',
        category: 'Authentication',
        affectedRecordId: updated.id,
        affectedRecordLabel: `${updated.name} (${updated.email})`,
      });

      return { user: sessionUser, token };
    });
  }

  async verifySessionTokenFromDb(rawToken: string): Promise<SessionUser | null> {
    if (!rawToken || typeof rawToken !== 'string') return null;
    const tokenHash = hashSessionToken(rawToken);
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            storeAssignments: true,
            organization: true,
          },
        },
      },
    });
    if (!session) return null;
    if (session.revokedAt !== null) return null;
    if (session.expiresAt.getTime() <= Date.now()) return null;
    if (session.user.status !== 'Active') return null;
    if (session.user.organizationId !== session.organizationId) return null;
    return toSessionUser(session.user);
  }

  async revokeSessionToken(rawToken: string): Promise<void> {
    if (!rawToken) return;
    const tokenHash = hashSessionToken(rawToken);
    await prisma.session.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  // ==================== EMPLOYEES ====================

  async getEmployees(): Promise<UserAccount[]> {
    const users = await prisma.user.findMany({
      include: { storeAssignments: true },
      orderBy: { createdAt: 'asc' },
    });
    return users.map(toPublicUser);
  }

  async createEmployee(
    actor: SessionUser,
    input: {
      name: string;
      email: string;
      role: UserRole;
      assignedStoreIds: string[];
      password?: string;
      phone?: string;
      jobTitle?: string;
    }
  ): Promise<{ employee: UserAccount; inviteCode?: string } | { error: string }> {
    const email = input.email.trim().toLowerCase();

    return prisma.$transaction(async (tx) => {
      const exists = await tx.user.findUnique({ where: { email } });
      if (exists) {
        return { error: `An account with email ${email} already exists.` };
      }

      const validStoreRows = await tx.store.findMany({
        where: { id: { in: input.assignedStoreIds } },
        select: { id: true },
      });
      const validStoreIds = validStoreRows.map((s) => s.id);

      const rawInvite = !input.password ? generateInviteCode() : undefined;
      const storeAssignments = input.role === 'MANAGER' ? [] : validStoreIds;

      const created = await tx.user.create({
        data: {
          id: `usr-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          organizationId: actor.organizationId,
          name: input.name,
          email,
          role: input.role,
          status: 'Active',
          phone: input.phone ?? null,
          jobTitle:
            input.jobTitle ||
            (input.role === 'MANAGER' ? 'Store Manager' : 'Lot Specialist'),
          passwordHash: input.password ? hashPassword(input.password) : null,
          inviteTokenHash: rawInvite ? hashInviteToken(rawInvite) : null,
          inviteExpiresAt: rawInvite
            ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
            : null,
          isSyntheticDemo: false,
          storeAssignments: {
            create: storeAssignments.map((storeId) => ({ storeId })),
          },
        },
        include: { storeAssignments: true },
      });

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Created ${created.role.toLowerCase()} account for ${created.name}`,
        category: 'Employee',
        affectedRecordId: created.id,
        affectedRecordLabel: `${created.name} (${created.email})`,
        newValue: `Role: ${created.role} · Stores: ${
          storeAssignments.length ? storeAssignments.join(', ') : 'All Stores'
        }`,
      });

      return { employee: toPublicUser(created), inviteCode: rawInvite };
    });
  }

  async updateEmployee(
    actor: SessionUser,
    employeeId: string,
    updates: {
      name?: string;
      role?: UserRole;
      assignedStoreIds?: string[];
      phone?: string;
      jobTitle?: string;
      newPassword?: string;
    }
  ): Promise<UserAccount | { error: string }> {
    return prisma.$transaction(async (tx) => {
      const cur = await tx.user.findUnique({
        where: { id: employeeId },
        include: { storeAssignments: true },
      });
      if (!cur) return { error: 'Employee record not found.' };

      const prevStores = cur.storeAssignments.map((s) => s.storeId);
      const prevSummary = `Role: ${cur.role} · Stores: ${prevStores.join(', ') || 'All'}`;
      const nextRole = updates.role ?? (cur.role as UserRole);

      let nextStores = prevStores;
      if (nextRole === 'MANAGER') {
        nextStores = [];
      } else if (updates.assignedStoreIds) {
        const valid = await tx.store.findMany({
          where: { id: { in: updates.assignedStoreIds } },
          select: { id: true },
        });
        nextStores = valid.map((s) => s.id);
      }

      if (nextRole === 'MANAGER' || updates.assignedStoreIds !== undefined) {
        await tx.userStoreAssignment.deleteMany({ where: { userId: cur.id } });
        if (nextStores.length > 0) {
          await tx.userStoreAssignment.createMany({
            data: nextStores.map((storeId) => ({ userId: cur.id, storeId })),
            skipDuplicates: true,
          });
        }
      }

      const updated = await tx.user.update({
        where: { id: cur.id },
        data: {
          name: updates.name ?? cur.name,
          role: nextRole,
          phone: updates.phone !== undefined ? updates.phone || null : cur.phone,
          jobTitle: updates.jobTitle !== undefined ? updates.jobTitle || null : cur.jobTitle,
          passwordHash: updates.newPassword
            ? hashPassword(updates.newPassword)
            : cur.passwordHash,
        },
        include: { storeAssignments: true },
      });

      const nextSummary = `Role: ${updated.role} · Stores: ${
        nextStores.join(', ') || 'All'
      }`;
      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Updated account & store assignments for ${updated.name}`,
        category: 'Employee',
        affectedRecordId: updated.id,
        affectedRecordLabel: `${updated.name} (${updated.email})`,
        previousValue: prevSummary,
        newValue: nextSummary,
      });

      return toPublicUser(updated);
    });
  }

  async setEmployeeStatus(
    actor: SessionUser,
    employeeId: string,
    status: 'Active' | 'Deactivated'
  ): Promise<UserAccount | { error: string }> {
    return prisma.$transaction(async (tx) => {
      const cur = await tx.user.findUnique({
        where: { id: employeeId },
        include: { storeAssignments: true },
      });
      if (!cur) return { error: 'Employee record not found.' };
      if (cur.id === actor.id && status === 'Deactivated') {
        return { error: 'You cannot deactivate your own currently signed-in account.' };
      }

      const prevStatus = cur.status;
      const updated = await tx.user.update({
        where: { id: cur.id },
        data: { status },
        include: { storeAssignments: true },
      });

      if (status === 'Deactivated') {
        await tx.session.updateMany({
          where: { userId: cur.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `${status === 'Deactivated' ? 'Deactivated' : 'Reactivated'} account for ${cur.name}`,
        category: 'Employee',
        affectedRecordId: cur.id,
        affectedRecordLabel: `${cur.name} (${cur.email})`,
        previousValue: prevStatus,
        newValue: status,
        details: 'Historical actions and audit records remain preserved.',
      });

      return toPublicUser(updated);
    });
  }

  async regenerateInvite(
    actor: SessionUser,
    employeeId: string
  ): Promise<{ employee: UserAccount; inviteCode: string } | { error: string }> {
    return prisma.$transaction(async (tx) => {
      const cur = await tx.user.findUnique({ where: { id: employeeId } });
      if (!cur) return { error: 'Employee record not found.' };

      const rawCode = generateInviteCode();
      const updated = await tx.user.update({
        where: { id: cur.id },
        data: {
          inviteTokenHash: hashInviteToken(rawCode),
          inviteExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
        include: { storeAssignments: true },
      });

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Generated new onboarding invite for ${cur.name}`,
        category: 'Employee',
        affectedRecordId: cur.id,
        affectedRecordLabel: `${cur.name} (${cur.email})`,
      });

      return { employee: toPublicUser(updated), inviteCode: rawCode };
    });
  }

  // ==================== STORES ====================

  async getBranches(filterStoreIds?: string[]): Promise<StoreBranch[]> {
    const [stores, agedCounts] = await Promise.all([
      prisma.store.findMany({
        where: filterStoreIds ? { id: { in: filterStoreIds } } : undefined,
        orderBy: { id: 'asc' },
      }),
      prisma.vehicle.groupBy({
        by: ['storeId'],
        where: { riskTier: { not: 'Nominal' } },
        _count: { _all: true },
      }),
    ]);

    const agedMap = new Map<string, number>(
      agedCounts.map((g) => [g.storeId, g._count._all])
    );
    return stores.map((s) => toStoreBranch(s, agedMap.get(s.id) ?? 0));
  }

  async getStoreById(storeId: string): Promise<StoreBranch | undefined> {
    const store = await prisma.store.findUnique({ where: { id: storeId } });
    if (!store) return undefined;
    const aged = await prisma.vehicle.count({
      where: { storeId, riskTier: { not: 'Nominal' } },
    });
    return toStoreBranch(store, aged);
  }

  async getStoreInventoryCounts(storeId: string): Promise<{
    total: number;
    available: number;
    reserved: number;
    underRepair: number;
    inTransit: number;
    sold: number;
  }> {
    const sv = await prisma.vehicle.findMany({
      where: { storeId },
      include: { diagnosis: true },
    });
    const statusOf = (v: typeof sv[number]): VehicleOperationalStatus =>
      (v.operationalStatus as VehicleOperationalStatus) ||
      (v.diagnosis?.anomalyFlag || v.riskTier === 'Critical' ? 'Under Repair' : 'Available');

    return {
      total: sv.length,
      available: sv.filter((v) => statusOf(v) === 'Available').length,
      reserved: sv.filter((v) => statusOf(v) === 'Reserved').length,
      underRepair: sv.filter((v) => statusOf(v) === 'Under Repair').length,
      inTransit: sv.filter((v) => statusOf(v) === 'In Transit').length,
      sold: sv.filter((v) => statusOf(v) === 'Sold').length,
    };
  }

  async getStoreInventoryCountsMap(): Promise<
    Map<
      string,
      {
        total: number;
        available: number;
        reserved: number;
        underRepair: number;
        inTransit: number;
        sold: number;
      }
    >
  > {
    const vehicles = await prisma.vehicle.findMany({
      include: { diagnosis: true },
    });
    const map = new Map<
      string,
      {
        total: number;
        available: number;
        reserved: number;
        underRepair: number;
        inTransit: number;
        sold: number;
      }
    >();

    for (const v of vehicles) {
      const counts = map.get(v.storeId) ?? {
        total: 0,
        available: 0,
        reserved: 0,
        underRepair: 0,
        inTransit: 0,
        sold: 0,
      };
      counts.total += 1;
      const status =
        (v.operationalStatus as VehicleOperationalStatus) ||
        (v.diagnosis?.anomalyFlag || v.riskTier === 'Critical' ? 'Under Repair' : 'Available');
      if (status === 'Available') counts.available += 1;
      else if (status === 'Reserved') counts.reserved += 1;
      else if (status === 'Under Repair') counts.underRepair += 1;
      else if (status === 'In Transit') counts.inTransit += 1;
      else if (status === 'Sold') counts.sold += 1;
      map.set(v.storeId, counts);
    }
    return map;
  }

  async createStore(
    actor: SessionUser,
    input: {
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
      evDemandIndex?: number;
      suvDemandIndex?: number;
      sedanDemandIndex?: number;
      serviceBayUtilization?: number;
      partsInStock?: string[];
    }
  ): Promise<StoreBranch | { error: string }> {
    return prisma.$transaction(async (tx) => {
      const storeCount = await tx.store.count();
      const cleanId =
        input.id?.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') ||
        `STORE-${String.fromCharCode(65 + storeCount)}`;

      const existing = await tx.store.findUnique({ where: { id: cleanId } });
      if (existing) {
        return { error: `Store ID ${cleanId} already exists.` };
      }

      const partsList = input.partsInStock?.length
        ? input.partsInStock
        : ['12V Auxiliary Battery', 'Cabin Air Assembly'];

      const store = await tx.store.create({
        data: {
          id: cleanId,
          organizationId: actor.organizationId,
          name: input.name,
          city: input.city,
          address: input.address,
          phone: input.phone,
          email: input.email,
          managerName: input.managerName,
          status: 'Active',
          lat: input.coordinates?.lat ?? null,
          lng: input.coordinates?.lng ?? null,
          timezone: input.timezone ?? null,
          openingHours: input.openingHours
            ? (input.openingHours as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          evDemandIndex: input.evDemandIndex ?? 75,
          suvDemandIndex: input.suvDemandIndex ?? 75,
          sedanDemandIndex: input.sedanDemandIndex ?? 72,
          serviceBayUtilization: input.serviceBayUtilization ?? 60,
          partsInStock: partsList,
          avgTurnDays: 45,
          activeAgedUnits: 0,
          isSyntheticDemo: false,
        },
      });

      if (partsList.length > 0) {
        await tx.partInventory.createMany({
          data: partsList.map((partName, idx) => ({
            id: `part-${store.id.toLowerCase()}-${Date.now()}-${idx}`,
            organizationId: actor.organizationId,
            storeId: store.id,
            storeRefId: store.id,
            storeName: store.name,
            partCode: `PRT-${store.id.replace('STORE-', '')}-${100 + idx}`,
            partName,
            category: 'General Service',
            compatibleCategories: ['SUV', 'Sedan', 'Hatchback', 'EV Crossover', 'MPV'],
            quantity: 2,
            unitPrice: 5500,
            leadTimeDays: 0,
            availability: 'In Stock',
            sourceType: 'Store Stock',
            isSyntheticDemo: false,
          })),
        });
      }

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Created dealership branch ${store.name}`,
        category: 'Store',
        affectedRecordId: store.id,
        affectedRecordLabel: store.name,
        storeId: store.id,
        storeName: store.name,
        newValue: `${store.city} · Manager: ${store.managerName ?? ''}`,
      });

      return toStoreBranch(store, 0);
    });
  }

  async updateStore(
    actor: SessionUser,
    storeId: string,
    updates: Partial<
      Pick<
        StoreBranch,
        | 'name'
        | 'city'
        | 'address'
        | 'phone'
        | 'email'
        | 'managerName'
        | 'coordinates'
        | 'timezone'
        | 'openingHours'
        | 'evDemandIndex'
        | 'suvDemandIndex'
        | 'sedanDemandIndex'
        | 'serviceBayUtilization'
        | 'partsInStock'
      >
    >
  ): Promise<StoreBranch | { error: string }> {
    return prisma.$transaction(async (tx) => {
      const prev = await tx.store.findUnique({ where: { id: storeId } });
      if (!prev) return { error: 'Store not found.' };

      const updated = await tx.store.update({
        where: { id: storeId },
        data: {
          name: updates.name ?? prev.name,
          city: updates.city ?? prev.city,
          address: updates.address !== undefined ? updates.address : prev.address,
          phone: updates.phone !== undefined ? updates.phone : prev.phone,
          email: updates.email !== undefined ? updates.email : prev.email,
          managerName:
            updates.managerName !== undefined ? updates.managerName : prev.managerName,
          lat: updates.coordinates ? updates.coordinates.lat : prev.lat,
          lng: updates.coordinates ? updates.coordinates.lng : prev.lng,
          timezone: updates.timezone !== undefined ? updates.timezone : prev.timezone,
          openingHours: updates.openingHours
            ? (updates.openingHours as unknown as Prisma.InputJsonValue)
            : (prev.openingHours ?? Prisma.JsonNull),
          evDemandIndex: updates.evDemandIndex ?? prev.evDemandIndex,
          suvDemandIndex: updates.suvDemandIndex ?? prev.suvDemandIndex,
          sedanDemandIndex: updates.sedanDemandIndex ?? prev.sedanDemandIndex,
          serviceBayUtilization:
            updates.serviceBayUtilization ?? prev.serviceBayUtilization,
          partsInStock: updates.partsInStock ?? prev.partsInStock,
        },
      });

      if (updates.name) {
        await tx.recoveryCase.updateMany({
          where: { originatingStoreId: storeId },
          data: { originatingStoreName: updated.name },
        });
      }

      const aged = await tx.vehicle.count({
        where: { storeId, riskTier: { not: 'Nominal' } },
      });

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Updated store profile for ${updated.name}`,
        category: 'Store',
        affectedRecordId: updated.id,
        affectedRecordLabel: updated.name,
        storeId: updated.id,
        storeName: updated.name,
        previousValue: `${prev.name} (${prev.managerName ?? ''})`,
        newValue: `${updated.name} (${updated.managerName ?? ''})`,
      });

      return toStoreBranch(updated, aged);
    });
  }

  async setStoreStatus(
    actor: SessionUser,
    storeId: string,
    status: 'Active' | 'Inactive'
  ): Promise<StoreBranch | { error: string }> {
    return prisma.$transaction(async (tx) => {
      const cur = await tx.store.findUnique({ where: { id: storeId } });
      if (!cur) return { error: 'Store not found.' };
      const prevStatus = cur.status;
      const updated = await tx.store.update({
        where: { id: storeId },
        data: { status },
      });
      const aged = await tx.vehicle.count({
        where: { storeId, riskTier: { not: 'Nominal' } },
      });

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `${status === 'Inactive' ? 'Deactivated' : 'Reactivated'} branch ${cur.name}`,
        category: 'Store',
        affectedRecordId: cur.id,
        affectedRecordLabel: cur.name,
        storeId: cur.id,
        storeName: cur.name,
        previousValue: prevStatus,
        newValue: status,
        details: 'All historical vehicles and recovery cases remain preserved.',
      });

      return toStoreBranch(updated, aged);
    });
  }

  // ==================== FLEET & VEHICLES ====================

  async getFleet(filterStoreIds?: string[]): Promise<VehicleRecord[]> {
    const rows = await prisma.vehicle.findMany({
      where: filterStoreIds ? { storeId: { in: filterStoreIds } } : undefined,
      include: VEHICLE_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toVehicleRecord);
  }

  async getVehicle(vehicleId: string): Promise<VehicleRecord | undefined> {
    const row = await prisma.vehicle.findUnique({
      where: { id: vehicleId },
      include: VEHICLE_INCLUDE,
    });
    return row ? toVehicleRecord(row) : undefined;
  }

  async searchVehicles(query: string, filterStoreIds?: string[]): Promise<VehicleRecord[]> {
    const q = query.trim();
    const rows = await prisma.vehicle.findMany({
      where: {
        ...(filterStoreIds ? { storeId: { in: filterStoreIds } } : {}),
        ...(q
          ? {
              OR: [
                { id: { contains: q, mode: 'insensitive' } },
                { vin: { contains: q, mode: 'insensitive' } },
                { registrationNumber: { contains: q, mode: 'insensitive' } },
                { make: { contains: q, mode: 'insensitive' } },
                { modelName: { contains: q, mode: 'insensitive' } },
                { variant: { contains: q, mode: 'insensitive' } },
                { trim: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: VEHICLE_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toVehicleRecord);
  }

  private buildNewVehicleRecord(
    organizationId: string,
    allStores: Prisma.StoreGetPayload<object>[],
    input: {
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
      store: Prisma.StoreGetPayload<object>;
      acquisitionDate?: string;
      inventoryDate?: string;
      acquisitionCost?: number;
      vehicleCondition?: string;
      operationalStatus?: VehicleOperationalStatus;
      daysInInventory: number;
      listPrice: number;
      marketBenchmarkPrice: number;
      dailyHoldingCost: number;
      odometerKm?: number;
      assignedEmployeeId?: string;
      actorName: string;
    }
  ): VehicleRecord {
    const storeShort = input.store.name.split(' — ')[0];
    const predDays = Math.max(14, Math.round(18 + input.daysInInventory * 0.28));
    const priceGap = input.listPrice - input.marketBenchmarkPrice;
    const isOverpriced = priceGap > input.marketBenchmarkPrice * 0.03;
    const isAged = input.daysInInventory >= 60;
    const riskTier = computeRiskTier(input.daysInInventory, predDays, isAged && isOverpriced);

    const blockers: ShapBlocker[] = [];
    if (isOverpriced) {
      blockers.push({
        id: `blk-${input.id}-price`,
        factor: `Listed Above Market Median (+${formatINR(priceGap)})`,
        category: 'Pricing',
        impactDays: Math.min(18, Math.max(5, Math.round(priceGap / 120))),
        ruleCode: 'PRICE_SPREAD_GT_3PCT',
        evidence: `Asking ${formatINR(input.listPrice)} vs ${formatINR(input.marketBenchmarkPrice)} market median.`,
        severity: 'High',
      });
    }
    if (isAged) {
      blockers.push({
        id: `blk-${input.id}-age`,
        factor: `Extended Lot Exposure (${input.daysInInventory} Days)`,
        category: 'Demand',
        impactDays: Math.min(16, Math.round(input.daysInInventory / 9)),
        ruleCode: 'AGE_VELOCITY_DECAY',
        evidence: `Stock age exceeds 45-day retail turn benchmark at ${storeShort}.`,
        severity: riskTier === 'Critical' ? 'High' : 'Medium',
      });
    }

    const otherStores = allStores.filter(
      (s) => s.id !== input.store.id && s.status === 'Active'
    );
    const crossStoreOptions: CrossStoreOption[] = otherStores.slice(0, 2).map((s, idx) => {
      const demand =
        input.powertrain === 'EV' || input.powertrain === 'Hybrid'
          ? s.evDemandIndex
          : input.vehicleCategory === 'Sedan'
            ? s.sedanDemandIndex
            : s.suvDemandIndex;
      const expectedDaysAtStore = Math.max(
        16,
        Math.round(predDays * (idx === 0 ? 0.68 : 0.8))
      );
      const transferCost = 520 + idx * 90;
      return {
        storeId: s.id,
        storeName: s.name,
        city: s.city,
        segmentDemandIndex: demand,
        expectedDaysAtStore,
        transferCost,
        transitDays: idx === 0 ? 1 : 2,
        hasRequiredPart: true,
        compositeScore: Math.min(96, Math.max(55, demand + 4)),
        feasible: true,
        rationale: `${s.name} records ${demand}/100 segment demand and ~${expectedDaysAtStore}d retail turn.`,
      };
    });

    const primaryDest = crossStoreOptions[0];
    const holdProceeds = Math.round(input.marketBenchmarkPrice * 0.98);
    const repriceDays = Math.max(12, Math.round(predDays * 0.58));
    const repriceProceeds = Math.round(input.marketBenchmarkPrice * 0.975);
    const transferDays = primaryDest
      ? primaryDest.expectedDaysAtStore
      : Math.max(14, predDays - 10);
    const transferCost = primaryDest ? primaryDest.transferCost : 600;
    const transferProceeds = Math.round(input.marketBenchmarkPrice * 1.015);
    const repairCost = riskTier === 'Critical' ? 1100 : 550;
    const inferredCategory: VehicleCategory =
      input.vehicleCategory ?? (input.powertrain === 'EV' ? 'EV Crossover' : 'SUV');

    const record: VehicleRecord = {
      id: input.id,
      organizationId,
      vin: input.vin,
      registrationNumber: input.registrationNumber,
      make: input.make,
      modelName: input.modelName,
      variant: input.variant,
      trim: input.trim || 'Standard Trim',
      year: input.year,
      powertrain: input.powertrain,
      vehicleCategory: inferredCategory,
      storeId: input.store.id,
      storeName: storeShort,
      selectedDestinationId: primaryDest?.storeId,
      acquisitionDate: input.acquisitionDate,
      inventoryDate: input.inventoryDate ?? currentTimestamp().slice(0, 10),
      acquisitionCost: input.acquisitionCost,
      vehicleCondition: input.vehicleCondition,
      operationalStatus: input.operationalStatus ?? 'Available',
      daysInInventory: input.daysInInventory,
      riskTier,
      predictedMedianDays: predDays,
      confidenceInterval: [Math.max(8, predDays - 9), predDays + 13],
      dailyHoldingCost: input.dailyHoldingCost,
      listPrice: input.listPrice,
      marketBenchmarkPrice: input.marketBenchmarkPrice,
      anomalyScore: Number(Math.min(0.95, 0.25 + input.daysInInventory / 180).toFixed(2)),
      documents: [],
      assignedEmployeeId: input.assignedEmployeeId,
      updatedAt: currentTimestamp(),
      blockers,
      diagnostic: {
        reportId: `DIAG-${input.id}-001`,
        extractedAt: currentTimestamp().slice(0, 10),
        reportAgeDays: input.daysInInventory >= 90 ? 45 : 8,
        freshness: input.daysInInventory >= 90 ? 'Stale' : 'Fresh',
        completenessScore: 94,
        consistencyCheck: 'Passed',
        ...(input.powertrain !== 'ICE'
          ? {
              batterySoH: 95.4,
              batteryChemistry: input.powertrain === 'EV' ? 'LFP Pack' : 'Hybrid Li-Ion',
              thermalHealth: 'Nominal',
            }
          : {}),
        odometerAtReport: input.odometerKm ?? 12000,
        currentOdometer: (input.odometerKm ?? 12000) + 15,
        anomalyFlag: riskTier !== 'Nominal',
        anomalyReason:
          riskTier !== 'Nominal'
            ? `Vehicle held ${input.daysInInventory} days at ${storeShort}; review pricing and branch demand.`
            : undefined,
        ocrConfidence: 98.0,
      },
      crossStoreOptions,
      strategies: [
        {
          key: 'hold',
          label: 'Do-Nothing (HOLD)',
          expectedProceeds: holdProceeds,
          estimatedDays: predDays,
          repairCost: 0,
          transferCost: 0,
          actionCost: 0,
          usesRepair: false,
          usesTransfer: false,
          feasible: true,
          notes: `Retain at ${storeShort} with current pricing and location.`,
        },
        {
          key: 'reprice',
          label: 'Reprice',
          expectedProceeds: repriceProceeds,
          estimatedDays: repriceDays,
          repairCost: 0,
          transferCost: 0,
          actionCost: 0,
          usesRepair: false,
          usesTransfer: false,
          feasible: true,
          notes: `Align price with ${formatINR(input.marketBenchmarkPrice)} market median to cut carrying burn.`,
        },
        {
          key: 'repair',
          label: 'Inspect and Repair',
          expectedProceeds: Math.round(input.marketBenchmarkPrice * 1.01),
          estimatedDays: Math.max(14, predDays - 5),
          repairCost,
          transferCost: 0,
          actionCost: repairCost,
          usesRepair: true,
          usesTransfer: false,
          feasible: true,
          notes: `Complete inspection & cosmetic/mechanical refresh at ${storeShort}.`,
        },
        {
          key: 'transfer',
          label: 'Transfer',
          expectedProceeds: transferProceeds,
          estimatedDays: transferDays,
          repairCost: 0,
          transferCost,
          actionCost: transferCost,
          usesRepair: false,
          usesTransfer: true,
          feasible: Boolean(primaryDest),
          infeasibilityReason: primaryDest
            ? undefined
            : 'No candidate destination branch active.',
          notes: primaryDest
            ? `Relocate to ${primaryDest.storeName} (${primaryDest.segmentDemandIndex}/100 demand).`
            : 'No relocation needed.',
        },
        {
          key: 'repair_transfer',
          label: 'Repair + Transfer',
          expectedProceeds: Math.round(input.marketBenchmarkPrice * 1.035),
          estimatedDays: Math.max(14, transferDays + 2),
          repairCost,
          transferCost,
          actionCost: repairCost + transferCost,
          usesRepair: true,
          usesTransfer: true,
          feasible: Boolean(primaryDest),
          infeasibilityReason: primaryDest
            ? undefined
            : 'No candidate destination branch active.',
          notes: primaryDest
            ? `Recondition and relocate to ${primaryDest.storeName}.`
            : 'Requires candidate store.',
        },
        {
          key: 'wholesale',
          label: 'Wholesale',
          expectedProceeds: Math.round(input.marketBenchmarkPrice * 0.86),
          estimatedDays: 5,
          repairCost: 0,
          transferCost: 400,
          actionCost: 400,
          usesRepair: false,
          usesTransfer: false,
          feasible: true,
          notes: 'Immediate B2B auction liquidation to stop daily carrying losses.',
        },
      ],
      approvalStatus: riskTier === 'Nominal' ? 'Approved' : 'Pending Approval',
      tasks: [],
      events: [
        {
          id: `evt-new-${Date.now()}`,
          timestamp: currentTimestamp(),
          actor: input.actorName,
          eventType: 'Detection',
          summary: `Added ${input.id} (${input.year} ${input.modelName}) at ${storeShort}; VECTRA evaluated recovery options.`,
        },
      ],
    };

    const rec = getRecommendedStrategy(record);
    record.tasks = buildTasksForStrategy(record, rec.key);
    return record;
  }

  private async insertBuiltVehicle(
    tx: Prisma.TransactionClient,
    record: VehicleRecord
  ): Promise<VehicleRecord> {
    const rec = getRecommendedStrategy(record);
    await tx.vehicle.create({
      data: {
        id: record.id,
        organizationId: record.organizationId ?? DEFAULT_ORG.id,
        vin: record.vin,
        registrationNumber: record.registrationNumber ?? null,
        make: record.make ?? null,
        modelName: record.modelName,
        variant: record.variant ?? null,
        trim: record.trim,
        year: record.year,
        powertrain: record.powertrain,
        vehicleCategory: record.vehicleCategory ?? null,
        storeId: record.storeId,
        selectedDestinationId: record.selectedDestinationId ?? null,
        assignedEmployeeId: record.assignedEmployeeId ?? null,
        acquisitionDate: record.acquisitionDate ?? null,
        inventoryDate: record.inventoryDate ?? null,
        acquisitionCost: record.acquisitionCost ?? null,
        vehicleCondition: record.vehicleCondition ?? null,
        operationalStatus: record.operationalStatus ?? 'Available',
        daysInInventory: record.daysInInventory,
        riskTier: record.riskTier,
        predictedMedianDays: record.predictedMedianDays,
        confidenceLow: record.confidenceInterval[0],
        confidenceHigh: record.confidenceInterval[1],
        dailyHoldingCost: record.dailyHoldingCost,
        listPrice: record.listPrice,
        marketBenchmarkPrice: record.marketBenchmarkPrice,
        anomalyScore: record.anomalyScore,
        approvalStatus: record.approvalStatus,
        eventsJson: record.events as unknown as Prisma.InputJsonValue,
        isSyntheticDemo: false,
      },
    });

    await tx.vehicleDiagnosis.create({
      data: {
        vehicleId: record.id,
        reportId: record.diagnostic.reportId,
        extractedAt: record.diagnostic.extractedAt,
        reportAgeDays: record.diagnostic.reportAgeDays,
        freshness: record.diagnostic.freshness,
        completenessScore: record.diagnostic.completenessScore,
        consistencyCheck: record.diagnostic.consistencyCheck,
        batterySoH: record.diagnostic.batterySoH ?? null,
        batteryChemistry: record.diagnostic.batteryChemistry ?? null,
        thermalHealth: record.diagnostic.thermalHealth ?? null,
        odometerAtReport: record.diagnostic.odometerAtReport,
        currentOdometer: record.diagnostic.currentOdometer,
        anomalyFlag: record.diagnostic.anomalyFlag,
        anomalyReason: record.diagnostic.anomalyReason ?? null,
        ocrConfidence: record.diagnostic.ocrConfidence,
      },
    });

    if (record.blockers.length > 0) {
      await tx.shapBlocker.createMany({
        data: record.blockers.map((b) => ({
          id: b.id,
          vehicleId: record.id,
          factor: b.factor,
          category: b.category,
          impactDays: b.impactDays,
          ruleCode: b.ruleCode,
          evidence: b.evidence,
          severity: b.severity,
        })),
      });
    }

    await tx.recoveryStrategy.createMany({
      data: record.strategies.map((s) => ({
        vehicleId: record.id,
        key: s.key,
        label: s.label,
        expectedProceeds: s.expectedProceeds,
        estimatedDays: s.estimatedDays,
        repairCost: s.repairCost,
        transferCost: s.transferCost,
        actionCost: s.actionCost,
        usesRepair: s.usesRepair,
        usesTransfer: s.usesTransfer,
        feasible: s.feasible,
        infeasibilityReason: s.infeasibilityReason ?? null,
        notes: s.notes,
      })),
    });

    if (record.crossStoreOptions.length > 0) {
      await tx.dealershipTransfer.createMany({
        data: record.crossStoreOptions.map((o) => ({
          vehicleId: record.id,
          fromStoreId: record.storeId,
          toStoreId: o.storeId,
          segmentDemandIndex: o.segmentDemandIndex,
          expectedDaysAtStore: o.expectedDaysAtStore,
          transferCost: o.transferCost,
          transitDays: o.transitDays,
          hasRequiredPart: o.hasRequiredPart,
          partName: o.partName ?? null,
          partEtaDays: o.partEtaDays ?? null,
          compositeScore: o.compositeScore,
          feasible: o.feasible,
          rationale: o.rationale,
          status: record.selectedDestinationId === o.storeId ? 'Selected' : 'Candidate',
        })),
      });
    }

    await tx.financialCalculation.create({
      data: {
        vehicleId: record.id,
        recommendedKey: rec.key,
        recommendedLabel: rec.label,
        selectedKey: rec.key,
        selectedLabel: rec.label,
        expectedProceeds: rec.expectedProceeds,
        holdingCost: rec.holdingCost,
        actionCost: rec.actionCost,
        netRecovery: rec.netRecovery,
        benefitVsDoNothing: rec.benefitVsDoNothing,
        estimatedDays: rec.estimatedDays,
      },
    });

    if (record.tasks.length > 0) {
      await tx.recoveryTask.createMany({
        data: record.tasks.map((t) => ({
          id: t.id,
          vehicleId: record.id,
          title: t.title,
          owner: t.owner,
          assignedEmployeeId: t.assignedEmployeeId ?? null,
          store: t.store,
          status: t.status,
          dueDay: t.dueDay,
        })),
      });
    }

    const hydrated = await tx.vehicle.findUniqueOrThrow({
      where: { id: record.id },
      include: VEHICLE_INCLUDE,
    });
    return toVehicleRecord(hydrated);
  }

  async createVehicle(
    actor: SessionUser,
    input: {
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
      odometerKm?: number;
      assignedEmployeeId?: string;
    }
  ): Promise<VehicleRecord | { error: string }> {
    const cleanId = input.id.trim().toUpperCase();
    const cleanVin = input.vin.trim().toUpperCase();
    const cleanReg = input.registrationNumber?.trim().toUpperCase() || undefined;

    return prisma.$transaction(async (tx) => {
      const [idMatch, vinMatch, regMatch, store, allStores] = await Promise.all([
        tx.vehicle.findUnique({ where: { id: cleanId } }),
        tx.vehicle.findFirst({ where: { vin: { equals: cleanVin, mode: 'insensitive' } } }),
        cleanReg
          ? tx.vehicle.findFirst({
              where: { registrationNumber: { equals: cleanReg, mode: 'insensitive' } },
            })
          : Promise.resolve(null),
        tx.store.findUnique({ where: { id: input.storeId } }),
        tx.store.findMany({ orderBy: { id: 'asc' } }),
      ]);

      if (idMatch) return { error: `Vehicle ID ${cleanId} already exists.` };
      if (vinMatch) return { error: `VIN ${cleanVin} is already registered.` };
      if (regMatch) {
        return { error: `Registration number ${cleanReg} is already registered.` };
      }
      if (!store) return { error: `Store ${input.storeId} not found.` };

      const built = this.buildNewVehicleRecord(actor.organizationId, allStores, {
        ...input,
        id: cleanId,
        vin: cleanVin,
        registrationNumber: cleanReg,
        store,
        actorName: actor.name,
      });

      const created = await this.insertBuiltVehicle(tx, built);
      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Added vehicle ${created.id} (${created.modelName})`,
        category: 'Vehicle',
        affectedRecordId: created.id,
        affectedRecordLabel: `${created.id} · ${created.year} ${created.modelName}`,
        storeId: store.id,
        storeName: store.name,
        newValue: `List ${formatINR(created.listPrice)} · Age ${created.daysInInventory}d · ${created.riskTier}`,
      });

      return created;
    });
  }

  async updateVehicle(
    actor: SessionUser,
    vehicleId: string,
    updates: {
      registrationNumber?: string;
      make?: string;
      modelName?: string;
      variant?: string;
      trim?: string;
      year?: number;
      vehicleCategory?: VehicleCategory;
      storeId?: string;
      acquisitionDate?: string;
      inventoryDate?: string;
      acquisitionCost?: number;
      vehicleCondition?: string;
      operationalStatus?: VehicleOperationalStatus;
      daysInInventory?: number;
      listPrice?: number;
      marketBenchmarkPrice?: number;
      dailyHoldingCost?: number;
      assignedEmployeeId?: string;
    }
  ): Promise<VehicleRecord | { error: string }> {
    return prisma.$transaction(async (tx) => {
      const prev = await tx.vehicle.findUnique({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!prev) return { error: 'Vehicle not found.' };

      const targetStore = updates.storeId
        ? await tx.store.findUnique({ where: { id: updates.storeId } })
        : prev.store;
      if (!targetStore) return { error: 'Target store not found.' };

      if (updates.registrationNumber) {
        const cleanReg = updates.registrationNumber.trim().toUpperCase();
        const clash = await tx.vehicle.findFirst({
          where: {
            id: { not: vehicleId },
            registrationNumber: { equals: cleanReg, mode: 'insensitive' },
          },
        });
        if (clash) {
          return {
            error: `Registration number ${cleanReg} already belongs to another vehicle.`,
          };
        }
      }

      const nextDays = updates.daysInInventory ?? prev.daysInInventory;
      const nextList = updates.listPrice ?? prev.listPrice;
      const nextBench = updates.marketBenchmarkPrice ?? prev.marketBenchmarkPrice;
      const nextHold = updates.dailyHoldingCost ?? prev.dailyHoldingCost;

      const nextRiskTier = computeRiskTier(
        nextDays,
        prev.predictedMedianDays,
        Boolean(prev.diagnosis?.anomalyFlag) ||
          prev.diagnosis?.consistencyCheck === 'Mismatch'
      );

      const prevEvents = Array.isArray(prev.eventsJson)
        ? (prev.eventsJson as unknown as CaseEvent[])
        : [];
      const nextEvents: CaseEvent[] = [
        {
          id: `evt-upd-${Date.now()}`,
          timestamp: currentTimestamp(),
          actor: actor.name,
          eventType: 'Decision',
          summary: `Updated inventory record (Store: ${targetStore.name.split(' — ')[0]}, List: ${formatINR(nextList)}, Days: ${nextDays}d).`,
        },
        ...prevEvents,
      ];

      const updated = await tx.vehicle.update({
        where: { id: vehicleId },
        data: {
          registrationNumber:
            updates.registrationNumber !== undefined
              ? updates.registrationNumber.trim().toUpperCase() || null
              : prev.registrationNumber,
          make: updates.make !== undefined ? updates.make : prev.make,
          modelName: updates.modelName ?? prev.modelName,
          variant: updates.variant !== undefined ? updates.variant : prev.variant,
          trim: updates.trim ?? prev.trim,
          year: updates.year ?? prev.year,
          vehicleCategory: updates.vehicleCategory ?? prev.vehicleCategory,
          storeId: targetStore.id,
          acquisitionDate: updates.acquisitionDate ?? prev.acquisitionDate,
          inventoryDate: updates.inventoryDate ?? prev.inventoryDate,
          acquisitionCost:
            updates.acquisitionCost !== undefined
              ? updates.acquisitionCost
              : prev.acquisitionCost,
          vehicleCondition:
            updates.vehicleCondition !== undefined
              ? updates.vehicleCondition
              : prev.vehicleCondition,
          operationalStatus: updates.operationalStatus ?? prev.operationalStatus,
          daysInInventory: nextDays,
          listPrice: nextList,
          marketBenchmarkPrice: nextBench,
          dailyHoldingCost: nextHold,
          assignedEmployeeId:
            updates.assignedEmployeeId !== undefined
              ? updates.assignedEmployeeId || null
              : prev.assignedEmployeeId,
          riskTier: nextRiskTier,
          eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
        },
        include: VEHICLE_INCLUDE,
      });

      const record = toVehicleRecord(updated);
      const rec = getRecommendedStrategy(record);
      const existingVehicleCalc = await tx.financialCalculation.findFirst({
        where: { vehicleId, recoveryCaseId: null },
        select: { id: true },
      });
      if (existingVehicleCalc) {
        await tx.financialCalculation.update({
          where: { id: existingVehicleCalc.id },
          data: {
            recommendedKey: rec.key,
            recommendedLabel: rec.label,
            selectedKey: rec.key,
            selectedLabel: rec.label,
            expectedProceeds: rec.expectedProceeds,
            holdingCost: rec.holdingCost,
            actionCost: rec.actionCost,
            netRecovery: rec.netRecovery,
            benefitVsDoNothing: rec.benefitVsDoNothing,
            estimatedDays: rec.estimatedDays,
            computedAt: new Date(),
          },
        });
      } else {
        await tx.financialCalculation.create({
          data: {
            vehicleId,
            recommendedKey: rec.key,
            recommendedLabel: rec.label,
            selectedKey: rec.key,
            selectedLabel: rec.label,
            expectedProceeds: rec.expectedProceeds,
            holdingCost: rec.holdingCost,
            actionCost: rec.actionCost,
            netRecovery: rec.netRecovery,
            benefitVsDoNothing: rec.benefitVsDoNothing,
            estimatedDays: rec.estimatedDays,
          },
        });
      }

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Updated vehicle ${record.id}`,
        category: 'Vehicle',
        affectedRecordId: record.id,
        affectedRecordLabel: `${record.id} · ${record.modelName}`,
        storeId: record.storeId,
        storeName: record.storeName,
        previousValue: `Store ${prev.storeId}, ${formatINR(prev.listPrice)}, ${prev.daysInInventory}d`,
        newValue: `Store ${record.storeId}, ${formatINR(record.listPrice)}, ${record.daysInInventory}d`,
      });

      return record;
    });
  }

  async importVehiclesBatch(
    actor: SessionUser,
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
  ): Promise<{
    importedCount: number;
    skipped: Array<{ id: string; reason: string }>;
  }> {
    return prisma.$transaction(async (tx) => {
      const allStores = await tx.store.findMany({ orderBy: { id: 'asc' } });
      const storeMap = new Map(allStores.map((s) => [s.id.toUpperCase(), s]));
      const existingVehicles = await tx.vehicle.findMany({ select: { id: true, vin: true } });
      const seenIds = new Set(existingVehicles.map((v) => v.id.toUpperCase()));
      const seenVins = new Set(existingVehicles.map((v) => v.vin.toUpperCase()));

      const skipped: Array<{ id: string; reason: string }> = [];
      let importedCount = 0;

      for (const row of rows) {
        const cleanId = row.id.trim().toUpperCase();
        const cleanVin = row.vin.trim().toUpperCase();
        const store = storeMap.get(row.storeId.trim().toUpperCase());

        if (!cleanId || !cleanVin || !row.modelName.trim()) {
          skipped.push({ id: cleanId || 'UNKNOWN', reason: 'Missing ID, VIN, or model name.' });
          continue;
        }
        if (!store) {
          skipped.push({ id: cleanId, reason: `Unknown store ID "${row.storeId}".` });
          continue;
        }
        if (seenIds.has(cleanId) || seenVins.has(cleanVin)) {
          skipped.push({ id: cleanId, reason: 'Duplicate vehicle ID or VIN.' });
          continue;
        }

        const built = this.buildNewVehicleRecord(actor.organizationId, allStores, {
          ...row,
          id: cleanId,
          vin: cleanVin,
          store,
          actorName: `${actor.name} (CSV Import)`,
        });
        await this.insertBuiltVehicle(tx, built);
        seenIds.add(cleanId);
        seenVins.add(cleanVin);
        importedCount += 1;
      }

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Imported ${importedCount} vehicle records via CSV`,
        category: 'Import',
        affectedRecordId: `import-${Date.now()}`,
        affectedRecordLabel: `CSV Batch (${importedCount} added, ${skipped.length} skipped)`,
        newValue: `${importedCount} imported`,
        details: skipped.length
          ? `Skipped ${skipped.length}: ${skipped.map((s) => `${s.id} (${s.reason})`).join('; ')}`
          : 'All rows passed validation.',
      });

      return { importedCount, skipped };
    });
  }

  // ==================== FILE UPLOADS ====================

  async saveVehicleFile(
    actor: SessionUser,
    vehicleId: string,
    input: {
      originalName: string;
      mimeType: string;
      base64Data: string;
      category: VehicleDocument['category'];
      isImage: boolean;
    }
  ): Promise<{ vehicle: VehicleRecord; document: VehicleDocument } | { error: string }> {
    const extMap: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'application/pdf': '.pdf',
      'text/csv': '.csv',
      'text/plain': '.txt',
    };
    const ext = extMap[input.mimeType];
    if (!ext) {
      return { error: 'Unsupported file format. Allowed: JPG, PNG, WEBP, PDF, CSV, TXT.' };
    }

    const buffer = Buffer.from(input.base64Data, 'base64');
    if (buffer.length === 0 || buffer.length > 3 * 1024 * 1024) {
      return { error: 'File must be between 1 byte and 3 MB.' };
    }

    const fileId = `fil-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const storageName = `${fileId}${ext}`;
    const targetPath = safeUploadPath(UPLOADS_DIR, storageName);
    if (!targetPath) return { error: 'Invalid upload storage path.' };

    fs.writeFileSync(targetPath, buffer);

    try {
      return await prisma.$transaction(async (tx) => {
        const vehicle = await tx.vehicle.findUnique({
          where: { id: vehicleId },
          include: { store: true },
        });
        if (!vehicle) {
          throw new Error('VEHICLE_NOT_FOUND');
        }

        const cleanOriginal = path.basename(input.originalName).slice(0, 120);
        const now = currentTimestamp();
        const url = `/api/files/${fileId}`;

        await tx.evidenceDocument.create({
          data: {
            id: fileId,
            organizationId: vehicle.organizationId,
            storeId: vehicle.storeId,
            vehicleId: vehicle.id,
            originalName: cleanOriginal,
            storageName,
            filePath: targetPath,
            mimeType: input.mimeType,
            sizeBytes: buffer.length,
            category: input.category,
            isImage: input.isImage,
            uploadedBy: actor.name,
          },
        });

        const prevEvents = Array.isArray(vehicle.eventsJson)
          ? (vehicle.eventsJson as unknown as CaseEvent[])
          : [];
        const nextEvents: CaseEvent[] = [
          {
            id: `evt-doc-${Date.now()}`,
            timestamp: now,
            actor: actor.name,
            eventType: 'Verification',
            summary: `Uploaded ${input.isImage ? 'vehicle photo' : `${input.category} document`}: ${cleanOriginal}.`,
          },
          ...prevEvents,
        ];

        const updatedVehicle = await tx.vehicle.update({
          where: { id: vehicle.id },
          data: {
            imageUrl: input.isImage ? url : vehicle.imageUrl,
            eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
          },
          include: VEHICLE_INCLUDE,
        });

        await writeAudit(tx, actor.organizationId, {
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          action: `Uploaded ${input.isImage ? 'image' : input.category} file for ${vehicle.id}`,
          category: 'Vehicle',
          affectedRecordId: vehicle.id,
          affectedRecordLabel: `${vehicle.id} · ${cleanOriginal}`,
          storeId: vehicle.storeId,
          storeName: vehicle.store.name.split(' — ')[0],
          newValue: `${cleanOriginal} (${Math.round(buffer.length / 1024)} KB)`,
        });

        return {
          vehicle: toVehicleRecord(updatedVehicle),
          document: {
            id: fileId,
            name: cleanOriginal,
            category: input.category,
            mimeType: input.mimeType,
            sizeBytes: buffer.length,
            uploadedBy: actor.name,
            uploadedAt: now,
            url,
          },
        };
      });
    } catch (err) {
      if (fs.existsSync(targetPath)) {
        try {
          fs.unlinkSync(targetPath);
        } catch {
          // ignore cleanup failure
        }
      }
      if (err instanceof Error && err.message === 'VEHICLE_NOT_FOUND') {
        return { error: 'Vehicle not found.' };
      }
      throw err;
    }
  }

  async getFileMeta(fileId: string) {
    return prisma.evidenceDocument.findUnique({ where: { id: fileId } });
  }

  // ==================== PARTS INVENTORY ====================

  async getPartsInventory(options?: {
    allowedStoreIds?: string[];
    storeId?: string;
    query?: string;
    category?: string;
    includeSupplierCatalog?: boolean;
  }): Promise<PartsInventoryItem[]> {
    const rows = await prisma.partInventory.findMany({
      orderBy: [{ sourceType: 'asc' }, { storeId: 'asc' }, { partName: 'asc' }],
    });
    const q = options?.query?.trim().toLowerCase() ?? '';
    return rows
      .filter((item) => {
        const isCatalog = item.sourceType === 'Demo Supplier Catalog';
        if (isCatalog && options?.includeSupplierCatalog === false) return false;

        if (options?.storeId && options.storeId !== 'ALL') {
          if (item.storeId !== options.storeId) return false;
        } else if (options?.allowedStoreIds && !isCatalog) {
          if (!options.allowedStoreIds.includes(item.storeId)) return false;
        }

        if (options?.category && options.category !== 'ALL' && item.category !== options.category) {
          return false;
        }
        if (q) {
          const hay = `${item.partName} ${item.partCode} ${item.category} ${item.storeName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map(toPartItem);
  }

  async discoverPartsForRecovery(query: string): Promise<PartsInventoryItem[]> {
    const q = query.trim().toLowerCase();
    const rows = await prisma.partInventory.findMany({
      orderBy: [{ sourceType: 'asc' }, { storeId: 'asc' }],
    });
    return rows
      .filter((item) => {
        if (!q) return true;
        return `${item.partName} ${item.partCode} ${item.category} ${item.storeName}`
          .toLowerCase()
          .includes(q);
      })
      .map(toPartItem);
  }

  async createPartInventoryItem(
    actor: SessionUser,
    input: {
      storeId: string;
      partCode: string;
      partName: string;
      category: string;
      compatibleCategories: VehicleCategory[];
      quantity: number;
      unitPrice: number;
      leadTimeDays: number;
    }
  ): Promise<PartsInventoryItem | { error: string }> {
    return prisma.$transaction(async (tx) => {
      const store = await tx.store.findUnique({ where: { id: input.storeId } });
      if (!store) return { error: `Store ${input.storeId} not found.` };

      const cleanCode = input.partCode.trim().toUpperCase();
      const duplicate = await tx.partInventory.findFirst({
        where: {
          organizationId: actor.organizationId,
          storeId: store.id,
          partCode: cleanCode,
        },
      });
      if (duplicate) {
        return { error: `Part code ${cleanCode} already exists at ${store.name}.` };
      }

      const availability: PartsInventoryItem['availability'] =
        input.quantity <= 0
          ? input.leadTimeDays > 0
            ? 'Delayed'
            : 'Out of Stock'
          : input.quantity <= 1
            ? 'Low Stock'
            : 'In Stock';

      const created = await tx.partInventory.create({
        data: {
          id: `part-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          organizationId: actor.organizationId,
          storeId: store.id,
          storeRefId: store.id,
          storeName: store.name,
          partCode: cleanCode,
          partName: input.partName.trim(),
          category: input.category.trim() || 'General Service',
          compatibleCategories: input.compatibleCategories.length
            ? input.compatibleCategories
            : ['SUV', 'Sedan', 'Hatchback', 'EV Crossover'],
          quantity: input.quantity,
          unitPrice: input.unitPrice,
          leadTimeDays: input.leadTimeDays,
          availability,
          sourceType: 'Store Stock',
          isSyntheticDemo: false,
        },
      });

      if (input.quantity > 0 && !store.partsInStock.includes(created.partName)) {
        await tx.store.update({
          where: { id: store.id },
          data: { partsInStock: [...store.partsInStock, created.partName] },
        });
      }

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Added part ${created.partName} (${created.quantity} qty) at ${store.name}`,
        category: 'Parts',
        affectedRecordId: created.id,
        affectedRecordLabel: `${created.partCode} · ${created.partName}`,
        storeId: store.id,
        storeName: store.name,
        newValue: `${availability} · ${formatINR(created.unitPrice)}`,
      });

      return toPartItem(created);
    });
  }

  // ==================== RECOVERY CASES LIFECYCLE ====================

  async getRecoveryCases(allowedStoreIds?: string[]): Promise<RecoveryCase[]> {
    const rows = await prisma.recoveryCase.findMany({
      where: allowedStoreIds
        ? { originatingStoreId: { in: allowedStoreIds } }
        : undefined,
      include: CASE_INCLUDE,
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map(toRecoveryCase);
  }

  async getRecoveryCaseById(caseId: string): Promise<RecoveryCase | undefined> {
    const row = await prisma.recoveryCase.findUnique({
      where: { id: caseId },
      include: CASE_INCLUDE,
    });
    return row ? toRecoveryCase(row) : undefined;
  }

  private computeSnapshotForCase(
    vehicle: VehicleRecord,
    selectedKey?: StrategyKey,
    destinationStoreId?: string
  ): RecoveryCaseDecisionSnapshot {
    const draftVehicle: VehicleRecord = destinationStoreId
      ? { ...vehicle, selectedDestinationId: destinationStoreId }
      : vehicle;
    const computed = computeStrategies(draftVehicle);
    const recommended = computed.find((s) => s.isRecommended) ?? computed[0];
    const selected =
      (selectedKey ? computed.find((s) => s.key === selectedKey) : undefined) ??
      recommended;

    return {
      recommendedKey: recommended.key,
      recommendedLabel: recommended.label,
      selectedKey: selected.key,
      selectedLabel: selected.label,
      expectedProceeds: selected.expectedProceeds,
      holdingCost: selected.holdingCost,
      actionCost: selected.actionCost,
      netRecovery: selected.netRecovery,
      benefitVsDoNothing: selected.benefitVsDoNothing,
      estimatedDays: selected.estimatedDays,
      computedAt: currentTimestamp(),
    };
  }

  async createRecoveryCase(
    actor: SessionUser,
    input: {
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
    }
  ): Promise<RecoveryCase | { error: string }> {
    return prisma.$transaction(async (tx) => {
      const vehicleRow = await tx.vehicle.findUnique({
        where: { id: input.vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!vehicleRow) return { error: `Vehicle ${input.vehicleId} not found.` };

      const vehicle = toVehicleRecord(vehicleRow);
      const now = currentTimestamp();
      const initialStatus: RecoveryCaseLifecycleStatus = input.submitImmediately
        ? 'Submitted for Review'
        : 'Draft';

      const snapshot = this.computeSnapshotForCase(
        vehicle,
        input.selectedStrategyKey,
        input.selectedDestinationStoreId
      );

      const rcId = `RC-${vehicle.id}-${Date.now().toString().slice(-4)}`;
      const statusHistory = [
        {
          id: `rc-hist-${Date.now()}`,
          timestamp: now,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          toStatus: initialStatus,
          note: input.submitImmediately
            ? 'Created recovery case and submitted plan for Manager review.'
            : 'Created draft recovery case.',
        },
      ];

      const inspectionData = input.inspection
        ? {
            ...input.inspection,
            inspectedBy: actor.name,
            inspectedAt: now,
          }
        : undefined;

      const createdCase = await tx.recoveryCase.create({
        data: {
          id: rcId,
          organizationId: actor.organizationId,
          vehicleId: vehicle.id,
          vehicleModelName: `${vehicle.year} ${vehicle.modelName}`,
          originatingStoreId: vehicle.storeId,
          originatingStoreName: vehicleRow.store.name,
          createdByUserId: actor.id,
          createdByName: actor.name,
          status: initialStatus,
          problemCategory: input.problemCategory,
          description: input.description,
          interventionReason: input.interventionReason,
          observations: input.observations,
          evidenceDocIds: input.evidenceDocIds ?? [],
          inspectionJson: inspectionData
            ? (inspectionData as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          selectedStrategyKey: input.selectedStrategyKey ?? snapshot.selectedKey,
          selectedDestinationStoreId:
            input.selectedDestinationStoreId ?? vehicle.selectedDestinationId ?? null,
          selectedPartsSourceId: input.selectedPartsSourceId ?? null,
          partsPlanNote: input.partsPlanNote ?? null,
          estimatedCost: input.estimatedCost ?? snapshot.actionCost,
          estimatedTimelineDays: input.estimatedTimelineDays ?? snapshot.estimatedDays,
          strategyRationale: input.strategyRationale ?? null,
          executionUpdatesJson: [],
          statusHistoryJson: statusHistory as unknown as Prisma.InputJsonValue,
          isSyntheticDemo: false,
        },
      });

      await tx.financialCalculation.create({
        data: {
          vehicleId: vehicle.id,
          recoveryCaseId: createdCase.id,
          recommendedKey: snapshot.recommendedKey,
          recommendedLabel: snapshot.recommendedLabel,
          selectedKey: snapshot.selectedKey,
          selectedLabel: snapshot.selectedLabel,
          expectedProceeds: snapshot.expectedProceeds,
          holdingCost: snapshot.holdingCost,
          actionCost: snapshot.actionCost,
          netRecovery: snapshot.netRecovery,
          benefitVsDoNothing: snapshot.benefitVsDoNothing,
          estimatedDays: snapshot.estimatedDays,
        },
      });

      if (input.evidenceDocIds && input.evidenceDocIds.length > 0) {
        await tx.evidenceDocument.updateMany({
          where: { id: { in: input.evidenceDocIds }, vehicleId: vehicle.id },
          data: { recoveryCaseId: createdCase.id },
        });
      }

      const prevEvents = Array.isArray(vehicleRow.eventsJson)
        ? (vehicleRow.eventsJson as unknown as CaseEvent[])
        : [];
      const nextEvents: CaseEvent[] = [
        {
          id: `evt-rc-${Date.now()}`,
          timestamp: now,
          actor: actor.name,
          eventType: 'Detection',
          summary: `${initialStatus === 'Submitted for Review' ? 'Submitted' : 'Opened'} recovery case ${createdCase.id} (${createdCase.problemCategory}).`,
        },
        ...prevEvents,
      ];

      await tx.vehicle.update({
        where: { id: vehicle.id },
        data: {
          eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
          ...(input.submitImmediately && vehicle.approvalStatus !== 'Approved'
            ? { approvalStatus: 'Pending Approval' }
            : {}),
        },
      });

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `${initialStatus === 'Submitted for Review' ? 'Submitted' : 'Created draft'} recovery case ${createdCase.id} for ${vehicle.id}`,
        category: 'RecoveryCase',
        affectedRecordId: createdCase.id,
        affectedRecordLabel: `${createdCase.id} · ${vehicle.id} (${vehicle.modelName})`,
        storeId: vehicle.storeId,
        storeName: vehicle.storeName,
        newValue: `${initialStatus} · ${snapshot.selectedLabel}`,
      });

      const hydrated = await tx.recoveryCase.findUniqueOrThrow({
        where: { id: createdCase.id },
        include: CASE_INCLUDE,
      });
      return toRecoveryCase(hydrated);
    });
  }

  async updateRecoveryCase(
    actor: SessionUser,
    caseId: string,
    updates: {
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
  ): Promise<{ recoveryCase: RecoveryCase } | { error: string; status: number }> {
    return prisma.$transaction(async (tx) => {
      const cur = await tx.recoveryCase.findUnique({
        where: { id: caseId },
        include: CASE_INCLUDE,
      });
      if (!cur) return { error: 'Recovery case not found.', status: 404 };

      const editableByEmployee =
        cur.status === 'Draft' || cur.status === 'Revision Requested';
      if (actor.role !== 'MANAGER' && !editableByEmployee) {
        return {
          error: `Case ${cur.id} is "${cur.status}" and is locked for employee edits unless a Manager requests revisions.`,
          status: 403,
        };
      }

      const vehicleRow = await tx.vehicle.findUnique({
        where: { id: cur.vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!vehicleRow) return { error: 'Linked vehicle not found.', status: 404 };
      const vehicle = toVehicleRecord(vehicleRow);

      const now = currentTimestamp();
      const nextStrategy =
        updates.selectedStrategyKey ??
        ((cur.selectedStrategyKey ?? undefined) as StrategyKey | undefined);
      const nextDest =
        updates.selectedDestinationStoreId !== undefined
          ? updates.selectedDestinationStoreId || undefined
          : cur.selectedDestinationStoreId ?? undefined;
      const snapshot = this.computeSnapshotForCase(vehicle, nextStrategy, nextDest);

      const nextInspection = updates.inspection
        ? ({
            ...updates.inspection,
            inspectedBy: actor.name,
            inspectedAt: now,
          } as unknown as Prisma.InputJsonValue)
        : (cur.inspectionJson ?? Prisma.JsonNull);

      await tx.recoveryCase.update({
        where: { id: cur.id },
        data: {
          problemCategory: updates.problemCategory ?? cur.problemCategory,
          description: updates.description ?? cur.description,
          interventionReason: updates.interventionReason ?? cur.interventionReason,
          observations: updates.observations ?? cur.observations,
          evidenceDocIds: updates.evidenceDocIds ?? cur.evidenceDocIds,
          inspectionJson: nextInspection,
          selectedStrategyKey: nextStrategy ?? snapshot.selectedKey,
          selectedDestinationStoreId: nextDest ?? null,
          selectedPartsSourceId:
            updates.selectedPartsSourceId !== undefined
              ? updates.selectedPartsSourceId || null
              : cur.selectedPartsSourceId,
          partsPlanNote:
            updates.partsPlanNote !== undefined ? updates.partsPlanNote : cur.partsPlanNote,
          estimatedCost: updates.estimatedCost ?? snapshot.actionCost,
          estimatedTimelineDays: updates.estimatedTimelineDays ?? snapshot.estimatedDays,
          strategyRationale:
            updates.strategyRationale !== undefined
              ? updates.strategyRationale
              : cur.strategyRationale,
        },
      });

      await tx.financialCalculation.upsert({
        where: { recoveryCaseId: cur.id },
        update: {
          recommendedKey: snapshot.recommendedKey,
          recommendedLabel: snapshot.recommendedLabel,
          selectedKey: snapshot.selectedKey,
          selectedLabel: snapshot.selectedLabel,
          expectedProceeds: snapshot.expectedProceeds,
          holdingCost: snapshot.holdingCost,
          actionCost: snapshot.actionCost,
          netRecovery: snapshot.netRecovery,
          benefitVsDoNothing: snapshot.benefitVsDoNothing,
          estimatedDays: snapshot.estimatedDays,
          computedAt: new Date(),
        },
        create: {
          vehicleId: vehicle.id,
          recoveryCaseId: cur.id,
          recommendedKey: snapshot.recommendedKey,
          recommendedLabel: snapshot.recommendedLabel,
          selectedKey: snapshot.selectedKey,
          selectedLabel: snapshot.selectedLabel,
          expectedProceeds: snapshot.expectedProceeds,
          holdingCost: snapshot.holdingCost,
          actionCost: snapshot.actionCost,
          netRecovery: snapshot.netRecovery,
          benefitVsDoNothing: snapshot.benefitVsDoNothing,
          estimatedDays: snapshot.estimatedDays,
        },
      });

      if (updates.inspection) {
        const prevEvents = Array.isArray(vehicleRow.eventsJson)
          ? (vehicleRow.eventsJson as unknown as CaseEvent[])
          : [];
        const nextEvents: CaseEvent[] = [
          {
            id: `evt-insp-${Date.now()}`,
            timestamp: now,
            actor: actor.name,
            eventType: 'Verification',
            summary: `Updated physical diagnosis on ${cur.id}: ${updates.inspection.faults || 'Inspection checklist recorded'} (Est. repair ${formatINR(updates.inspection.estimatedRepairCost)}).`,
          },
          ...prevEvents,
        ];
        await tx.vehicle.update({
          where: { id: vehicle.id },
          data: { eventsJson: nextEvents as unknown as Prisma.InputJsonValue },
        });
      }

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Updated recovery case ${cur.id}`,
        category: 'RecoveryCase',
        affectedRecordId: cur.id,
        affectedRecordLabel: `${cur.id} · ${cur.vehicleId}`,
        storeId: cur.originatingStoreId,
        storeName: cur.originatingStoreName,
        newValue: `${cur.status} · ${snapshot.selectedLabel}`,
      });

      const hydrated = await tx.recoveryCase.findUniqueOrThrow({
        where: { id: cur.id },
        include: CASE_INCLUDE,
      });
      return { recoveryCase: toRecoveryCase(hydrated) };
    });
  }

  async submitRecoveryCase(
    actor: SessionUser,
    caseId: string,
    payload?: {
      selectedStrategyKey?: StrategyKey;
      selectedDestinationStoreId?: string;
      selectedPartsSourceId?: string;
      partsPlanNote?: string;
      strategyRationale?: string;
    }
  ): Promise<{ recoveryCase: RecoveryCase } | { error: string; status: number }> {
    return prisma.$transaction(async (tx) => {
      const cur = await tx.recoveryCase.findUnique({
        where: { id: caseId },
        include: CASE_INCLUDE,
      });
      if (!cur) return { error: 'Recovery case not found.', status: 404 };
      if (cur.status !== 'Draft' && cur.status !== 'Revision Requested') {
        return {
          error: `Only Draft or Revision Requested cases can be submitted (current status: ${cur.status}).`,
          status: 400,
        };
      }

      const vehicleRow = await tx.vehicle.findUnique({
        where: { id: cur.vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!vehicleRow) return { error: 'Linked vehicle not found.', status: 404 };
      const vehicle = toVehicleRecord(vehicleRow);

      const now = currentTimestamp();
      const chosenKey =
        payload?.selectedStrategyKey ??
        ((cur.selectedStrategyKey ?? undefined) as StrategyKey | undefined);
      const chosenDest =
        payload?.selectedDestinationStoreId !== undefined
          ? payload.selectedDestinationStoreId || undefined
          : cur.selectedDestinationStoreId ?? undefined;
      const snapshot = this.computeSnapshotForCase(vehicle, chosenKey, chosenDest);

      const prevHistory = Array.isArray(cur.statusHistoryJson)
        ? (cur.statusHistoryJson as unknown as RecoveryCase['statusHistory'])
        : [];
      const nextHistory = [
        ...prevHistory,
        {
          id: `rc-hist-${Date.now()}`,
          timestamp: now,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          fromStatus: cur.status as RecoveryCaseLifecycleStatus,
          toStatus: 'Submitted for Review' as const,
          note: `Submitted ${snapshot.selectedLabel} plan (${formatINR(snapshot.benefitVsDoNothing, true)} vs Hold).`,
        },
      ];

      await tx.recoveryCase.update({
        where: { id: cur.id },
        data: {
          status: 'Submitted for Review',
          selectedStrategyKey: snapshot.selectedKey,
          selectedDestinationStoreId: chosenDest ?? null,
          selectedPartsSourceId:
            payload?.selectedPartsSourceId !== undefined
              ? payload.selectedPartsSourceId || null
              : cur.selectedPartsSourceId,
          partsPlanNote:
            payload?.partsPlanNote !== undefined ? payload.partsPlanNote : cur.partsPlanNote,
          strategyRationale:
            payload?.strategyRationale !== undefined
              ? payload.strategyRationale
              : cur.strategyRationale || snapshot.recommendedLabel,
          estimatedCost: cur.estimatedCost ?? snapshot.actionCost,
          estimatedTimelineDays: cur.estimatedTimelineDays ?? snapshot.estimatedDays,
          statusHistoryJson: nextHistory as unknown as Prisma.InputJsonValue,
        },
      });

      await tx.financialCalculation.upsert({
        where: { recoveryCaseId: cur.id },
        update: {
          recommendedKey: snapshot.recommendedKey,
          recommendedLabel: snapshot.recommendedLabel,
          selectedKey: snapshot.selectedKey,
          selectedLabel: snapshot.selectedLabel,
          expectedProceeds: snapshot.expectedProceeds,
          holdingCost: snapshot.holdingCost,
          actionCost: snapshot.actionCost,
          netRecovery: snapshot.netRecovery,
          benefitVsDoNothing: snapshot.benefitVsDoNothing,
          estimatedDays: snapshot.estimatedDays,
          computedAt: new Date(),
        },
        create: {
          vehicleId: vehicle.id,
          recoveryCaseId: cur.id,
          recommendedKey: snapshot.recommendedKey,
          recommendedLabel: snapshot.recommendedLabel,
          selectedKey: snapshot.selectedKey,
          selectedLabel: snapshot.selectedLabel,
          expectedProceeds: snapshot.expectedProceeds,
          holdingCost: snapshot.holdingCost,
          actionCost: snapshot.actionCost,
          netRecovery: snapshot.netRecovery,
          benefitVsDoNothing: snapshot.benefitVsDoNothing,
          estimatedDays: snapshot.estimatedDays,
        },
      });

      const prevEvents = Array.isArray(vehicleRow.eventsJson)
        ? (vehicleRow.eventsJson as unknown as CaseEvent[])
        : [];
      const nextEvents: CaseEvent[] = [
        {
          id: `evt-sub-${Date.now()}`,
          timestamp: now,
          actor: actor.name,
          eventType: 'Decision',
          summary: `Submitted recovery plan ${cur.id} (${snapshot.selectedLabel}) for Manager approval.`,
        },
        ...prevEvents,
      ];

      await tx.vehicle.update({
        where: { id: vehicle.id },
        data: {
          approvalStatus: 'Pending Approval',
          eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
        },
      });

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Submitted recovery plan ${cur.id} for Manager review`,
        category: 'RecoveryCase',
        affectedRecordId: cur.id,
        affectedRecordLabel: `${cur.id} · ${vehicle.id}`,
        storeId: vehicle.storeId,
        storeName: vehicle.storeName,
        previousValue: cur.status,
        newValue: `Submitted for Review (${snapshot.selectedLabel})`,
      });

      const hydrated = await tx.recoveryCase.findUniqueOrThrow({
        where: { id: cur.id },
        include: CASE_INCLUDE,
      });
      return { recoveryCase: toRecoveryCase(hydrated) };
    });
  }

  async reviewRecoveryCase(
    actor: SessionUser,
    caseId: string,
    input: {
      decision: 'Under Manager Review' | 'Approved' | 'Rejected' | 'Revision Requested';
      reason?: string;
    }
  ): Promise<{ recoveryCase: RecoveryCase; vehicle: VehicleRecord } | { error: string; status: number }> {
    return prisma.$transaction(async (tx) => {
      const cur = await tx.recoveryCase.findUnique({
        where: { id: caseId },
        include: CASE_INCLUDE,
      });
      if (!cur) return { error: 'Recovery case not found.', status: 404 };

      const allowedReviewSourceStatuses = [
        'Draft',
        'Submitted for Review',
        'Under Manager Review',
        'Revision Requested',
      ];
      if (!allowedReviewSourceStatuses.includes(cur.status)) {
        return {
          error: `Cannot review recovery case ${cur.id} from status "${cur.status}".`,
          status: 400,
        };
      }

      if (
        (input.decision === 'Rejected' || input.decision === 'Revision Requested') &&
        !input.reason?.trim()
      ) {
        return {
          error: `A rationale is required when marking a case "${input.decision}".`,
          status: 400,
        };
      }

      const vehicleRow = await tx.vehicle.findUnique({
        where: { id: cur.vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!vehicleRow) return { error: 'Linked vehicle not found.', status: 404 };
      const vehicle = toVehicleRecord(vehicleRow);

      const now = currentTimestamp();
      const prevStatus = cur.status;
      const chosenKey =
        (cur.selectedStrategyKey as StrategyKey | null) ??
        getRecommendedStrategy(vehicle).key;

      const prevEvents = Array.isArray(vehicleRow.eventsJson)
        ? (vehicleRow.eventsJson as unknown as CaseEvent[])
        : [];
      let nextEvents = prevEvents;
      let nextApprovalStatus = vehicle.approvalStatus;
      let nextRejectionReason = vehicle.rejectionReason ?? null;
      let nextSelectedDest = vehicle.selectedDestinationId ?? null;

      if (input.decision === 'Approved') {
        if (cur.selectedDestinationStoreId) {
          nextSelectedDest = cur.selectedDestinationStoreId;
          await tx.dealershipTransfer.updateMany({
            where: { vehicleId: vehicle.id },
            data: { status: 'Candidate' },
          });
          await tx.dealershipTransfer.updateMany({
            where: { vehicleId: vehicle.id, toStoreId: cur.selectedDestinationStoreId },
            data: { status: 'Selected' },
          });
        }

        if (vehicle.tasks.length === 0) {
          const generated = buildTasksForStrategy(
            { ...vehicle, selectedDestinationId: nextSelectedDest ?? undefined },
            chosenKey
          );
          if (generated.length > 0) {
            await tx.recoveryTask.createMany({
              data: generated.map((t, idx) => ({
                id: t.id,
                vehicleId: vehicle.id,
                recoveryCaseId: cur.id,
                title: t.title,
                owner: t.owner,
                store: t.store,
                status: idx === 0 ? 'In Progress' : 'Pending',
                dueDay: t.dueDay,
              })),
            });
          }
        } else {
          const firstPending = vehicle.tasks.find((t) => t.status === 'Pending');
          if (firstPending) {
            await tx.recoveryTask.update({
              where: { id: firstPending.id },
              data: { status: 'In Progress', recoveryCaseId: cur.id },
            });
          }
        }

        nextApprovalStatus = 'Approved';
        nextRejectionReason = null;
        nextEvents = [
          {
            id: `evt-rcapp-${Date.now()}`,
            timestamp: now,
            actor: `${actor.name} (MANAGER)`,
            eventType: 'Approval',
            summary: `Manager approved recovery plan ${cur.id} (${chosenKey}). Execution authorised.`,
          },
          ...prevEvents,
        ];
      } else if (input.decision === 'Rejected') {
        nextApprovalStatus = 'Rejected';
        nextRejectionReason = input.reason ?? null;
        nextEvents = [
          {
            id: `evt-rcrej-${Date.now()}`,
            timestamp: now,
            actor: `${actor.name} (MANAGER)`,
            eventType: 'Rejection',
            summary: `Manager rejected recovery plan ${cur.id}: ${input.reason}`,
          },
          ...prevEvents,
        ];
      } else if (input.decision === 'Revision Requested') {
        nextApprovalStatus = 'Reassessment Required';
        nextRejectionReason = input.reason ?? null;
        nextEvents = [
          {
            id: `evt-rcrev-${Date.now()}`,
            timestamp: now,
            actor: `${actor.name} (MANAGER)`,
            eventType: 'Reassessment',
            summary: `Manager requested revision on ${cur.id}: ${input.reason}`,
          },
          ...prevEvents,
        ];
      }

      await tx.vehicle.update({
        where: { id: vehicle.id },
        data: {
          selectedDestinationId: nextSelectedDest,
          approvalStatus: nextApprovalStatus,
          rejectionReason: nextRejectionReason,
          eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
        },
      });

      if (input.decision !== 'Under Manager Review') {
        await tx.managerApproval.create({
          data: {
            organizationId: actor.organizationId,
            vehicleId: vehicle.id,
            recoveryCaseId: cur.id,
            reviewerId: actor.id,
            reviewerName: actor.name,
            decision: input.decision,
            reason: input.reason?.trim() || null,
          },
        });
      }

      const prevHistory = Array.isArray(cur.statusHistoryJson)
        ? (cur.statusHistoryJson as unknown as RecoveryCase['statusHistory'])
        : [];
      const nextHistory = [
        ...prevHistory,
        {
          id: `rc-hist-${Date.now()}`,
          timestamp: now,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          fromStatus: prevStatus as RecoveryCaseLifecycleStatus,
          toStatus: input.decision,
          note: input.reason?.trim() || `Transitioned case to ${input.decision}.`,
        },
      ];

      await tx.recoveryCase.update({
        where: { id: cur.id },
        data: {
          status: input.decision,
          statusHistoryJson: nextHistory as unknown as Prisma.InputJsonValue,
        },
      });

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Reviewed recovery case ${cur.id}: ${input.decision}`,
        category: 'Approval',
        affectedRecordId: cur.id,
        affectedRecordLabel: `${cur.id} · ${vehicle.id}`,
        storeId: vehicle.storeId,
        storeName: vehicle.storeName,
        previousValue: prevStatus,
        newValue: input.decision,
        details: input.reason?.trim() || undefined,
      });

      const [hydratedCase, hydratedVehicle] = await Promise.all([
        tx.recoveryCase.findUniqueOrThrow({ where: { id: cur.id }, include: CASE_INCLUDE }),
        tx.vehicle.findUniqueOrThrow({ where: { id: vehicle.id }, include: VEHICLE_INCLUDE }),
      ]);

      return {
        recoveryCase: toRecoveryCase(hydratedCase),
        vehicle: toVehicleRecord(hydratedVehicle),
      };
    });
  }

  async logRecoveryExecution(
    actor: SessionUser,
    caseId: string,
    input: {
      stage: 'Execution in Progress' | 'Completed';
      note: string;
      evidenceDocIds?: string[];
    }
  ): Promise<{ recoveryCase: RecoveryCase; vehicle: VehicleRecord } | { error: string; status: number }> {
    return prisma.$transaction(async (tx) => {
      const cur = await tx.recoveryCase.findUnique({
        where: { id: caseId },
        include: CASE_INCLUDE,
      });
      if (!cur) return { error: 'Recovery case not found.', status: 404 };
      if (
        cur.status !== 'Approved' &&
        cur.status !== 'Execution in Progress' &&
        cur.status !== 'Completed'
      ) {
        return {
          error: `Execution updates are only allowed after Manager approval (current status: ${cur.status}).`,
          status: 400,
        };
      }

      const vehicleRow = await tx.vehicle.findUnique({
        where: { id: cur.vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!vehicleRow) return { error: 'Linked vehicle not found.', status: 404 };

      const now = currentTimestamp();
      const nextOpStatus: VehicleOperationalStatus =
        input.stage === 'Completed'
          ? 'Available'
          : cur.selectedStrategyKey === 'transfer' ||
              cur.selectedStrategyKey === 'repair_transfer'
            ? 'In Transit'
            : 'Under Repair';

      if (input.stage === 'Completed') {
        await tx.recoveryTask.updateMany({
          where: { vehicleId: vehicleRow.id, status: { not: 'Completed' } },
          data: { status: 'Completed', completedAt: new Date() },
        });
      }

      if (cur.selectedDestinationStoreId) {
        await tx.dealershipTransfer.updateMany({
          where: { vehicleId: vehicleRow.id, toStoreId: cur.selectedDestinationStoreId },
          data: { status: input.stage === 'Completed' ? 'Completed' : 'In Transit' },
        });
      }

      const prevEvents = Array.isArray(vehicleRow.eventsJson)
        ? (vehicleRow.eventsJson as unknown as CaseEvent[])
        : [];
      const nextEvents: CaseEvent[] = [
        {
          id: `evt-exec-${Date.now()}`,
          timestamp: now,
          actor: actor.name,
          eventType: 'Execution',
          summary: `${input.stage}: ${input.note}`,
        },
        ...prevEvents,
      ];

      await tx.vehicle.update({
        where: { id: vehicleRow.id },
        data: {
          operationalStatus: nextOpStatus,
          eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
        },
      });

      const prevExecs = Array.isArray(cur.executionUpdatesJson)
        ? (cur.executionUpdatesJson as unknown as RecoveryCase['executionUpdates'])
        : [];
      const nextExecs = [
        {
          id: `exec-${Date.now()}`,
          timestamp: now,
          actorId: actor.id,
          actorName: actor.name,
          stage: input.stage,
          note: input.note,
          evidenceDocIds: input.evidenceDocIds,
        },
        ...prevExecs,
      ];

      const prevHistory = Array.isArray(cur.statusHistoryJson)
        ? (cur.statusHistoryJson as unknown as RecoveryCase['statusHistory'])
        : [];
      const nextHistory = [
        ...prevHistory,
        {
          id: `rc-hist-${Date.now()}`,
          timestamp: now,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          fromStatus: cur.status as RecoveryCaseLifecycleStatus,
          toStatus: input.stage,
          note: input.note,
        },
      ];

      await tx.recoveryCase.update({
        where: { id: cur.id },
        data: {
          status: input.stage,
          executionUpdatesJson: nextExecs as unknown as Prisma.InputJsonValue,
          statusHistoryJson: nextHistory as unknown as Prisma.InputJsonValue,
        },
      });

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Logged recovery execution (${input.stage}) on ${cur.id}`,
        category: 'RecoveryCase',
        affectedRecordId: cur.id,
        affectedRecordLabel: `${cur.id} · ${vehicleRow.id}`,
        storeId: vehicleRow.storeId,
        storeName: vehicleRow.store.name.split(' — ')[0],
        previousValue: cur.status,
        newValue: input.stage,
        details: input.note,
      });

      const [hydratedCase, hydratedVehicle] = await Promise.all([
        tx.recoveryCase.findUniqueOrThrow({ where: { id: cur.id }, include: CASE_INCLUDE }),
        tx.vehicle.findUniqueOrThrow({ where: { id: vehicleRow.id }, include: VEHICLE_INCLUDE }),
      ]);

      return {
        recoveryCase: toRecoveryCase(hydratedCase),
        vehicle: toVehicleRecord(hydratedVehicle),
      };
    });
  }

  async recordRecoveryOutcome(
    actor: SessionUser,
    caseId: string,
    input: {
      actualSaleProceeds: number;
      actualTotalCost: number;
      daysToClose: number;
      outcomeNotes: string;
      markVehicleSold?: boolean;
    }
  ): Promise<{ recoveryCase: RecoveryCase; vehicle: VehicleRecord } | { error: string; status: number }> {
    return prisma.$transaction(async (tx) => {
      const cur = await tx.recoveryCase.findUnique({
        where: { id: caseId },
        include: CASE_INCLUDE,
      });
      if (!cur) return { error: 'Recovery case not found.', status: 404 };
      if (
        cur.status !== 'Approved' &&
        cur.status !== 'Execution in Progress' &&
        cur.status !== 'Completed'
      ) {
        return {
          error: `Final outcome can only be recorded for approved or completed cases (current: ${cur.status}).`,
          status: 400,
        };
      }

      const vehicleRow = await tx.vehicle.findUnique({
        where: { id: cur.vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!vehicleRow) return { error: 'Linked vehicle not found.', status: 404 };

      const now = currentTimestamp();
      const actualNet = Math.round(input.actualSaleProceeds - input.actualTotalCost);

      const prevEvents = Array.isArray(vehicleRow.eventsJson)
        ? (vehicleRow.eventsJson as unknown as CaseEvent[])
        : [];
      const nextEvents: CaseEvent[] = [
        {
          id: `evt-out-${Date.now()}`,
          timestamp: now,
          actor: `${actor.name} (MANAGER)`,
          eventType: 'Execution',
          summary: `Recorded final recovery outcome for ${cur.id}: Net ${formatINR(actualNet)} in ${input.daysToClose} days.`,
        },
        ...prevEvents,
      ];

      await tx.vehicle.update({
        where: { id: vehicleRow.id },
        data: {
          operationalStatus: input.markVehicleSold ? 'Sold' : 'Available',
          eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
        },
      });

      const finalOutcome = {
        recordedAt: now,
        recordedById: actor.id,
        recordedByName: actor.name,
        actualSaleProceeds: input.actualSaleProceeds,
        actualTotalCost: input.actualTotalCost,
        actualRecoveryNet: actualNet,
        daysToClose: input.daysToClose,
        outcomeNotes: input.outcomeNotes,
      };

      const prevHistory = Array.isArray(cur.statusHistoryJson)
        ? (cur.statusHistoryJson as unknown as RecoveryCase['statusHistory'])
        : [];
      const nextHistory = [
        ...prevHistory,
        {
          id: `rc-hist-${Date.now()}`,
          timestamp: now,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          fromStatus: cur.status as RecoveryCaseLifecycleStatus,
          toStatus: 'Outcome Recorded' as const,
          note: `Actual net ${formatINR(actualNet)} (${input.daysToClose}d). ${input.outcomeNotes}`,
        },
      ];

      await tx.recoveryCase.update({
        where: { id: cur.id },
        data: {
          status: 'Outcome Recorded',
          finalOutcomeJson: finalOutcome as unknown as Prisma.InputJsonValue,
          statusHistoryJson: nextHistory as unknown as Prisma.InputJsonValue,
        },
      });

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Recorded final outcome for recovery case ${cur.id}`,
        category: 'RecoveryCase',
        affectedRecordId: cur.id,
        affectedRecordLabel: `${cur.id} · ${vehicleRow.id}`,
        storeId: vehicleRow.storeId,
        storeName: vehicleRow.store.name.split(' — ')[0],
        previousValue: cur.status,
        newValue: `Outcome Recorded (${formatINR(actualNet)})`,
        details: input.outcomeNotes,
      });

      const [hydratedCase, hydratedVehicle] = await Promise.all([
        tx.recoveryCase.findUniqueOrThrow({ where: { id: cur.id }, include: CASE_INCLUDE }),
        tx.vehicle.findUniqueOrThrow({ where: { id: vehicleRow.id }, include: VEHICLE_INCLUDE }),
      ]);

      return {
        recoveryCase: toRecoveryCase(hydratedCase),
        vehicle: toVehicleRecord(hydratedVehicle),
      };
    });
  }

  // ==================== VEHICLE WORKBENCH ACTIONS ====================

  async resetFleet(actor: SessionUser): Promise<VehicleRecord[]> {
    await seedBaselineDemoData(prisma, { resetDemoDataset: true });
    await prisma.auditLog.create({
      data: {
        id: `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        organizationId: actor.organizationId,
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: 'Restored initial demo fleet dataset',
        category: 'Vehicle',
        affectedRecordId: 'fleet-reset',
        affectedRecordLabel: 'Organisation Fleet Inventory',
      },
    });
    return this.getFleet();
  }

  async reverifyDiagnostic(vehicleId: string, actor?: SessionUser): Promise<VehicleRecord | null> {
    return prisma.$transaction(async (tx) => {
      const row = await tx.vehicle.findUnique({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!row) return null;

      const current = toVehicleRecord(row);
      const hadStaleEvidence = current.diagnostic.freshness !== 'Fresh';
      const nextMedianDays = hadStaleEvidence
        ? Math.max(12, current.predictedMedianDays - 3)
        : current.predictedMedianDays;

      await tx.shapBlocker.deleteMany({
        where: { vehicleId, category: 'Stale Evidence' },
      });

      if (hadStaleEvidence) {
        for (const s of row.strategies) {
          if (s.key === 'hold' || s.key === 'wholesale') continue;
          await tx.recoveryStrategy.update({
            where: { id: s.id },
            data: {
              estimatedDays: Math.max(5, s.estimatedDays - 2),
              expectedProceeds: s.expectedProceeds + 150,
            },
          });
        }
      }

      if (row.diagnosis) {
        await tx.vehicleDiagnosis.update({
          where: { vehicleId },
          data: {
            extractedAt: new Date().toISOString().slice(0, 10),
            reportAgeDays: 0,
            freshness: 'Fresh',
            completenessScore: 100,
            consistencyCheck: 'Passed',
            odometerAtReport: current.diagnostic.currentOdometer,
            anomalyFlag: false,
            anomalyReason: null,
            ocrConfidence: 99.5,
          },
        });
      }

      const actorLabel = actor ? `${actor.name} (${actor.role})` : 'EV Report Intelligence';
      const nextEvents: CaseEvent[] = [
        {
          id: `evt-ver-${Date.now()}`,
          timestamp: currentTimestamp(),
          actor: actorLabel,
          eventType: 'Verification',
          summary: `Fresh diagnostic evidence verified (${current.diagnostic.currentOdometer.toLocaleString()} km); stale certificate blocker cleared and retail forecasts updated.`,
        },
        ...current.events,
      ];

      await tx.vehicle.update({
        where: { id: vehicleId },
        data: {
          predictedMedianDays: nextMedianDays,
          riskTier: computeRiskTier(current.daysInInventory, nextMedianDays, false),
          eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
        },
      });

      if (actor) {
        await writeAudit(tx, actor.organizationId, {
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          action: `Re-verified diagnostic & odometer evidence for ${current.id}`,
          category: 'Vehicle',
          affectedRecordId: current.id,
          affectedRecordLabel: `${current.id} · ${current.modelName}`,
          storeId: current.storeId,
          storeName: current.storeName,
          previousValue: `${current.diagnostic.freshness} / ${current.diagnostic.consistencyCheck}`,
          newValue: 'Fresh / Passed',
        });
      }

      const hydrated = await tx.vehicle.findUniqueOrThrow({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      return toVehicleRecord(hydrated);
    });
  }

  async selectDestination(
    vehicleId: string,
    storeId: string,
    actor?: SessionUser
  ): Promise<VehicleRecord | null> {
    return prisma.$transaction(async (tx) => {
      const row = await tx.vehicle.findUnique({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!row) return null;

      const current = toVehicleRecord(row);
      const dest = current.crossStoreOptions.find((o) => o.storeId === storeId);
      if (!dest) return null;

      const prevDest = current.selectedDestinationId;
      const updatedDraft: VehicleRecord = {
        ...current,
        selectedDestinationId: dest.storeId,
        updatedAt: currentTimestamp(),
      };
      const rec = getRecommendedStrategy(updatedDraft);

      await tx.dealershipTransfer.updateMany({
        where: { vehicleId },
        data: { status: 'Candidate' },
      });
      await tx.dealershipTransfer.updateMany({
        where: { vehicleId, toStoreId: dest.storeId },
        data: { status: 'Selected' },
      });

      if (rec.usesTransfer) {
        await tx.recoveryTask.deleteMany({ where: { vehicleId } });
        const regenerated = buildTasksForStrategy(updatedDraft, rec.key);
        if (regenerated.length > 0) {
          await tx.recoveryTask.createMany({
            data: regenerated.map((t) => ({
              id: t.id,
              vehicleId,
              title: t.title,
              owner: t.owner,
              store: t.store,
              status: t.status,
              dueDay: t.dueDay,
            })),
          });
        }
      }

      const nextEvents: CaseEvent[] = [
        {
          id: `evt-dst-${Date.now()}`,
          timestamp: currentTimestamp(),
          actor: actor ? actor.name : 'Cross-Store Discovery',
          eventType: 'Discovery',
          summary: `Destination updated to ${dest.storeName} (Demand ${dest.segmentDemandIndex}/100, Transfer ${formatINR(dest.transferCost)}). Optimal plan: ${rec.label} (${formatINR(rec.benefitVsDoNothing, true)}).`,
        },
        ...current.events,
      ];

      await tx.vehicle.update({
        where: { id: vehicleId },
        data: {
          selectedDestinationId: dest.storeId,
          eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
        },
      });

      if (actor) {
        await writeAudit(tx, actor.organizationId, {
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          action: `Selected destination store ${dest.storeName} for ${current.id}`,
          category: 'Decision',
          affectedRecordId: current.id,
          affectedRecordLabel: `${current.id} · ${current.modelName}`,
          storeId: current.storeId,
          storeName: current.storeName,
          previousValue: prevDest ?? 'None',
          newValue: dest.storeId,
        });
      }

      const hydrated = await tx.vehicle.findUniqueOrThrow({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      return toVehicleRecord(hydrated);
    });
  }

  async approveCase(vehicleId: string, actor: SessionUser): Promise<VehicleRecord | null> {
    return prisma.$transaction(async (tx) => {
      const row = await tx.vehicle.findUnique({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!row) return null;

      const current = toVehicleRecord(row);
      const prevStatus = current.approvalStatus;
      const rec = getRecommendedStrategy(current);

      if (current.tasks.length === 0) {
        const generated = buildTasksForStrategy(current, rec.key);
        if (generated.length > 0) {
          await tx.recoveryTask.createMany({
            data: generated.map((t, idx) => ({
              id: t.id,
              vehicleId,
              title: t.title,
              owner: t.owner,
              store: t.store,
              status: idx === 0 ? 'In Progress' : 'Pending',
              dueDay: t.dueDay,
            })),
          });
        }
      } else {
        const firstPending = current.tasks.find((t) => t.status === 'Pending');
        if (firstPending) {
          await tx.recoveryTask.update({
            where: { id: firstPending.id },
            data: { status: 'In Progress' },
          });
        }
      }

      const nextEvents: CaseEvent[] = [
        {
          id: `evt-app-${Date.now()}`,
          timestamp: currentTimestamp(),
          actor: `${actor.name} (${actor.role})`,
          eventType: 'Approval',
          summary: `Approved ${rec.label} plan (${formatINR(rec.benefitVsDoNothing, true)} expected net uplift). Execution tasks dispatched.`,
        },
        ...current.events,
      ];

      await tx.vehicle.update({
        where: { id: vehicleId },
        data: {
          approvalStatus: 'Approved',
          rejectionReason: null,
          eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
        },
      });

      await tx.managerApproval.create({
        data: {
          organizationId: actor.organizationId,
          vehicleId,
          reviewerId: actor.id,
          reviewerName: actor.name,
          decision: 'Approved',
          reason: `Approved ${rec.label} plan.`,
        },
      });

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Approved ${rec.label} recovery plan for ${current.id}`,
        category: 'Approval',
        affectedRecordId: current.id,
        affectedRecordLabel: `${current.id} · ${current.modelName}`,
        storeId: current.storeId,
        storeName: current.storeName,
        previousValue: prevStatus,
        newValue: `Approved (${rec.label})`,
      });

      const hydrated = await tx.vehicle.findUniqueOrThrow({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      return toVehicleRecord(hydrated);
    });
  }

  async rejectCase(
    vehicleId: string,
    reason: string,
    actor: SessionUser
  ): Promise<VehicleRecord | null> {
    return prisma.$transaction(async (tx) => {
      const row = await tx.vehicle.findUnique({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!row) return null;

      const current = toVehicleRecord(row);
      const prevStatus = current.approvalStatus;
      const nextEvents: CaseEvent[] = [
        {
          id: `evt-rej-${Date.now()}`,
          timestamp: currentTimestamp(),
          actor: `${actor.name} (${actor.role})`,
          eventType: 'Rejection',
          summary: `Recommendation rejected: ${reason}`,
        },
        ...current.events,
      ];

      await tx.vehicle.update({
        where: { id: vehicleId },
        data: {
          approvalStatus: 'Rejected',
          rejectionReason: reason,
          eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
        },
      });

      await tx.managerApproval.create({
        data: {
          organizationId: actor.organizationId,
          vehicleId,
          reviewerId: actor.id,
          reviewerName: actor.name,
          decision: 'Rejected',
          reason,
        },
      });

      await writeAudit(tx, actor.organizationId, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        action: `Rejected recovery recommendation for ${current.id}`,
        category: 'Approval',
        affectedRecordId: current.id,
        affectedRecordLabel: `${current.id} · ${current.modelName}`,
        storeId: current.storeId,
        storeName: current.storeName,
        previousValue: prevStatus,
        newValue: `Rejected: ${reason}`,
      });

      const hydrated = await tx.vehicle.findUniqueOrThrow({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      return toVehicleRecord(hydrated);
    });
  }

  async toggleTask(
    vehicleId: string,
    taskId: string,
    actor?: SessionUser,
    options?: {
      status?: RecoveryTask['status'];
      completionNotes?: string;
      evidenceDocId?: string;
    }
  ): Promise<VehicleRecord | null> {
    return prisma.$transaction(async (tx) => {
      const [row, task] = await Promise.all([
        tx.vehicle.findUnique({ where: { id: vehicleId }, include: VEHICLE_INCLUDE }),
        tx.recoveryTask.findFirst({ where: { id: taskId, vehicleId } }),
      ]);
      if (!row || !task) return null;

      const current = toVehicleRecord(row);
      const prevStatus = task.status as RecoveryTask['status'];
      const nextStatus: RecoveryTask['status'] =
        options?.status ??
        (prevStatus === 'Pending'
          ? 'In Progress'
          : prevStatus === 'In Progress'
            ? 'Completed'
            : 'Pending');

      await tx.recoveryTask.update({
        where: { id: task.id },
        data: {
          status: nextStatus,
          completionNotes:
            options?.completionNotes !== undefined
              ? options.completionNotes
              : task.completionNotes,
          evidenceDocId:
            options?.evidenceDocId !== undefined
              ? options.evidenceDocId || null
              : task.evidenceDocId,
          completedAt: nextStatus === 'Completed' ? new Date() : null,
        },
      });

      const actorName = actor ? actor.name : 'Workflow Orchestrator';
      const nextEvents: CaseEvent[] = [
        {
          id: `evt-tsk-${Date.now()}`,
          timestamp: currentTimestamp(),
          actor: actorName,
          eventType: 'Execution',
          summary: `Task "${task.title}" updated to ${nextStatus}${
            options?.completionNotes ? ` — ${options.completionNotes}` : '.'
          }`,
        },
        ...current.events,
      ];

      await tx.vehicle.update({
        where: { id: vehicleId },
        data: { eventsJson: nextEvents as unknown as Prisma.InputJsonValue },
      });

      if (actor) {
        await writeAudit(tx, actor.organizationId, {
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          action: `Updated task status on ${current.id}`,
          category: 'Task',
          affectedRecordId: task.id,
          affectedRecordLabel: `${current.id} · ${task.title}`,
          storeId: current.storeId,
          storeName: current.storeName,
          previousValue: prevStatus,
          newValue: nextStatus,
          details: options?.completionNotes,
        });
      }

      const hydrated = await tx.vehicle.findUniqueOrThrow({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      return toVehicleRecord(hydrated);
    });
  }

  async addTask(
    vehicleId: string,
    input: {
      title: string;
      owner: string;
      store: string;
      dueDay: number;
      assignedEmployeeId?: string;
    },
    actor?: SessionUser
  ): Promise<VehicleRecord | null> {
    return prisma.$transaction(async (tx) => {
      const row = await tx.vehicle.findUnique({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!row) return null;

      const current = toVehicleRecord(row);
      let ownerName = input.owner;
      let validAssigneeId: string | null = null;
      if (input.assignedEmployeeId) {
        const emp = await tx.user.findUnique({ where: { id: input.assignedEmployeeId } });
        if (emp) {
          ownerName = emp.name;
          validAssigneeId = emp.id;
        }
      }

      const newTaskId = `tsk-${current.id}-${Date.now()}`;
      await tx.recoveryTask.create({
        data: {
          id: newTaskId,
          vehicleId: current.id,
          title: input.title,
          owner: ownerName,
          assignedEmployeeId: validAssigneeId,
          store: input.store,
          status: 'Pending',
          dueDay: input.dueDay,
        },
      });

      const nextEvents: CaseEvent[] = [
        {
          id: `evt-addtsk-${Date.now()}`,
          timestamp: currentTimestamp(),
          actor: actor ? actor.name : 'Dealership Manager',
          eventType: 'Execution',
          summary: `Assigned new task "${input.title}" to ${ownerName} (Day ${input.dueDay}).`,
        },
        ...current.events,
      ];

      await tx.vehicle.update({
        where: { id: vehicleId },
        data: { eventsJson: nextEvents as unknown as Prisma.InputJsonValue },
      });

      if (actor) {
        await writeAudit(tx, actor.organizationId, {
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          action: `Assigned task "${input.title}" to ${ownerName}`,
          category: 'Task',
          affectedRecordId: newTaskId,
          affectedRecordLabel: `${current.id} · ${input.title}`,
          storeId: current.storeId,
          storeName: current.storeName,
          newValue: `Owner: ${ownerName} · Due Day ${input.dueDay}`,
        });
      }

      const hydrated = await tx.vehicle.findUniqueOrThrow({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      return toVehicleRecord(hydrated);
    });
  }

  async reassessCase(vehicleId: string, actor?: SessionUser): Promise<VehicleRecord | null> {
    return prisma.$transaction(async (tx) => {
      const row = await tx.vehicle.findUnique({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      if (!row) return null;

      const current = toVehicleRecord(row);
      const prevRec = getRecommendedStrategy(current);
      const newHolding = current.dailyHoldingCost + 20;
      const newDays = current.daysInInventory + 7;
      const newRisk = computeRiskTier(
        newDays,
        current.predictedMedianDays,
        current.diagnostic.anomalyFlag || current.diagnostic.consistencyCheck === 'Mismatch'
      );

      const draft: VehicleRecord = {
        ...current,
        dailyHoldingCost: newHolding,
        daysInInventory: newDays,
        riskTier: newRisk,
        approvalStatus: 'Reassessment Required',
      };
      const newRec = getRecommendedStrategy(draft);
      const strategyChanged = newRec.key !== prevRec.key;

      if (strategyChanged) {
        await tx.recoveryTask.deleteMany({ where: { vehicleId } });
        const regenerated = buildTasksForStrategy(draft, newRec.key);
        if (regenerated.length > 0) {
          await tx.recoveryTask.createMany({
            data: regenerated.map((t) => ({
              id: t.id,
              vehicleId,
              title: t.title,
              owner: t.owner,
              store: t.store,
              status: t.status,
              dueDay: t.dueDay,
            })),
          });
        }
      }

      const nextEvents: CaseEvent[] = [
        {
          id: `evt-rea-${Date.now()}`,
          timestamp: currentTimestamp(),
          actor: actor ? actor.name : 'Closed-Loop Monitor',
          eventType: 'Reassessment',
          summary: `Conditions shifted (+7d age to ${newDays}d, holding rate ${formatINR(newHolding)}/day, risk ${newRisk}). #1 strategy: ${newRec.label} (${formatINR(newRec.benefitVsDoNothing, true)})${strategyChanged ? '; execution tasks regenerated.' : '.'}`,
        },
        ...current.events,
      ];

      await tx.vehicle.update({
        where: { id: vehicleId },
        data: {
          dailyHoldingCost: newHolding,
          daysInInventory: newDays,
          riskTier: newRisk,
          approvalStatus: 'Reassessment Required',
          eventsJson: nextEvents as unknown as Prisma.InputJsonValue,
        },
      });

      if (actor) {
        await writeAudit(tx, actor.organizationId, {
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          action: `Triggered 7-day reassessment for ${current.id}`,
          category: 'Assumptions',
          affectedRecordId: current.id,
          affectedRecordLabel: `${current.id} · ${current.modelName}`,
          storeId: current.storeId,
          storeName: current.storeName,
          previousValue: `Hold ${formatINR(current.dailyHoldingCost)}/d · ${current.daysInInventory}d`,
          newValue: `Hold ${formatINR(newHolding)}/d · ${newDays}d · #1 ${newRec.label}`,
        });
      }

      const hydrated = await tx.vehicle.findUniqueOrThrow({
        where: { id: vehicleId },
        include: VEHICLE_INCLUDE,
      });
      return toVehicleRecord(hydrated);
    });
  }

  // ==================== AUDIT & REPORTS ====================

  async logCustomAudit(
    organizationId: string,
    entry: Omit<AuditLogEntry, 'id' | 'timestamp' | 'organizationId'>
  ): Promise<void> {
    await prisma.auditLog.create({
      data: {
        id: `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        organizationId,
        userId: entry.userId,
        userName: entry.userName,
        userRole: entry.userRole,
        action: entry.action,
        category: entry.category,
        affectedRecordId: entry.affectedRecordId,
        affectedRecordLabel: entry.affectedRecordLabel,
        storeId: entry.storeId ?? null,
        storeName: entry.storeName ?? null,
        previousValue: entry.previousValue ?? null,
        newValue: entry.newValue ?? null,
        details: entry.details ?? null,
      },
    });
  }

  async getAuditCount(): Promise<number> {
    return prisma.auditLog.count();
  }

  async getAuditLogs(filters?: {
    storeId?: string;
    category?: AuditCategory | 'ALL';
    from?: string;
    to?: string;
    search?: string;
  }): Promise<AuditLogEntry[]> {
    const rows = await prisma.auditLog.findMany({
      where: {
        ...(filters?.storeId && filters.storeId !== 'ALL'
          ? { storeId: filters.storeId }
          : {}),
        ...(filters?.category && filters.category !== 'ALL'
          ? { category: filters.category }
          : {}),
        ...(filters?.from || filters?.to
          ? {
              timestamp: {
                ...(filters.from ? { gte: new Date(`${filters.from}T00:00:00.000Z`) } : {}),
                ...(filters.to ? { lte: new Date(`${filters.to}T23:59:59.999Z`) } : {}),
              },
            }
          : {}),
        ...(filters?.search
          ? {
              OR: [
                { userName: { contains: filters.search, mode: 'insensitive' } },
                { action: { contains: filters.search, mode: 'insensitive' } },
                { affectedRecordLabel: { contains: filters.search, mode: 'insensitive' } },
                { details: { contains: filters.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { timestamp: 'desc' },
      take: 300,
    });
    return rows.map(toAuditEntry);
  }

  async buildManagerReport(
    filters: {
      storeId: string;
      from?: string;
      to?: string;
    },
    actor?: SessionUser,
    persistFormat?: 'JSON' | 'CSV' | 'PDF'
  ): Promise<ManagerReportPayload> {
    const [org, allBranches, allFleet, allUsers, auditSummary] = await Promise.all([
      this.getOrganization(),
      this.getBranches(),
      this.getFleet(),
      this.getEmployees(),
      this.getAuditLogs({
        storeId: filters.storeId,
        from: filters.from,
        to: filters.to,
      }),
    ]);

    const scopedStores =
      filters.storeId === 'ALL'
        ? allBranches
        : allBranches.filter((s) => s.id === filters.storeId);
    const scopedFleet =
      filters.storeId === 'ALL'
        ? allFleet
        : allFleet.filter((v) => v.storeId === filters.storeId);

    const strategyCounts: Record<string, number> = {};
    let totalExpectedNetRecovery = 0;
    let totalHoldingCost = 0;
    let totalRepairSpend = 0;
    let totalTransferSpend = 0;
    let totalPotentialUplift = 0;
    let realisedUplift = 0;
    let trappedCapital = 0;

    const intelligenceVehicles = scopedFleet.map((v) => {
      const computed = computeStrategies(v);
      const rec = computed.find((s) => s.isRecommended) ?? computed[0];
      strategyCounts[rec.label] = (strategyCounts[rec.label] ?? 0) + 1;
      totalExpectedNetRecovery += rec.netRecovery;
      totalHoldingCost += rec.holdingCost;
      totalRepairSpend += rec.repairCost;
      totalTransferSpend += rec.transferCost;
      const uplift = Math.max(0, rec.benefitVsDoNothing);
      totalPotentialUplift += uplift;
      if (v.approvalStatus === 'Approved') realisedUplift += uplift;
      if (v.riskTier !== 'Nominal') trappedCapital += v.listPrice;

      return {
        id: v.id,
        modelName: `${v.year} ${v.modelName}`,
        storeName: v.storeName,
        daysInInventory: v.daysInInventory,
        predictedMedianDays: v.predictedMedianDays,
        riskTier: v.riskTier,
        anomalyScore: v.anomalyScore,
        topBlocker: v.blockers[0]?.factor ?? 'None (Healthy turn)',
        recommendedStrategy: rec.label,
        expectedNetRecovery: rec.netRecovery,
        expectedUplift: uplift,
        approvalStatus: v.approvalStatus,
      };
    });

    const storePerformance = scopedStores.map((s) => {
      const sv = allFleet.filter((v) => v.storeId === s.id);
      let exp = 0;
      let real = 0;
      for (const v of sv) {
        const gain = Math.max(0, getRecommendedStrategy(v).benefitVsDoNothing);
        exp += gain;
        if (v.approvalStatus === 'Approved') real += gain;
      }
      return {
        storeId: s.id,
        storeName: s.name,
        city: s.city,
        status: s.status ?? 'Active',
        vehicleCount: sv.length,
        agedCount: sv.filter((v) => v.riskTier !== 'Nominal').length,
        criticalCount: sv.filter((v) => v.riskTier === 'Critical').length,
        avgDaysHeld: sv.length
          ? Number(
              (sv.reduce((sum, v) => sum + v.daysInInventory, 0) / sv.length).toFixed(1)
            )
          : 0,
        expectedUplift: exp,
        realisedUplift: real,
      };
    });

    const allTasks = scopedFleet.flatMap((v) => v.tasks);
    const completedTasks = allTasks.filter((t) => t.status === 'Completed').length;
    const overdueTasks = allTasks.filter(
      (t) => t.status !== 'Completed' && t.dueDay <= 2
    ).length;

    const workload = allUsers.map((u) => {
      const myTasks = allTasks.filter(
        (t) =>
          t.assignedEmployeeId === u.id ||
          t.owner.toLowerCase() === u.name.toLowerCase()
      );
      return {
        employeeId: u.id,
        name: u.name,
        role: u.role,
        assignedStores:
          u.role === 'MANAGER'
            ? 'All Stores'
            : u.assignedStoreIds.join(', ') || 'Unassigned',
        assignedTasks: myTasks.length,
        completedTasks: myTasks.filter((t) => t.status === 'Completed').length,
        overdueTasks: myTasks.filter((t) => t.status !== 'Completed' && t.dueDay <= 2)
          .length,
      };
    });

    if (actor && persistFormat) {
      await prisma.reportMetadata.create({
        data: {
          id: `rpt-${persistFormat.toLowerCase()}-${Date.now()}`,
          organizationId: actor.organizationId,
          generatedByUserId: actor.id,
          generatedByName: actor.name,
          format: persistFormat,
          storeScope: filters.storeId,
          dateFrom: filters.from ?? null,
          dateTo: filters.to ?? null,
          vehicleCount: scopedFleet.length,
          totalExpectedNetRecovery,
          totalPotentialUplift,
        },
      });
    }

    return {
      generatedAt: currentTimestamp(),
      organizationName: org.name,
      filters,
      executiveSummary: {
        totalStores: scopedStores.length,
        activeStores: scopedStores.filter((s) => (s.status ?? 'Active') === 'Active').length,
        totalVehicles: scopedFleet.length,
        healthyVehicles: scopedFleet.filter((v) => v.riskTier === 'Nominal').length,
        atRiskVehicles: scopedFleet.filter((v) => v.riskTier === 'At Risk').length,
        criticalVehicles: scopedFleet.filter((v) => v.riskTier === 'Critical').length,
        pendingApprovals: scopedFleet.filter(
          (v) =>
            v.approvalStatus === 'Pending Approval' ||
            v.approvalStatus === 'Reassessment Required'
        ).length,
        totalPotentialUplift,
        realisedUplift,
        trappedCapital,
      },
      storePerformance,
      vehicleIntelligence: {
        vehicles: intelligenceVehicles,
        modelBenchmarks: {
          maeDays: 4.2,
          cIndex: 0.84,
          precisionAt10Pct: 88.5,
          note: 'Offline holdout evaluation metrics benchmark historical model accuracy separately from live portfolio projections.',
        },
      },
      recoveryPerformance: {
        totalExpectedNetRecovery,
        totalHoldingCost,
        totalRepairSpend,
        totalTransferSpend,
        totalExpectedUplift: totalPotentialUplift,
        totalRealisedUplift: realisedUplift,
        strategyCounts,
      },
      employeeOperations: {
        totalEmployees: allUsers.length,
        activeEmployees: allUsers.filter((u) => u.status === 'Active').length,
        totalTasks: allTasks.length,
        completedTasks,
        pendingTasks: allTasks.length - completedTasks,
        overdueTasks,
        workload,
      },
      auditSummary: auditSummary.slice(0, 40),
    };
  }
}

export const pgStore = new PgStore();
