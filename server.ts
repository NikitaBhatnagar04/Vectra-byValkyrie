import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type Content,
  type FunctionDeclaration,
} from '@google/genai';
import { computeStrategies, formatINR } from './src/engine/decisionEngine.ts';
import { calculateStraightLineKm } from './src/utils/geoAndHours.ts';
import type {
  AuditCategory,
  DailyOpeningHours,
  PowertrainType,
  RecoveryProblemCategory,
  RecoveryTask,
  ScenarioOverrides,
  SessionUser,
  StoreCoordinates,
  StrategyKey,
  UserRole,
  VehicleCategory,
  VehicleDocument,
  VehicleOperationalStatus,
  WeekdayKey,
} from './src/types/vectra.ts';
import { verifyDatabaseConnection } from './server/db.ts';
import { pgStore, sanitizeText, UPLOADS_DIR } from './server/pgStore.ts';
import {
  isEnvPasscodeConfigured,
  safeUploadPath,
  sanitizeCsvCell,
} from './server/security.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

interface AuthenticatedRequest extends express.Request {
  vectraUser?: SessionUser;
  vectraSessionToken?: string;
}

const explainRateBuckets = new Map<string, number[]>();
const authRateBuckets = new Map<string, number[]>();

function checkBucket(
  buckets: Map<string, number[]>,
  ip: string,
  windowMs: number,
  maxReq: number
): boolean {
  const now = Date.now();
  const existing = buckets.get(ip) ?? [];
  const fresh = existing.filter((ts) => now - ts < windowMs);
  if (fresh.length >= maxReq) {
    buckets.set(ip, fresh);
    return true;
  }
  fresh.push(now);
  buckets.set(ip, fresh);
  return false;
}

function clampNumber(raw: unknown, min: number, max: number): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  return Math.min(max, Math.max(min, raw));
}

function canAccessStore(user: SessionUser, storeId: string): boolean {
  if (user.role === 'MANAGER') return true;
  return user.assignedStoreIds.includes(storeId);
}

function asyncHandler(
  fn: (
    req: AuthenticatedRequest,
    res: express.Response,
    next: express.NextFunction
  ) => Promise<void>
): express.RequestHandler {
  return (req, res, next) => {
    void fn(req as AuthenticatedRequest, res, next).catch(next);
  };
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  try {
    const header = req.header('authorization') ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    const rawToken = match[1].trim();
    const liveUser = await pgStore.verifySessionTokenFromDb(rawToken);
    if (!liveUser) {
      res
        .status(401)
        .json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }

    req.vectraUser = liveUser;
    req.vectraSessionToken = rawToken;
    next();
  } catch (err) {
    next(err);
  }
}

function requireManager(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction
): void {
  if (!req.vectraUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.vectraUser.role !== 'MANAGER') {
    res.status(403).json({
      error: 'Manager authorisation required for this action.',
    });
    return;
  }
  next();
}

const VALID_PROBLEM_CATEGORIES: RecoveryProblemCategory[] = [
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

const VALID_STRATEGY_KEYS: StrategyKey[] = [
  'hold',
  'reprice',
  'repair',
  'transfer',
  'repair_transfer',
  'wholesale',
];

const VALID_VEHICLE_CATEGORIES: VehicleCategory[] = [
  'SUV',
  'Sedan',
  'Hatchback',
  'EV Crossover',
  'MPV',
];

const VALID_OP_STATUSES: VehicleOperationalStatus[] = [
  'Available',
  'Reserved',
  'Under Repair',
  'In Transit',
  'Sold',
];

const WEEKDAYS_LIST: WeekdayKey[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function parseCoordinates(raw: unknown): StoreCoordinates | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const lat = Number(obj.lat);
  const lng = Number(obj.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return undefined;
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

function parseOpeningHours(
  raw: unknown
): Record<WeekdayKey, DailyOpeningHours> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out = {} as Record<WeekdayKey, DailyOpeningHours>;
  let hasAny = false;
  for (const day of WEEKDAYS_LIST) {
    const item = obj[day];
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const closed = Boolean(rec.closed);
      const open = sanitizeText(rec.open, 10) || '09:30';
      const close = sanitizeText(rec.close, 10) || '19:30';
      out[day] = { open, close, ...(closed ? { closed: true } : {}) };
      hasAny = true;
    } else {
      out[day] = { open: '09:30', close: '19:30' };
    }
  }
  return hasAny ? out : undefined;
}

async function workspacePayloadFor(user: SessionUser) {
  const allowedStores =
    user.role === 'MANAGER' ? undefined : user.assignedStoreIds;

  const [
    organization,
    fleet,
    branches,
    allBranches,
    countsMap,
    recoveryCases,
    partsInventory,
    employees,
    auditCount,
  ] = await Promise.all([
    pgStore.getOrganization(),
    pgStore.getFleet(allowedStores),
    pgStore.getBranches(allowedStores),
    pgStore.getBranches(),
    pgStore.getStoreInventoryCountsMap(),
    pgStore.getRecoveryCases(allowedStores),
    pgStore.getPartsInventory({ allowedStoreIds: allowedStores }),
    user.role === 'MANAGER' ? pgStore.getEmployees() : Promise.resolve(undefined),
    user.role === 'MANAGER' ? pgStore.getAuditCount() : Promise.resolve(undefined),
  ]);

  const networkBranches = allBranches.map((b) => ({
    ...b,
    inventoryCounts: countsMap.get(b.id) ?? {
      total: 0,
      available: 0,
      reserved: 0,
      underRepair: 0,
      inTransit: 0,
      sold: 0,
    },
  }));

  return {
    user,
    organization,
    fleet,
    branches,
    networkBranches,
    recoveryCases,
    partsInventory,
    ...(user.role === 'MANAGER' ? { employees, auditCount } : {}),
  };
}

let dbInitialized = false;
let dbInitPromise: Promise<boolean> | null = null;
let dbLastError: string | null = null;

async function ensureDatabaseReady(): Promise<boolean> {
  if (dbInitialized) return true;
  if (dbInitPromise) return dbInitPromise;
  dbInitPromise = (async () => {
    try {
      await verifyDatabaseConnection();
      await pgStore.initialize();
      dbInitialized = true;
      dbLastError = null;
      return true;
    } catch (err) {
      dbLastError =
        err instanceof Error ? err.message : 'PostgreSQL database connection failed.';
      console.error('PostgreSQL initialization warning:', dbLastError);
      return false;
    } finally {
      dbInitPromise = null;
    }
  })();
  return dbInitPromise;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      const ok = await ensureDatabaseReady();
      if (ok) {
        try {
          await verifyDatabaseConnection();
          res.json({ status: 'ok', service: 'vectra-analytics', database: 'postgresql' });
          return;
        } catch (err) {
          dbInitialized = false;
          dbLastError =
            err instanceof Error ? err.message : 'PostgreSQL health check failed.';
        }
      }
      res.json({
        status: 'ok',
        service: 'vectra-analytics',
        database: 'unavailable',
        detail: dbLastError ?? 'PostgreSQL database is not connected.',
      });
    })
  );

  // ==================== AUTHENTICATION ====================

  app.get(
    '/api/auth/status',
    asyncHandler(async (_req, res) => {
      const ok = await ensureDatabaseReady();
      if (!ok) {
        res.json({
          needsManagerSetup: true,
          envPasscodeConfigured: isEnvPasscodeConfigured(),
          databaseReady: false,
          databaseError:
            dbLastError ??
            'PostgreSQL database is not connected. Configure DATABASE_URL to enable persistence.',
          organization: {
            id: 'org-valkyrie',
            name: 'Valkyrie Automotive Group',
            region: 'Metro Dealership Network',
          },
        });
        return;
      }

      const [needsManagerSetup, organization] = await Promise.all([
        pgStore.needsManagerSetup(),
        pgStore.getOrganization(),
      ]);
      res.json({
        needsManagerSetup,
        envPasscodeConfigured: isEnvPasscodeConfigured(),
        databaseReady: true,
        organization,
      });
    })
  );

  app.use(
    '/api',
    asyncHandler(async (_req, res, next) => {
      const ok = await ensureDatabaseReady();
      if (!ok) {
        res.status(503).json({
          error:
            'PostgreSQL database is unavailable. Configure DATABASE_URL to connect a PostgreSQL instance.',
        });
        return;
      }
      next();
    })
  );

  app.post(
    '/api/auth/setup-manager',
    asyncHandler(async (req, res) => {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (checkBucket(authRateBuckets, clientIp, 60_000, 20)) {
        res
          .status(429)
          .json({ error: 'Too many authentication attempts. Try again shortly.' });
        return;
      }

      const name = sanitizeText(req.body?.name, 80);
      const email = sanitizeText(req.body?.email, 120);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const organizationName = sanitizeText(req.body?.organizationName, 100);

      if (!name || !email || !email.includes('@')) {
        res.status(400).json({ error: 'Valid manager name and email are required.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Manager password must be at least 8 characters.' });
        return;
      }

      const result = await pgStore.setupInitialManager({
        name,
        email,
        password,
        organizationName,
      });
      if ('error' in result) {
        res.status(409).json({ error: result.error });
        return;
      }

      res.status(201).json({
        token: result.token,
        ...(await workspacePayloadFor(result.user)),
      });
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (checkBucket(authRateBuckets, clientIp, 60_000, 25)) {
        res
          .status(429)
          .json({ error: 'Too many sign-in attempts. Please wait a minute.' });
        return;
      }

      const email = sanitizeText(req.body?.email, 120);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const result = await pgStore.loginUser(email, password);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      res.json({
        token: result.token,
        ...(await workspacePayloadFor(result.user)),
      });
    })
  );

  app.post(
    '/api/auth/accept-invite',
    asyncHandler(async (req, res) => {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (checkBucket(authRateBuckets, clientIp, 60_000, 20)) {
        res.status(429).json({ error: 'Too many invite attempts. Try again shortly.' });
        return;
      }

      const email = sanitizeText(req.body?.email, 120);
      const inviteCode = sanitizeText(req.body?.inviteCode, 32);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!email || !inviteCode) {
        res.status(400).json({ error: 'Email and invite code are required.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }

      const result = await pgStore.acceptInvite({ email, inviteCode, password });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      res.json({
        token: result.token,
        ...(await workspacePayloadFor(result.user)),
      });
    })
  );

  app.post(
    '/api/auth/logout',
    requireAuth,
    asyncHandler(async (req, res) => {
      if (req.vectraSessionToken) {
        await pgStore.revokeSessionToken(req.vectraSessionToken);
      }
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/auth/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await workspacePayloadFor(req.vectraUser!));
    })
  );

  // ==================== SCOPED FLEET & WORKSPACE ====================

  app.get(
    '/api/fleet',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await workspacePayloadFor(req.vectraUser!));
    })
  );

  app.get(
    '/api/vehicles/search',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const q = sanitizeText(req.query.q, 80);
      const allowedStores =
        user.role === 'MANAGER' ? undefined : user.assignedStoreIds;
      const vehicles = await pgStore.searchVehicles(q, allowedStores);
      res.json({ vehicles });
    })
  );

  app.get(
    '/api/vehicles/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const vehicle = await pgStore.getVehicle(req.params.id);
      if (!vehicle) {
        res.status(404).json({ error: 'Vehicle not found.' });
        return;
      }
      if (!canAccessStore(user, vehicle.storeId)) {
        res.status(403).json({
          error: 'Access denied: this vehicle belongs to an unassigned store.',
        });
        return;
      }
      res.json({ vehicle });
    })
  );

  app.post(
    '/api/fleet/reset',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      await pgStore.resetFleet(req.vectraUser!);
      res.json(await workspacePayloadFor(req.vectraUser!));
    })
  );

  // ==================== STORES MANAGEMENT ====================

  app.get(
    '/api/stores',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const allowed = user.role === 'MANAGER' ? undefined : user.assignedStoreIds;
      res.json({ stores: await pgStore.getBranches(allowed) });
    })
  );

  app.get(
    '/api/network/branches',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const [allBranches, countsMap] = await Promise.all([
        pgStore.getBranches(),
        pgStore.getStoreInventoryCountsMap(),
      ]);
      const branches = allBranches.map((b) => ({
        ...b,
        inventoryCounts: countsMap.get(b.id) ?? {
          total: 0,
          available: 0,
          reserved: 0,
          underRepair: 0,
          inTransit: 0,
          sold: 0,
        },
      }));
      res.json({ branches });
    })
  );

  app.get(
    '/api/stores/:id/analytics',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const store = await pgStore.getStoreById(req.params.id);
      if (!store) {
        res.status(404).json({ error: 'Store not found.' });
        return;
      }
      if (!canAccessStore(user, store.id)) {
        res.status(403).json({ error: 'Access denied for this store.' });
        return;
      }
      const [storeVehicles, inventorySummary, fullReport] = await Promise.all([
        pgStore.getFleet([store.id]),
        pgStore.getStoreInventoryCounts(store.id),
        user.role === 'MANAGER'
          ? pgStore.buildManagerReport({ storeId: store.id })
          : Promise.resolve(null),
      ]);
      res.json({
        store,
        vehicles: storeVehicles,
        inventorySummary,
        performance: fullReport?.storePerformance[0] ?? null,
      });
    })
  );

  app.post(
    '/api/stores',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const name = sanitizeText(req.body?.name, 100);
      const city = sanitizeText(req.body?.city, 80);
      const address = sanitizeText(req.body?.address, 180);
      const phone = sanitizeText(req.body?.phone, 40);
      const email = sanitizeText(req.body?.email, 120);
      const managerName = sanitizeText(req.body?.managerName, 80);
      const id = sanitizeText(req.body?.id, 24);
      const coordinates = parseCoordinates(req.body?.coordinates);
      const timezone = sanitizeText(req.body?.timezone, 64) || undefined;
      const openingHours = parseOpeningHours(req.body?.openingHours);

      if (!name || !city || !address) {
        res.status(400).json({ error: 'Store name, city, and address are required.' });
        return;
      }

      const partsRaw = Array.isArray(req.body?.partsInStock)
        ? req.body.partsInStock
            .map((p: unknown) => sanitizeText(p, 80))
            .filter(Boolean)
        : undefined;

      const result = await pgStore.createStore(req.vectraUser!, {
        id: id || undefined,
        name,
        city,
        address,
        phone: phone || '+91 11 4082 5500',
        email: email || 'branch@valkyrieauto.in',
        managerName: managerName || req.vectraUser!.name,
        coordinates,
        timezone,
        openingHours,
        evDemandIndex: clampNumber(Number(req.body?.evDemandIndex), 10, 100),
        suvDemandIndex: clampNumber(Number(req.body?.suvDemandIndex), 10, 100),
        sedanDemandIndex: clampNumber(Number(req.body?.sedanDemandIndex), 10, 100),
        serviceBayUtilization: clampNumber(Number(req.body?.serviceBayUtilization), 10, 100),
        partsInStock: partsRaw,
      });

      if ('error' in result) {
        res.status(400).json({ error: result.error });
        return;
      }

      res
        .status(201)
        .json({ store: result, ...(await workspacePayloadFor(req.vectraUser!)) });
    })
  );

  app.patch(
    '/api/stores/:id',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const updates: Record<string, unknown> = {};
      if (req.body?.name !== undefined) updates.name = sanitizeText(req.body.name, 100);
      if (req.body?.city !== undefined) updates.city = sanitizeText(req.body.city, 80);
      if (req.body?.address !== undefined) {
        updates.address = sanitizeText(req.body.address, 180);
      }
      if (req.body?.phone !== undefined) updates.phone = sanitizeText(req.body.phone, 40);
      if (req.body?.email !== undefined) updates.email = sanitizeText(req.body.email, 120);
      if (req.body?.managerName !== undefined) {
        updates.managerName = sanitizeText(req.body.managerName, 80);
      }
      if (req.body?.coordinates !== undefined) {
        updates.coordinates = parseCoordinates(req.body.coordinates);
      }
      if (req.body?.timezone !== undefined) {
        updates.timezone = sanitizeText(req.body.timezone, 64) || undefined;
      }
      if (req.body?.openingHours !== undefined) {
        updates.openingHours = parseOpeningHours(req.body.openingHours);
      }
      if (req.body?.evDemandIndex !== undefined) {
        updates.evDemandIndex = clampNumber(Number(req.body.evDemandIndex), 10, 100);
      }
      if (req.body?.suvDemandIndex !== undefined) {
        updates.suvDemandIndex = clampNumber(Number(req.body.suvDemandIndex), 10, 100);
      }
      if (req.body?.sedanDemandIndex !== undefined) {
        updates.sedanDemandIndex = clampNumber(Number(req.body.sedanDemandIndex), 10, 100);
      }
      if (req.body?.serviceBayUtilization !== undefined) {
        updates.serviceBayUtilization = clampNumber(
          Number(req.body.serviceBayUtilization),
          10,
          100
        );
      }
      if (Array.isArray(req.body?.partsInStock)) {
        updates.partsInStock = req.body.partsInStock
          .map((p: unknown) => sanitizeText(p, 80))
          .filter(Boolean);
      }

      const result = await pgStore.updateStore(req.vectraUser!, req.params.id, updates);
      if ('error' in result) {
        res.status(404).json({ error: result.error });
        return;
      }
      res.json({ store: result, ...(await workspacePayloadFor(req.vectraUser!)) });
    })
  );

  app.post(
    '/api/stores/:id/status',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const status = req.body?.status === 'Inactive' ? 'Inactive' : 'Active';
      const result = await pgStore.setStoreStatus(req.vectraUser!, req.params.id, status);
      if ('error' in result) {
        res.status(404).json({ error: result.error });
        return;
      }
      res.json({ store: result, ...(await workspacePayloadFor(req.vectraUser!)) });
    })
  );

  // ==================== EMPLOYEES MANAGEMENT ====================

  app.get(
    '/api/employees',
    requireAuth,
    requireManager,
    asyncHandler(async (_req, res) => {
      res.json({ employees: await pgStore.getEmployees() });
    })
  );

  app.post(
    '/api/employees',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const name = sanitizeText(req.body?.name, 80);
      const email = sanitizeText(req.body?.email, 120);
      const role: UserRole = req.body?.role === 'MANAGER' ? 'MANAGER' : 'EMPLOYEE';
      const assignedStoreIds = Array.isArray(req.body?.assignedStoreIds)
        ? req.body.assignedStoreIds
            .map((id: unknown) => sanitizeText(id, 32))
            .filter(Boolean)
        : [];
      const password =
        typeof req.body?.password === 'string' && req.body.password.length > 0
          ? req.body.password
          : undefined;
      const phone = sanitizeText(req.body?.phone, 40) || undefined;
      const jobTitle = sanitizeText(req.body?.jobTitle, 80) || undefined;

      if (!name || !email || !email.includes('@')) {
        res.status(400).json({ error: 'Valid employee name and email are required.' });
        return;
      }
      if (role === 'EMPLOYEE' && assignedStoreIds.length === 0) {
        res
          .status(400)
          .json({ error: 'Assign at least one store to an Employee account.' });
        return;
      }
      if (password !== undefined && password.length < 8) {
        res
          .status(400)
          .json({ error: 'Password must be at least 8 characters if set directly.' });
        return;
      }

      const result = await pgStore.createEmployee(req.vectraUser!, {
        name,
        email,
        role,
        assignedStoreIds,
        password,
        phone,
        jobTitle,
      });
      if ('error' in result) {
        res.status(400).json({ error: result.error });
        return;
      }

      res.status(201).json({
        employee: result.employee,
        inviteCode: result.inviteCode,
        ...(await workspacePayloadFor(req.vectraUser!)),
      });
    })
  );

  app.patch(
    '/api/employees/:id',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const role =
        req.body?.role === 'MANAGER'
          ? 'MANAGER'
          : req.body?.role === 'EMPLOYEE'
            ? 'EMPLOYEE'
            : undefined;
      const assignedStoreIds = Array.isArray(req.body?.assignedStoreIds)
        ? req.body.assignedStoreIds
            .map((id: unknown) => sanitizeText(id, 32))
            .filter(Boolean)
        : undefined;
      const newPassword =
        typeof req.body?.newPassword === 'string' && req.body.newPassword.length > 0
          ? req.body.newPassword
          : undefined;
      if (newPassword && newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters.' });
        return;
      }

      const result = await pgStore.updateEmployee(req.vectraUser!, req.params.id, {
        name: req.body?.name !== undefined ? sanitizeText(req.body.name, 80) : undefined,
        role,
        assignedStoreIds,
        phone:
          req.body?.phone !== undefined ? sanitizeText(req.body.phone, 40) : undefined,
        jobTitle:
          req.body?.jobTitle !== undefined
            ? sanitizeText(req.body.jobTitle, 80)
            : undefined,
        newPassword,
      });

      if ('error' in result) {
        res.status(404).json({ error: result.error });
        return;
      }
      res.json({
        employee: result,
        ...(await workspacePayloadFor(req.vectraUser!)),
      });
    })
  );

  app.post(
    '/api/employees/:id/status',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const status = req.body?.status === 'Deactivated' ? 'Deactivated' : 'Active';
      const result = await pgStore.setEmployeeStatus(
        req.vectraUser!,
        req.params.id,
        status
      );
      if ('error' in result) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({
        employee: result,
        ...(await workspacePayloadFor(req.vectraUser!)),
      });
    })
  );

  app.post(
    '/api/employees/:id/invite',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const result = await pgStore.regenerateInvite(req.vectraUser!, req.params.id);
      if ('error' in result) {
        res.status(404).json({ error: result.error });
        return;
      }
      res.json({
        employee: result.employee,
        inviteCode: result.inviteCode,
        ...(await workspacePayloadFor(req.vectraUser!)),
      });
    })
  );

  // ==================== VEHICLES & CSV IMPORT & UPLOADS ====================

  app.post(
    '/api/vehicles',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const id = sanitizeText(req.body?.id, 24);
      const vin = sanitizeText(req.body?.vin, 32);
      const registrationNumber =
        sanitizeText(req.body?.registrationNumber, 24) || undefined;
      const make = sanitizeText(req.body?.make, 60) || undefined;
      const modelName = sanitizeText(req.body?.modelName, 100);
      const variant = sanitizeText(req.body?.variant, 80) || undefined;
      const trim = sanitizeText(req.body?.trim, 80) || variant || 'Standard Trim';
      const storeId = sanitizeText(req.body?.storeId, 32);
      const pt = req.body?.powertrain;
      const powertrain: PowertrainType = pt === 'EV' || pt === 'Hybrid' ? pt : 'ICE';
      const vehicleCategory = VALID_VEHICLE_CATEGORIES.includes(
        req.body?.vehicleCategory
      )
        ? (req.body.vehicleCategory as VehicleCategory)
        : undefined;
      const operationalStatus = VALID_OP_STATUSES.includes(req.body?.operationalStatus)
        ? (req.body.operationalStatus as VehicleOperationalStatus)
        : undefined;

      if (!id || !vin || !modelName || !storeId) {
        res.status(400).json({
          error: 'Vehicle ID, VIN, model name, and store assignment are required.',
        });
        return;
      }

      if (!canAccessStore(user, storeId)) {
        res.status(403).json({
          error: 'Access denied: employees may only add vehicles to their assigned stores.',
        });
        return;
      }

      const year = clampNumber(Number(req.body?.year), 2010, 2027) ?? 2024;
      const daysInInventory =
        clampNumber(Number(req.body?.daysInInventory), 0, 500) ?? 30;
      const listPrice =
        clampNumber(Number(req.body?.listPrice), 1000, 1000000) ?? 20000;
      const marketBenchmarkPrice =
        clampNumber(Number(req.body?.marketBenchmarkPrice), 1000, 1000000) ?? listPrice;
      const dailyHoldingCost =
        clampNumber(Number(req.body?.dailyHoldingCost), 15, 500) ?? 75;
      const acquisitionCost =
        req.body?.acquisitionCost !== undefined
          ? clampNumber(Number(req.body.acquisitionCost), 1000, 1000000)
          : undefined;
      const acquisitionDate = sanitizeText(req.body?.acquisitionDate, 16) || undefined;
      const inventoryDate = sanitizeText(req.body?.inventoryDate, 16) || undefined;
      const vehicleCondition = sanitizeText(req.body?.vehicleCondition, 240) || undefined;
      const odometerKm =
        req.body?.odometerKm !== undefined
          ? clampNumber(Number(req.body.odometerKm), 0, 500000)
          : undefined;
      const assignedEmployeeId =
        user.role === 'MANAGER'
          ? sanitizeText(req.body?.assignedEmployeeId, 64) || undefined
          : user.id;

      const result = await pgStore.createVehicle(user, {
        id,
        vin,
        registrationNumber,
        make,
        modelName,
        variant,
        trim,
        year,
        powertrain,
        vehicleCategory,
        storeId,
        acquisitionDate,
        inventoryDate,
        acquisitionCost,
        vehicleCondition,
        operationalStatus,
        daysInInventory,
        listPrice,
        marketBenchmarkPrice,
        dailyHoldingCost,
        odometerKm,
        assignedEmployeeId,
      });

      if ('error' in result) {
        res.status(400).json({ error: result.error });
        return;
      }

      res
        .status(201)
        .json({ vehicle: result, ...(await workspacePayloadFor(user)) });
    })
  );

  app.patch(
    '/api/vehicles/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const existing = await pgStore.getVehicle(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Vehicle not found.' });
        return;
      }
      if (!canAccessStore(user, existing.storeId)) {
        res.status(403).json({
          error: 'Access denied: vehicle belongs to an unassigned store.',
        });
        return;
      }

      const updates: Record<string, unknown> = {};
      if (req.body?.registrationNumber !== undefined) {
        updates.registrationNumber = sanitizeText(req.body.registrationNumber, 24);
      }
      if (req.body?.make !== undefined) updates.make = sanitizeText(req.body.make, 60);
      if (req.body?.modelName !== undefined) {
        updates.modelName = sanitizeText(req.body.modelName, 100);
      }
      if (req.body?.variant !== undefined) {
        updates.variant = sanitizeText(req.body.variant, 80);
      }
      if (req.body?.trim !== undefined) updates.trim = sanitizeText(req.body.trim, 80);
      if (req.body?.storeId !== undefined) {
        const nextStoreId = sanitizeText(req.body.storeId, 32);
        if (!canAccessStore(user, nextStoreId)) {
          res.status(403).json({
            error: 'Access denied: cannot move vehicle to an unassigned store.',
          });
          return;
        }
        updates.storeId = nextStoreId;
      }
      if (VALID_VEHICLE_CATEGORIES.includes(req.body?.vehicleCategory)) {
        updates.vehicleCategory = req.body.vehicleCategory;
      }
      if (VALID_OP_STATUSES.includes(req.body?.operationalStatus)) {
        updates.operationalStatus = req.body.operationalStatus;
      }
      if (req.body?.acquisitionDate !== undefined) {
        updates.acquisitionDate = sanitizeText(req.body.acquisitionDate, 16);
      }
      if (req.body?.inventoryDate !== undefined) {
        updates.inventoryDate = sanitizeText(req.body.inventoryDate, 16);
      }
      if (req.body?.acquisitionCost !== undefined) {
        updates.acquisitionCost = clampNumber(
          Number(req.body.acquisitionCost),
          1000,
          1000000
        );
      }
      if (req.body?.vehicleCondition !== undefined) {
        updates.vehicleCondition = sanitizeText(req.body.vehicleCondition, 240);
      }
      if (req.body?.year !== undefined) {
        updates.year = clampNumber(Number(req.body.year), 2010, 2027);
      }
      if (req.body?.daysInInventory !== undefined) {
        updates.daysInInventory = clampNumber(Number(req.body.daysInInventory), 0, 500);
      }
      if (req.body?.listPrice !== undefined) {
        updates.listPrice = clampNumber(Number(req.body.listPrice), 1000, 1000000);
      }
      if (req.body?.marketBenchmarkPrice !== undefined) {
        updates.marketBenchmarkPrice = clampNumber(
          Number(req.body.marketBenchmarkPrice),
          1000,
          1000000
        );
      }
      if (req.body?.dailyHoldingCost !== undefined) {
        updates.dailyHoldingCost = clampNumber(Number(req.body.dailyHoldingCost), 15, 500);
      }
      if (user.role === 'MANAGER' && req.body?.assignedEmployeeId !== undefined) {
        updates.assignedEmployeeId = sanitizeText(req.body.assignedEmployeeId, 64);
      }

      const result = await pgStore.updateVehicle(user, req.params.id, updates);
      if ('error' in result) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ vehicle: result, ...(await workspacePayloadFor(user)) });
    })
  );

  app.post(
    '/api/vehicles/import',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const rows = req.body?.rows;
      if (!Array.isArray(rows) || rows.length === 0 || rows.length > 200) {
        res
          .status(400)
          .json({ error: 'Provide between 1 and 200 validated vehicle rows.' });
        return;
      }

      const sanitized = rows.map((r: Record<string, unknown>) => ({
        id: sanitizeText(r?.id, 24),
        vin: sanitizeText(r?.vin, 32),
        modelName: sanitizeText(r?.modelName, 100),
        trim: sanitizeText(r?.trim, 80) || 'Standard Trim',
        year: clampNumber(Number(r?.year), 2010, 2027) ?? 2024,
        powertrain: (r?.powertrain === 'EV' || r?.powertrain === 'Hybrid'
          ? r.powertrain
          : 'ICE') as PowertrainType,
        storeId: sanitizeText(r?.storeId, 32),
        daysInInventory: clampNumber(Number(r?.daysInInventory), 0, 500) ?? 30,
        listPrice: clampNumber(Number(r?.listPrice), 1000, 1000000) ?? 20000,
        marketBenchmarkPrice:
          clampNumber(Number(r?.marketBenchmarkPrice), 1000, 1000000) ?? 19500,
        dailyHoldingCost: clampNumber(Number(r?.dailyHoldingCost), 15, 500) ?? 75,
      }));

      const outcome = await pgStore.importVehiclesBatch(req.vectraUser!, sanitized);
      res.status(201).json({
        importedCount: outcome.importedCount,
        skipped: outcome.skipped,
        ...(await workspacePayloadFor(req.vectraUser!)),
      });
    })
  );

  app.post(
    '/api/vehicles/:id/files',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const vehicle = await pgStore.getVehicle(req.params.id);
      if (!vehicle) {
        res.status(404).json({ error: 'Vehicle not found.' });
        return;
      }
      if (!canAccessStore(user, vehicle.storeId)) {
        res.status(403).json({ error: 'Access denied for this store vehicle.' });
        return;
      }

      const originalName = sanitizeText(req.body?.name, 120);
      const mimeType = sanitizeText(req.body?.mimeType, 80);
      const base64Data =
        typeof req.body?.base64Data === 'string' ? req.body.base64Data : '';
      const isImage = Boolean(req.body?.isImage);
      const allowedCats: VehicleDocument['category'][] = [
        'Inspection',
        'Battery SoH',
        'Service',
        'Title',
        'Other',
      ];
      const category = allowedCats.includes(req.body?.category)
        ? req.body.category
        : 'Inspection';

      if (!originalName || !mimeType || !base64Data) {
        res
          .status(400)
          .json({ error: 'File name, mime type, and content are required.' });
        return;
      }

      const result = await pgStore.saveVehicleFile(user, vehicle.id, {
        originalName,
        mimeType,
        base64Data,
        category,
        isImage,
      });
      if ('error' in result) {
        res.status(400).json({ error: result.error });
        return;
      }

      res.status(201).json({
        vehicle: result.vehicle,
        document: result.document,
        ...(await workspacePayloadFor(user)),
      });
    })
  );

  app.get(
    '/api/files/:fileId',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const meta = await pgStore.getFileMeta(req.params.fileId);
      if (!meta || meta.organizationId !== user.organizationId) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      if (!canAccessStore(user, meta.storeId)) {
        res.status(403).json({ error: 'Access denied for this store file.' });
        return;
      }

      const resolved = safeUploadPath(UPLOADS_DIR, meta.storageName);
      if (!resolved || !fs.existsSync(resolved)) {
        res.status(404).json({ error: 'File binary unavailable.' });
        return;
      }

      res.setHeader('Content-Type', meta.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (!meta.isImage) {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${meta.originalName.replace(/"/g, '')}"`
        );
      }
      res.sendFile(resolved);
    })
  );

  // ==================== RECOVERY ACTIONS & WORKFLOWS ====================

  app.post(
    '/api/fleet/:id/reverify',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const existing = await pgStore.getVehicle(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Vehicle case not found.' });
        return;
      }
      if (!canAccessStore(user, existing.storeId)) {
        res
          .status(403)
          .json({ error: 'Access denied: vehicle belongs to another store.' });
        return;
      }

      const updated = await pgStore.reverifyDiagnostic(req.params.id, user);
      res.json({ vehicle: updated, ...(await workspacePayloadFor(user)) });
    })
  );

  app.post(
    '/api/fleet/:id/destination',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const storeId = sanitizeText(req.body?.storeId, 32);
      if (!storeId) {
        res.status(400).json({ error: 'Valid destination storeId is required.' });
        return;
      }
      const updated = await pgStore.selectDestination(
        req.params.id,
        storeId,
        req.vectraUser!
      );
      if (!updated) {
        res.status(404).json({
          error: 'Vehicle case or candidate destination branch not found.',
        });
        return;
      }
      res.json({
        vehicle: updated,
        ...(await workspacePayloadFor(req.vectraUser!)),
      });
    })
  );

  app.post(
    '/api/fleet/:id/approve',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const updated = await pgStore.approveCase(req.params.id, req.vectraUser!);
      if (!updated) {
        res.status(404).json({ error: 'Vehicle case not found.' });
        return;
      }
      res.json({
        vehicle: updated,
        ...(await workspacePayloadFor(req.vectraUser!)),
      });
    })
  );

  app.post(
    '/api/fleet/:id/reject',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const reason = sanitizeText(req.body?.reason, 400);
      if (!reason) {
        res.status(400).json({ error: 'Rejection rationale is required.' });
        return;
      }
      const updated = await pgStore.rejectCase(
        req.params.id,
        reason,
        req.vectraUser!
      );
      if (!updated) {
        res.status(404).json({ error: 'Vehicle case not found.' });
        return;
      }
      res.json({
        vehicle: updated,
        ...(await workspacePayloadFor(req.vectraUser!)),
      });
    })
  );

  app.post(
    '/api/fleet/:id/tasks/:taskId/toggle',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const existing = await pgStore.getVehicle(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Vehicle case not found.' });
        return;
      }
      if (!canAccessStore(user, existing.storeId)) {
        res
          .status(403)
          .json({ error: 'Access denied: vehicle belongs to another store.' });
        return;
      }

      const validStatuses: RecoveryTask['status'][] = [
        'Pending',
        'In Progress',
        'Completed',
      ];
      if (
        req.body?.status !== undefined &&
        !validStatuses.includes(req.body.status)
      ) {
        res.status(400).json({
          error: 'Invalid task status. Allowed: Pending, In Progress, Completed.',
        });
        return;
      }
      const requestedStatus = validStatuses.includes(req.body?.status)
        ? (req.body.status as RecoveryTask['status'])
        : undefined;
      const completionNotes =
        req.body?.completionNotes !== undefined
          ? sanitizeText(req.body.completionNotes, 300)
          : undefined;
      const evidenceDocId =
        req.body?.evidenceDocId !== undefined
          ? sanitizeText(req.body.evidenceDocId, 64)
          : undefined;

      const updated = await pgStore.toggleTask(req.params.id, req.params.taskId, user, {
        status: requestedStatus,
        completionNotes,
        evidenceDocId,
      });
      if (!updated) {
        res.status(404).json({ error: 'Task not found.' });
        return;
      }
      res.json({ vehicle: updated, ...(await workspacePayloadFor(user)) });
    })
  );

  app.post(
    '/api/fleet/:id/tasks',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const existing = await pgStore.getVehicle(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Vehicle case not found.' });
        return;
      }
      if (!canAccessStore(user, existing.storeId)) {
        res
          .status(403)
          .json({ error: 'Access denied: vehicle belongs to another store.' });
        return;
      }

      const title = sanitizeText(req.body?.title, 160);
      const owner = sanitizeText(req.body?.owner, 80) || user.name;
      const store = sanitizeText(req.body?.store, 80) || existing.storeName;
      const assignedEmployeeId =
        user.role === 'MANAGER'
          ? sanitizeText(req.body?.assignedEmployeeId, 64) || undefined
          : user.id;
      const rawDue = Number(req.body?.dueDay);
      const dueDay = Number.isFinite(rawDue)
        ? Math.min(60, Math.max(1, Math.round(rawDue)))
        : 3;

      if (!title) {
        res.status(400).json({ error: 'Task title is required.' });
        return;
      }

      const updated = await pgStore.addTask(
        req.params.id,
        { title, owner, store, dueDay, assignedEmployeeId },
        user
      );
      res.json({ vehicle: updated, ...(await workspacePayloadFor(user)) });
    })
  );

  app.post(
    '/api/fleet/:id/reassess',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const updated = await pgStore.reassessCase(req.params.id, req.vectraUser!);
      if (!updated) {
        res.status(404).json({ error: 'Vehicle case not found.' });
        return;
      }
      res.json({
        vehicle: updated,
        ...(await workspacePayloadFor(req.vectraUser!)),
      });
    })
  );

  // ==================== PARTS INVENTORY & DISCOVERY ====================

  app.get(
    '/api/parts',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const q = sanitizeText(req.query.q, 80);
      const storeId = sanitizeText(req.query.storeId, 32);
      const category = sanitizeText(req.query.category, 60);
      const mode = sanitizeText(req.query.mode, 24);

      if (
        storeId &&
        storeId !== 'ALL' &&
        storeId !== 'SUPPLIER-DEMO' &&
        !canAccessStore(user, storeId)
      ) {
        res.status(403).json({
          error:
            'Access denied: cannot inspect stock records for an unassigned store.',
        });
        return;
      }

      if (mode === 'discover') {
        res.json({ parts: await pgStore.discoverPartsForRecovery(q) });
        return;
      }

      const allowedStores =
        user.role === 'MANAGER' ? undefined : user.assignedStoreIds;
      res.json({
        parts: await pgStore.getPartsInventory({
          allowedStoreIds: allowedStores,
          storeId: storeId || undefined,
          query: q || undefined,
          category: category || undefined,
        }),
      });
    })
  );

  app.post(
    '/api/parts',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const storeId = sanitizeText(req.body?.storeId, 32);
      const partCode = sanitizeText(req.body?.partCode, 32);
      const partName = sanitizeText(req.body?.partName, 120);
      const category = sanitizeText(req.body?.category, 60) || 'General Service';
      const quantity = clampNumber(Number(req.body?.quantity), 0, 500) ?? 1;
      const unitPrice = clampNumber(Number(req.body?.unitPrice), 100, 500000) ?? 4500;
      const leadTimeDays = clampNumber(Number(req.body?.leadTimeDays), 0, 60) ?? 0;
      const compatibleCategories = Array.isArray(req.body?.compatibleCategories)
        ? req.body.compatibleCategories.filter((c: unknown) =>
            VALID_VEHICLE_CATEGORIES.includes(c as VehicleCategory)
          )
        : (['SUV', 'Sedan', 'Hatchback', 'EV Crossover'] as VehicleCategory[]);

      if (!storeId || !partCode || !partName) {
        res
          .status(400)
          .json({ error: 'Store ID, part code, and part name are required.' });
        return;
      }
      if (!canAccessStore(user, storeId)) {
        res.status(403).json({
          error: 'Access denied: employees may only add parts to assigned stores.',
        });
        return;
      }

      const result = await pgStore.createPartInventoryItem(user, {
        storeId,
        partCode,
        partName,
        category,
        compatibleCategories,
        quantity,
        unitPrice,
        leadTimeDays,
      });
      if ('error' in result) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.status(201).json({ part: result, ...(await workspacePayloadFor(user)) });
    })
  );

  // ==================== RECOVERY CASES WORKFLOW ====================

  app.get(
    '/api/recovery-cases',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const allowedStores =
        user.role === 'MANAGER' ? undefined : user.assignedStoreIds;
      res.json({
        recoveryCases: await pgStore.getRecoveryCases(allowedStores),
      });
    })
  );

  app.post(
    '/api/recovery-cases',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const vehicleId = sanitizeText(req.body?.vehicleId, 24);
      const problemCategory = VALID_PROBLEM_CATEGORIES.includes(
        req.body?.problemCategory
      )
        ? (req.body.problemCategory as RecoveryProblemCategory)
        : 'Slow-Moving / Over-Aged Inventory';
      const description = sanitizeText(req.body?.description, 600);
      const interventionReason = sanitizeText(req.body?.interventionReason, 400);
      const observations = sanitizeText(req.body?.observations, 600);

      if (!vehicleId || !description) {
        res
          .status(400)
          .json({ error: 'Vehicle ID and case description are required.' });
        return;
      }

      const vehicle = await pgStore.getVehicle(vehicleId);
      if (!vehicle) {
        res.status(404).json({ error: 'Vehicle not found.' });
        return;
      }
      if (!canAccessStore(user, vehicle.storeId)) {
        res.status(403).json({
          error:
            'Access denied: cannot open a recovery case for an unassigned store.',
        });
        return;
      }

      const rawInsp = req.body?.inspection as Record<string, unknown> | undefined;
      const inspection = rawInsp
        ? {
            exteriorCondition:
              sanitizeText(rawInsp.exteriorCondition, 200) || 'Checked',
            interiorCondition:
              sanitizeText(rawInsp.interiorCondition, 200) || 'Checked',
            mechanicalCondition:
              sanitizeText(rawInsp.mechanicalCondition, 200) || 'Checked',
            electricalCondition:
              sanitizeText(rawInsp.electricalCondition, 200) || 'Checked',
            batteryCondition:
              sanitizeText(rawInsp.batteryCondition, 200) || undefined,
            tyreCondition: sanitizeText(rawInsp.tyreCondition, 200) || 'Checked',
            documentationStatus:
              sanitizeText(rawInsp.documentationStatus, 200) || 'Verified',
            faults: sanitizeText(rawInsp.faults, 400),
            requiredRepairs: sanitizeText(rawInsp.requiredRepairs, 400),
            missingParts: sanitizeText(rawInsp.missingParts, 300),
            estimatedRepairCost:
              clampNumber(Number(rawInsp.estimatedRepairCost), 0, 500000) ?? 0,
            estimatedRepairDays:
              clampNumber(Number(rawInsp.estimatedRepairDays), 0, 60) ?? 0,
            pricingDemandNotes: sanitizeText(rawInsp.pricingDemandNotes, 400),
            ageingReasons: sanitizeText(rawInsp.ageingReasons, 400),
            blockerTags: Array.isArray(rawInsp.blockerTags)
              ? rawInsp.blockerTags
                  .map((t) => sanitizeText(t, 60))
                  .filter(Boolean)
              : [],
          }
        : undefined;

      const selectedStrategyKey = VALID_STRATEGY_KEYS.includes(
        req.body?.selectedStrategyKey
      )
        ? (req.body.selectedStrategyKey as StrategyKey)
        : undefined;

      const result = await pgStore.createRecoveryCase(user, {
        vehicleId,
        problemCategory,
        description,
        interventionReason: interventionReason || description,
        observations: observations || 'Initial branch inspection logged.',
        evidenceDocIds: Array.isArray(req.body?.evidenceDocIds)
          ? req.body.evidenceDocIds
              .map((d: unknown) => sanitizeText(d, 64))
              .filter(Boolean)
          : [],
        inspection,
        selectedStrategyKey,
        selectedDestinationStoreId:
          sanitizeText(req.body?.selectedDestinationStoreId, 32) || undefined,
        selectedPartsSourceId:
          sanitizeText(req.body?.selectedPartsSourceId, 64) || undefined,
        partsPlanNote: sanitizeText(req.body?.partsPlanNote, 300) || undefined,
        estimatedCost:
          req.body?.estimatedCost !== undefined
            ? clampNumber(Number(req.body.estimatedCost), 0, 500000)
            : undefined,
        estimatedTimelineDays:
          req.body?.estimatedTimelineDays !== undefined
            ? clampNumber(Number(req.body.estimatedTimelineDays), 1, 180)
            : undefined,
        strategyRationale:
          sanitizeText(req.body?.strategyRationale, 500) || undefined,
        submitImmediately:
          user.role !== 'MANAGER' && Boolean(req.body?.submitImmediately),
      });

      if ('error' in result) {
        res.status(400).json({ error: result.error });
        return;
      }

      let finalCase = result;
      if (user.role === 'MANAGER' && req.body?.approveImmediately === true) {
        const approved = await pgStore.reviewRecoveryCase(user, result.id, {
          decision: 'Approved',
          reason: 'Directly authorised by Manager in Recovery Workspace.',
        });
        if (!('error' in approved)) {
          finalCase = approved.recoveryCase;
        }
      }

      res
        .status(201)
        .json({ recoveryCase: finalCase, ...(await workspacePayloadFor(user)) });
    })
  );

  app.patch(
    '/api/recovery-cases/:caseId',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const existing = await pgStore.getRecoveryCaseById(req.params.caseId);
      if (!existing) {
        res.status(404).json({ error: 'Recovery case not found.' });
        return;
      }
      if (!canAccessStore(user, existing.originatingStoreId)) {
        res
          .status(403)
          .json({ error: 'Access denied for this store recovery case.' });
        return;
      }

      const rawInsp = req.body?.inspection as Record<string, unknown> | undefined;
      const inspection = rawInsp
        ? {
            exteriorCondition:
              sanitizeText(rawInsp.exteriorCondition, 200) || 'Checked',
            interiorCondition:
              sanitizeText(rawInsp.interiorCondition, 200) || 'Checked',
            mechanicalCondition:
              sanitizeText(rawInsp.mechanicalCondition, 200) || 'Checked',
            electricalCondition:
              sanitizeText(rawInsp.electricalCondition, 200) || 'Checked',
            batteryCondition:
              sanitizeText(rawInsp.batteryCondition, 200) || undefined,
            tyreCondition: sanitizeText(rawInsp.tyreCondition, 200) || 'Checked',
            documentationStatus:
              sanitizeText(rawInsp.documentationStatus, 200) || 'Verified',
            faults: sanitizeText(rawInsp.faults, 400),
            requiredRepairs: sanitizeText(rawInsp.requiredRepairs, 400),
            missingParts: sanitizeText(rawInsp.missingParts, 300),
            estimatedRepairCost:
              clampNumber(Number(rawInsp.estimatedRepairCost), 0, 500000) ?? 0,
            estimatedRepairDays:
              clampNumber(Number(rawInsp.estimatedRepairDays), 0, 60) ?? 0,
            pricingDemandNotes: sanitizeText(rawInsp.pricingDemandNotes, 400),
            ageingReasons: sanitizeText(rawInsp.ageingReasons, 400),
            blockerTags: Array.isArray(rawInsp.blockerTags)
              ? rawInsp.blockerTags
                  .map((t) => sanitizeText(t, 60))
                  .filter(Boolean)
              : [],
          }
        : undefined;

      const result = await pgStore.updateRecoveryCase(user, req.params.caseId, {
        problemCategory: VALID_PROBLEM_CATEGORIES.includes(
          req.body?.problemCategory
        )
          ? (req.body.problemCategory as RecoveryProblemCategory)
          : undefined,
        description:
          req.body?.description !== undefined
            ? sanitizeText(req.body.description, 600)
            : undefined,
        interventionReason:
          req.body?.interventionReason !== undefined
            ? sanitizeText(req.body.interventionReason, 400)
            : undefined,
        observations:
          req.body?.observations !== undefined
            ? sanitizeText(req.body.observations, 600)
            : undefined,
        evidenceDocIds: Array.isArray(req.body?.evidenceDocIds)
          ? req.body.evidenceDocIds
              .map((d: unknown) => sanitizeText(d, 64))
              .filter(Boolean)
          : undefined,
        inspection,
        selectedStrategyKey: VALID_STRATEGY_KEYS.includes(
          req.body?.selectedStrategyKey
        )
          ? (req.body.selectedStrategyKey as StrategyKey)
          : undefined,
        selectedDestinationStoreId:
          req.body?.selectedDestinationStoreId !== undefined
            ? sanitizeText(req.body.selectedDestinationStoreId, 32)
            : undefined,
        selectedPartsSourceId:
          req.body?.selectedPartsSourceId !== undefined
            ? sanitizeText(req.body.selectedPartsSourceId, 64)
            : undefined,
        partsPlanNote:
          req.body?.partsPlanNote !== undefined
            ? sanitizeText(req.body.partsPlanNote, 300)
            : undefined,
        estimatedCost:
          req.body?.estimatedCost !== undefined
            ? clampNumber(Number(req.body.estimatedCost), 0, 500000)
            : undefined,
        estimatedTimelineDays:
          req.body?.estimatedTimelineDays !== undefined
            ? clampNumber(Number(req.body.estimatedTimelineDays), 1, 180)
            : undefined,
        strategyRationale:
          req.body?.strategyRationale !== undefined
            ? sanitizeText(req.body.strategyRationale, 500)
            : undefined,
      });

      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      res.json({
        recoveryCase: result.recoveryCase,
        ...(await workspacePayloadFor(user)),
      });
    })
  );

  app.post(
    '/api/recovery-cases/:caseId/submit',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      if (user.role === 'MANAGER') {
        res.status(403).json({
          error:
            'Managers review and approve recovery cases directly rather than submitting drafts for manager review.',
        });
        return;
      }
      const existing = await pgStore.getRecoveryCaseById(req.params.caseId);
      if (!existing) {
        res.status(404).json({ error: 'Recovery case not found.' });
        return;
      }
      if (!canAccessStore(user, existing.originatingStoreId)) {
        res
          .status(403)
          .json({ error: 'Access denied for this store recovery case.' });
        return;
      }

      const result = await pgStore.submitRecoveryCase(user, req.params.caseId, {
        selectedStrategyKey: VALID_STRATEGY_KEYS.includes(
          req.body?.selectedStrategyKey
        )
          ? (req.body.selectedStrategyKey as StrategyKey)
          : undefined,
        selectedDestinationStoreId:
          req.body?.selectedDestinationStoreId !== undefined
            ? sanitizeText(req.body.selectedDestinationStoreId, 32)
            : undefined,
        selectedPartsSourceId:
          req.body?.selectedPartsSourceId !== undefined
            ? sanitizeText(req.body.selectedPartsSourceId, 64)
            : undefined,
        partsPlanNote:
          req.body?.partsPlanNote !== undefined
            ? sanitizeText(req.body.partsPlanNote, 300)
            : undefined,
        strategyRationale:
          req.body?.strategyRationale !== undefined
            ? sanitizeText(req.body.strategyRationale, 500)
            : undefined,
      });

      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({
        recoveryCase: result.recoveryCase,
        ...(await workspacePayloadFor(user)),
      });
    })
  );

  app.post(
    '/api/recovery-cases/:caseId/review',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const validDecisions = [
        'Under Manager Review',
        'Approved',
        'Rejected',
        'Revision Requested',
      ] as const;
      const decision = validDecisions.includes(req.body?.decision)
        ? (req.body.decision as (typeof validDecisions)[number])
        : null;
      if (!decision) {
        res
          .status(400)
          .json({ error: 'Valid manager review decision is required.' });
        return;
      }

      const reason = sanitizeText(req.body?.reason, 400);
      const result = await pgStore.reviewRecoveryCase(
        req.vectraUser!,
        req.params.caseId,
        { decision, reason }
      );

      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({
        recoveryCase: result.recoveryCase,
        vehicle: result.vehicle,
        ...(await workspacePayloadFor(req.vectraUser!)),
      });
    })
  );

  app.post(
    '/api/recovery-cases/:caseId/execute',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const existing = await pgStore.getRecoveryCaseById(req.params.caseId);
      if (!existing) {
        res.status(404).json({ error: 'Recovery case not found.' });
        return;
      }
      if (!canAccessStore(user, existing.originatingStoreId)) {
        res
          .status(403)
          .json({ error: 'Access denied for this store recovery case.' });
        return;
      }

      const stage =
        req.body?.stage === 'Completed' ? 'Completed' : 'Execution in Progress';
      const note = sanitizeText(req.body?.note, 400);
      if (!note) {
        res.status(400).json({ error: 'Execution update note is required.' });
        return;
      }

      const result = await pgStore.logRecoveryExecution(user, req.params.caseId, {
        stage,
        note,
        evidenceDocIds: Array.isArray(req.body?.evidenceDocIds)
          ? req.body.evidenceDocIds
              .map((d: unknown) => sanitizeText(d, 64))
              .filter(Boolean)
          : undefined,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({
        recoveryCase: result.recoveryCase,
        vehicle: result.vehicle,
        ...(await workspacePayloadFor(user)),
      });
    })
  );

  app.post(
    '/api/recovery-cases/:caseId/outcome',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const actualSaleProceeds = Number(req.body?.actualSaleProceeds);
      const actualTotalCost = Number(req.body?.actualTotalCost);
      const daysToClose = Number(req.body?.daysToClose);
      const outcomeNotes = sanitizeText(req.body?.outcomeNotes, 400);
      if (
        !Number.isFinite(actualSaleProceeds) ||
        !Number.isFinite(actualTotalCost) ||
        !Number.isFinite(daysToClose) ||
        !outcomeNotes
      ) {
        res.status(400).json({
          error:
            'Actual sale proceeds, actual total cost, days to close, and outcome notes are required.',
        });
        return;
      }

      const result = await pgStore.recordRecoveryOutcome(
        req.vectraUser!,
        req.params.caseId,
        {
          actualSaleProceeds: Math.max(0, actualSaleProceeds),
          actualTotalCost: Math.max(0, actualTotalCost),
          daysToClose: Math.max(1, Math.round(daysToClose)),
          outcomeNotes,
          markVehicleSold: Boolean(req.body?.markVehicleSold),
        }
      );

      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({
        recoveryCase: result.recoveryCase,
        vehicle: result.vehicle,
        ...(await workspacePayloadFor(req.vectraUser!)),
      });
    })
  );

  // ==================== AUDIT TRAIL & REPORTS (MANAGER ONLY) ====================

  app.get(
    '/api/audit-logs',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const storeId = sanitizeText(req.query.storeId, 32) || 'ALL';
      const category = (sanitizeText(req.query.category, 32) || 'ALL') as
        | AuditCategory
        | 'ALL';
      const from = sanitizeText(req.query.from, 16) || undefined;
      const to = sanitizeText(req.query.to, 16) || undefined;
      const search = sanitizeText(req.query.search, 100) || undefined;

      res.json({
        logs: await pgStore.getAuditLogs({ storeId, category, from, to, search }),
      });
    })
  );

  app.get(
    '/api/reports/summary',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const storeId = sanitizeText(req.query.storeId, 32) || 'ALL';
      const from = sanitizeText(req.query.from, 16) || undefined;
      const to = sanitizeText(req.query.to, 16) || undefined;
      const report = await pgStore.buildManagerReport(
        { storeId, from, to },
        req.vectraUser!,
        'JSON'
      );
      res.json({ report });
    })
  );

  app.get(
    '/api/reports/export.csv',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const storeId = sanitizeText(req.query.storeId, 32) || 'ALL';
      const from = sanitizeText(req.query.from, 16) || undefined;
      const to = sanitizeText(req.query.to, 16) || undefined;
      const report = await pgStore.buildManagerReport(
        { storeId, from, to },
        req.vectraUser!,
        'CSV'
      );

      const lines: string[] = [
        [
          'Section',
          'ID / Scope',
          'Label / Model',
          'Store',
          'Metric / Risk',
          'Status / Strategy',
          'Expected Net Recovery (INR)',
          'Expected Uplift vs Hold (INR)',
          'Notes',
        ]
          .map(sanitizeCsvCell)
          .join(','),
      ];

      lines.push(
        [
          'Executive Summary',
          report.organizationName,
          `${report.executiveSummary.totalVehicles} Vehicles / ${report.executiveSummary.activeStores} Active Stores`,
          storeId,
          `Critical: ${report.executiveSummary.criticalVehicles} | At Risk: ${report.executiveSummary.atRiskVehicles}`,
          `Pending Approvals: ${report.executiveSummary.pendingApprovals}`,
          report.recoveryPerformance.totalExpectedNetRecovery,
          report.executiveSummary.totalPotentialUplift,
          `Realised Uplift (Approved): ${report.executiveSummary.realisedUplift}`,
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );

      for (const st of report.storePerformance) {
        lines.push(
          [
            'Store Performance',
            st.storeId,
            st.storeName,
            st.city,
            `${st.vehicleCount} units (${st.agedCount} aged, avg ${st.avgDaysHeld}d)`,
            st.status,
            '',
            st.expectedUplift,
            `Realised Uplift: ${st.realisedUplift}`,
          ]
            .map(sanitizeCsvCell)
            .join(',')
        );
      }

      for (const v of report.vehicleIntelligence.vehicles) {
        lines.push(
          [
            'Vehicle Intelligence',
            v.id,
            v.modelName,
            v.storeName,
            `${v.riskTier} (${v.daysInInventory}d held / ${v.predictedMedianDays}d pred)`,
            `${v.recommendedStrategy} [${v.approvalStatus}]`,
            v.expectedNetRecovery,
            v.expectedUplift,
            `Blocker: ${v.topBlocker}`,
          ]
            .map(sanitizeCsvCell)
            .join(',')
        );
      }

      await pgStore.logCustomAudit(req.vectraUser!.organizationId, {
        userId: req.vectraUser!.id,
        userName: req.vectraUser!.name,
        userRole: req.vectraUser!.role,
        action: 'Exported Organisation Report (CSV)',
        category: 'Report',
        affectedRecordId: `rpt-csv-${Date.now()}`,
        affectedRecordLabel: `CSV Report · Scope ${storeId}`,
        storeId: storeId === 'ALL' ? undefined : storeId,
        newValue: `${report.vehicleIntelligence.vehicles.length} vehicles exported`,
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="vectra-report-${storeId.toLowerCase()}.csv"`
      );
      res.send(lines.join('\n'));
    })
  );

  app.post(
    '/api/reports/log-pdf',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const storeId = sanitizeText(req.body?.storeId, 32) || 'ALL';
      await pgStore.buildManagerReport({ storeId }, req.vectraUser!, 'PDF');
      await pgStore.logCustomAudit(req.vectraUser!.organizationId, {
        userId: req.vectraUser!.id,
        userName: req.vectraUser!.name,
        userRole: req.vectraUser!.role,
        action: 'Generated & Downloaded Organisation Report (PDF)',
        category: 'Report',
        affectedRecordId: `rpt-pdf-${Date.now()}`,
        affectedRecordLabel: `PDF Report · Scope ${storeId}`,
        storeId: storeId === 'ALL' ? undefined : storeId,
      });
      res.json({ ok: true });
    })
  );

  // ==================== GROUNDED EXPLANATION LAYER ====================

  app.post(
    '/api/explain',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (checkBucket(explainRateBuckets, clientIp, 60_000, 15)) {
        res.status(429).json({
          error:
            'Rate limit exceeded for explanation requests. Please wait a minute and retry.',
        });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(503).json({
          error:
            'Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets to enable the grounded explanation layer.',
        });
        return;
      }

      const vehicleId = sanitizeText(req.body?.vehicleId, 32);
      if (!vehicleId) {
        res.status(400).json({ error: 'Valid vehicleId is required.' });
        return;
      }

      const vehicle = await pgStore.getVehicle(vehicleId);
      if (!vehicle) {
        res.status(404).json({ error: 'Vehicle case not found in database.' });
        return;
      }
      if (!canAccessStore(user, vehicle.storeId)) {
        res.status(403).json({
          error: 'Access denied: vehicle belongs to an unassigned store.',
        });
        return;
      }

      const rawOverrides = req.body?.overrides as Record<string, unknown> | undefined;
      const validatedOverrides: ScenarioOverrides = {
        dailyHoldingCost: clampNumber(rawOverrides?.dailyHoldingCost, 20, 500),
        repairCostMultiplier: clampNumber(rawOverrides?.repairCostMultiplier, 0.5, 2.5),
        proceedsUpliftPct: clampNumber(rawOverrides?.proceedsUpliftPct, -30, 30),
        extraPartDelayDays: clampNumber(rawOverrides?.extraPartDelayDays, 0, 30),
      };

      const computed = computeStrategies(vehicle, validatedOverrides);
      const recommended = computed.find((s) => s.isRecommended) ?? computed[0];
      const baseline = computed.find((s) => s.isBaseline) ?? computed[0];
      const activeDest =
        vehicle.crossStoreOptions.find(
          (o) => o.storeId === vehicle.selectedDestinationId
        ) ?? vehicle.crossStoreOptions[0];

      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const groundedPrompt = [
          `Generate a concise, grounded dealership brief for vehicle ${vehicle.id} (${vehicle.year} ${vehicle.modelName}).`,
          `Current Store: ${vehicle.storeName} | Days in Inventory: ${vehicle.daysInInventory} | Risk Tier: ${vehicle.riskTier}.`,
          `Predicted No-Action Time-to-Sell: ${vehicle.predictedMedianDays} days | Daily Holding Cost: ${formatINR(validatedOverrides.dailyHoldingCost ?? vehicle.dailyHoldingCost)}.`,
          `Do-Nothing Baseline: Sale Proceeds ${formatINR(baseline.expectedProceeds)}, Holding ${formatINR(baseline.holdingCost)}, Net Recovery ${formatINR(baseline.netRecovery)} over ${baseline.estimatedDays} days.`,
          `Recommended Strategy: ${recommended.label} — Sale Proceeds ${formatINR(recommended.expectedProceeds)}, Est. Days ${recommended.estimatedDays}, Holding ${formatINR(recommended.holdingCost)}, Action Cost ${formatINR(recommended.actionCost)}, Net Recovery ${formatINR(recommended.netRecovery)}, Recovery Benefit vs Do-Nothing: ${formatINR(recommended.benefitVsDoNothing, true)}.`,
          vehicle.blockers.length
            ? `SHAP & Rule Blockers: ${vehicle.blockers.map((b) => `${sanitizeText(b.factor, 100)} (+${b.impactDays}d: ${sanitizeText(b.evidence, 180)})`).join('; ')}.`
            : 'SHAP & Rule Blockers: None active.',
          activeDest
            ? `Cross-Store Discovery: ${activeDest.storeName} (Demand ${activeDest.segmentDemandIndex}/100): ${sanitizeText(activeDest.rationale, 200)}`
            : '',
          `Diagnostic Verification: Report ${vehicle.diagnostic.reportId} (${vehicle.diagnostic.freshness}, age ${vehicle.diagnostic.reportAgeDays}d, consistency ${vehicle.diagnostic.consistencyCheck}${vehicle.diagnostic.batterySoH !== undefined ? `, SoH ${vehicle.diagnostic.batterySoH}%` : ''}).`,
          'Strictly use only the authoritative figures and facts supplied above. Do not invent external numbers or acquisition costs.',
        ]
          .filter(Boolean)
          .join('\n');

        const maxAttempts = 3;
        let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null =
          null;
        let lastErr: unknown = null;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          try {
            response = await ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: groundedPrompt,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                systemInstruction:
                  'You are the VECTRA Grounded Explanation Layer for automotive inventory managers. Summarize why the deterministic engine selected the recommended recovery plan using exact grounded numbers from the backend retrieval context. Keep each field sharp, factual, and free of hype.',
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    executiveSummary: {
                      type: Type.STRING,
                      description:
                        'Two-sentence plain-language summary citing exact Net Recovery and Recovery Benefit.',
                    },
                    keyDrivers: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description:
                        'Three concise bullet points explaining the primary blockers and cross-store/diagnostic findings.',
                    },
                    risksAndAssumptions: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description:
                        'Two concise operational assumptions or sensitivity risks managers should verify before signing off.',
                    },
                  },
                  required: ['executiveSummary', 'keyDrivers', 'risksAndAssumptions'],
                },
              },
            });
            break;
          } catch (err) {
            lastErr = err;
            const errStr = err instanceof Error ? err.message : String(err);
            const isTransient = errStr.includes('503') || errStr.includes('UNAVAILABLE');
            if (!isTransient || attempt === maxAttempts) {
              throw err;
            }
            await new Promise((r) => setTimeout(r, attempt * 600));
          }
        }

        if (!response) {
          throw lastErr ?? new Error('No response from explanation model.');
        }

        const rawText = (response.text ?? '{}').trim();
        const parsed = JSON.parse(rawText);
        res.json(parsed);
      } catch (error) {
        let message =
          error instanceof Error ? error.message : 'Failed to generate grounded brief.';
        if (message.includes('503') || message.includes('UNAVAILABLE')) {
          message =
            'Explanation model is temporarily busy. Please try again in a few seconds.';
        }
        res.status(502).json({ error: message });
      }
    })
  );

  // ==================== AI ASSISTANT CHATBOT (FAST LOW-THINKING + RBAC TOOLS) ====================

  const assistantTools: FunctionDeclaration[] = [
    {
      name: 'get_vehicle_and_strategies',
      description:
        'Inspects a specific vehicle by ID (e.g. EV-204) and computes all 6 deterministic recovery strategies, diagnostic evidence status, SHAP blockers, and active cases.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          vehicleId: {
            type: Type.STRING,
            description: 'The vehicle ID such as EV-204 or SUV-118.',
          },
        },
        required: ['vehicleId'],
      },
    },
    {
      name: 'search_parts_and_branches',
      description:
        'Searches branch parts stock and demo supplier catalog options, plus cross-store destination branches with straight-line distance from a vehicle store.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: 'Optional part code or keyword filter.',
          },
          vehicleId: {
            type: Type.STRING,
            description:
              'Optional vehicle ID to calculate straight-line distance and demand fit from that vehicle current store.',
          },
        },
      },
    },
  ];

  const executeAssistantTool = async (
    user: SessionUser,
    toolName: string,
    rawArgs: Record<string, unknown> | undefined
  ): Promise<Record<string, unknown>> => {
    const allowedStores = user.role === 'MANAGER' ? undefined : user.assignedStoreIds;

    if (toolName === 'get_vehicle_and_strategies') {
      const requestedId = sanitizeText(rawArgs?.vehicleId, 32).toUpperCase();
      const vehicle = (await pgStore.getFleet()).find(
        (v) => v.id.toUpperCase() === requestedId
      );
      if (!vehicle) {
        return { error: `Vehicle "${requestedId}" was not found.` };
      }
      if (!canAccessStore(user, vehicle.storeId)) {
        return {
          error: `Access denied: ${vehicle.id} belongs to ${vehicle.storeName} (${vehicle.storeId}), which is outside your assigned stores.`,
        };
      }
      const strategies = computeStrategies(vehicle).map((s) => ({
        key: s.key,
        label: s.label,
        feasible: s.feasible,
        infeasibilityReason: s.infeasibilityReason ?? null,
        isRecommended: s.isRecommended,
        expectedProceedsINR: s.expectedProceeds,
        holdingCostINR: s.holdingCost,
        actionCostINR: s.actionCost,
        netRecoveryINR: s.netRecovery,
        benefitVsDoNothingINR: s.benefitVsDoNothing,
        estimatedDays: s.estimatedDays,
      }));
      const linkedCases = (await pgStore.getRecoveryCases(allowedStores))
        .filter((c) => c.vehicleId === vehicle.id)
        .map((c) => ({
          caseId: c.id,
          status: c.status,
          problemCategory: c.problemCategory,
          selectedStrategyKey: c.selectedStrategyKey,
          selectedDestinationStoreId: c.selectedDestinationStoreId,
          documentsAttachedCount: (vehicle.documents ?? []).length,
        }));

      return {
        id: vehicle.id,
        modelName: `${vehicle.year} ${vehicle.modelName}`,
        storeId: vehicle.storeId,
        storeName: vehicle.storeName,
        daysInInventory: vehicle.daysInInventory,
        predictedMedianDays: vehicle.predictedMedianDays,
        confidenceInterval: vehicle.confidenceInterval,
        riskTier: vehicle.riskTier,
        listPriceINR: vehicle.listPrice,
        marketBenchmarkPriceINR: vehicle.marketBenchmarkPrice,
        dailyHoldingCostINR: vehicle.dailyHoldingCost,
        diagnostic: vehicle.diagnostic,
        blockers: vehicle.blockers,
        crossStoreOptions: vehicle.crossStoreOptions,
        documentsCount: (vehicle.documents ?? []).length,
        strategies,
        linkedRecoveryCases: linkedCases,
      };
    }

    if (toolName === 'search_parts_and_branches') {
      const query = sanitizeText(rawArgs?.query, 80);
      const requestedVehicleId = sanitizeText(rawArgs?.vehicleId, 32).toUpperCase();
      const parts = (
        await pgStore.getPartsInventory({ query, allowedStoreIds: allowedStores })
      ).slice(0, 12);

      let originStoreId: string | undefined;
      if (requestedVehicleId) {
        const v = (await pgStore.getFleet()).find(
          (item) => item.id.toUpperCase() === requestedVehicleId
        );
        if (v) {
          if (!canAccessStore(user, v.storeId)) {
            return {
              error: `Access denied: ${v.id} belongs to an unassigned store.`,
            };
          }
          originStoreId = v.storeId;
        }
      }

      const allBranches = await pgStore.getBranches();
      const originBranch = originStoreId
        ? allBranches.find((b) => b.id === originStoreId)
        : undefined;

      const branches = allBranches.map((b) => ({
        id: b.id,
        name: b.name,
        city: b.city,
        status: b.status,
        serviceBayUtilization: b.serviceBayUtilization,
        evDemandIndex: b.evDemandIndex,
        suvDemandIndex: b.suvDemandIndex,
        sedanDemandIndex: b.sedanDemandIndex,
        straightLineKmFromVehicle: originBranch
          ? calculateStraightLineKm(originBranch.coordinates, b.coordinates)
          : null,
      }));

      return { parts, branches };
    }

    return { error: `Unknown tool: ${toolName}` };
  };

  app.post(
    '/api/assistant',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.vectraUser!;
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (checkBucket(explainRateBuckets, clientIp, 60_000, 20)) {
        res.status(429).json({
          error:
            'Rate limit exceeded for AI Assistant requests. Please wait a minute and retry.',
        });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(503).json({
          error:
            'Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets to enable the VECTRA AI Assistant.',
        });
        return;
      }

      const rawMessages: unknown[] = Array.isArray(req.body?.messages)
        ? (req.body.messages as unknown[])
        : [];
      const cleanedMessages: Array<{ role: 'user' | 'model'; text: string }> =
        rawMessages
          .slice(-10)
          .map((m: unknown) => {
            const rec = (
              m && typeof m === 'object' ? m : {}
            ) as Record<string, unknown>;
            const role: 'user' | 'model' =
              rec.role === 'assistant' ? 'model' : 'user';
            const text = sanitizeText(rec.content, 1200);
            return { role, text };
          })
          .filter((m): m is { role: 'user' | 'model'; text: string } => Boolean(m.text));

      if (
        cleanedMessages.length === 0 ||
        cleanedMessages[cleanedMessages.length - 1].role !== 'user'
      ) {
        res.status(400).json({ error: 'A non-empty user message is required.' });
        return;
      }

      const activeTab = sanitizeText(req.body?.activeTab, 40) || 'overview';
      const selectedVehicleId = sanitizeText(req.body?.selectedVehicleId, 32);

      // Pre-load compact RBAC-scoped live DB snapshot so most questions answer in 1 single fast call
      const allowedStores =
        user.role === 'MANAGER' ? undefined : user.assignedStoreIds;
      const [scopedFleet, scopedCases] = await Promise.all([
        pgStore.getFleet(allowedStores),
        pgStore.getRecoveryCases(allowedStores),
      ]);

      const fleetSnapshot = scopedFleet.slice(0, 25).map((v) => {
        const computed = computeStrategies(v);
        const rec = computed.find((s) => s.isRecommended) ?? computed[0];
        return {
          id: v.id,
          model: `${v.year} ${v.modelName}`,
          storeId: v.storeId,
          store: v.storeName,
          ageDays: v.daysInInventory,
          predDays: v.predictedMedianDays,
          risk: v.riskTier,
          approval: v.approvalStatus,
          topBlocker: v.blockers[0]?.factor ?? 'None',
          recStrategy: rec.label,
          recNetINR: rec.netRecovery,
          upliftINR: rec.benefitVsDoNothing,
        };
      });

      const caseSnapshot = scopedCases.slice(0, 20).map((c) => ({
        caseId: c.id,
        vehicleId: c.vehicleId,
        storeId: c.originatingStoreId,
        status: c.status,
        strategy: c.selectedStrategyKey ?? null,
        destStore: c.selectedDestinationStoreId ?? null,
        netINR: c.decisionSnapshot?.netRecovery ?? null,
        upliftINR: c.decisionSnapshot?.benefitVsDoNothing ?? null,
      }));

      const systemInstruction = [
        `You are the VECTRA Automotive Inventory & Recovery Copilot assisting ${user.name} (Role: ${user.role}).`,
        user.role === 'MANAGER'
          ? 'User is a MANAGER with full organisation visibility across all branches, approvals, validation stress testing, and outcomes. Managers do NOT submit drafts for manager review—they review, request revisions, approve, or directly authorise cases.'
          : `User is an EMPLOYEE strictly scoped to assigned stores: ${user.assignedStoreIds.join(', ')}. Never reveal or fabricate data from unassigned stores. Guide employees on inspecting vehicles, attaching reports/photos, selecting destination stores & parts, and sending recovery plans for Manager review in the Recovery Workspace.`,
        `Current UI screen: ${activeTab}${selectedVehicleId ? ` | Current selected vehicle in UI: ${selectedVehicleId}` : ''}.`,
        `LIVE SCOPED DATABASE SNAPSHOT (${fleetSnapshot.length} vehicles, ${caseSnapshot.length} recovery cases):`,
        JSON.stringify({ vehicles: fleetSnapshot, recoveryCases: caseSnapshot }),
        'Answer directly using the Live Scoped Database Snapshot above whenever possible so responses are immediate. Only invoke get_vehicle_and_strategies or search_parts_and_branches when the user asks for all 6 strategy rows, diagnostic details, parts stock, or inter-branch distances. Format INR cleanly (e.g. ₹14,250) and keep replies concise and actionable.',
      ].join('\n');

      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const contents: Content[] = cleanedMessages.map((m) => ({
          role: m.role,
          parts: [{ text: m.text }],
        }));

        const toolsUsed: string[] = [];
        let finalReply = '';

        for (let hop = 0; hop < 3; hop++) {
          let response: Awaited<
            ReturnType<typeof ai.models.generateContent>
          > | null = null;
          for (let attempt = 1; attempt <= 2; attempt++) {
            try {
              response = await ai.models.generateContent({
                model: 'gemini-4-hydrogen',
                contents,
                config: {
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                  systemInstruction,
                  tools: [{ functionDeclarations: assistantTools }],
                },
              });
              break;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (
                !(msg.includes('503') || msg.includes('UNAVAILABLE')) ||
                attempt === 2
              ) {
                throw err;
              }
              await new Promise((r) => setTimeout(r, 500));
            }
          }

          if (!response) {
            throw new Error('No response returned by Gemini assistant model.');
          }

          const previousContent = response.candidates?.[0]?.content;
          const functionCalls = response.functionCalls;

          if (functionCalls && functionCalls.length > 0 && previousContent) {
            contents.push(previousContent);
            const responseParts = await Promise.all(
              functionCalls.map(async (call) => {
                const toolName = call.name ?? '';
                if (toolName && !toolsUsed.includes(toolName)) {
                  toolsUsed.push(toolName);
                }
                const toolResult = await executeAssistantTool(
                  user,
                  toolName,
                  call.args as Record<string, unknown> | undefined
                );
                return {
                  functionResponse: {
                    id: call.id,
                    name: toolName,
                    response: toolResult,
                  },
                };
              })
            );
            contents.push({ role: 'user', parts: responseParts });
            continue;
          }

          finalReply = (response.text ?? '').trim();
          break;
        }

        if (!finalReply) {
          finalReply =
            'I inspected your live PostgreSQL workspace records but could not compose a reply. Please try rephrasing your question.';
        }

        res.json({ reply: finalReply, toolsUsed });
      } catch (error) {
        let message =
          error instanceof Error ? error.message : 'Failed to reach AI Assistant.';
        if (message.includes('503') || message.includes('UNAVAILABLE')) {
          message =
            'AI Assistant is temporarily busy. Please try again in a few seconds.';
        }
        res.status(502).json({ error: message });
      }
    })
  );

  // Express JSON error boundary for unexpected DB/runtime failures
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('Unhandled VECTRA API error:', err);
      const message =
        err instanceof Error ? err.message : 'Internal database or server error.';
      if (!res.headersSent) {
        res.status(500).json({ error: message });
      }
    }
  );

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VECTRA server listening on http://localhost:${PORT}`);
    void ensureDatabaseReady().then((ok) => {
      if (ok) {
        console.log('VECTRA PostgreSQL connected and initialized.');
      }
    });
  });
}

startServer().catch((err) => {
  console.error('Failed to start VECTRA server:', err);
  process.exit(1);
});
