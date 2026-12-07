import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import path from 'path';

export const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const BCRYPT_ROUNDS = 10;

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, BCRYPT_ROUNDS);
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || typeof storedHash !== 'string') return false;

  // Primary bcrypt verification
  if (
    storedHash.startsWith('$2a$') ||
    storedHash.startsWith('$2b$') ||
    storedHash.startsWith('$2y$')
  ) {
    try {
      return bcrypt.compareSync(password, storedHash);
    } catch {
      return false;
    }
  }

  // Legacy scrypt salt:hex verification fallback if older hashes exist
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const original = Buffer.from(originalHex, 'hex');
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  } catch {
    return false;
  }
}

export function hashInviteToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateInviteCode(): string {
  return `VCT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function generateOpaqueSessionToken(): {
  rawToken: string;
  tokenHash: string;
  expiresAt: Date;
} {
  const rawToken = crypto.randomBytes(32).toString('hex');
  return {
    rawToken,
    tokenHash: hashSessionToken(rawToken),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  };
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
}

export function isEnvPasscodeConfigured(): boolean {
  const configured = process.env.VECTRA_MANAGER_PASSCODE?.trim();
  if (!configured || configured === '""' || configured === "''") return false;
  return configured.length >= 6;
}

export function verifyEnvManagerPasscode(input: string): boolean {
  if (!isEnvPasscodeConfigured()) return false;
  const configured = process.env.VECTRA_MANAGER_PASSCODE!.trim();
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(configured, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function safeUploadPath(uploadsDir: string, storageName: string): string | null {
  const cleanName = path.basename(storageName);
  if (!cleanName || cleanName !== storageName) return null;
  const baseResolved = path.resolve(uploadsDir);
  const candidate = path.resolve(baseResolved, cleanName);
  if (!candidate.startsWith(baseResolved + path.sep)) return null;
  return candidate;
}

export function sanitizeCsvCell(value: string | number | undefined | null): string {
  const str = value === undefined || value === null ? '' : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}
