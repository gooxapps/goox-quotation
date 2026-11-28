import { eq } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { db } from '../db/index.ts';
import { roles, staffMemberships, users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  fullName: string | null;
  phone: string | null;
  companyName: string | null;
  billingAddress: string | null;
  customerType: string;
  role: string;
  isActive: boolean;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: DbUser;
  permissions?: string[];
}

export async function getOrCreateUser(decoded: DecodedIdToken): Promise<DbUser> {
  const email = (decoded.email || '').toLowerCase();
  const initialAdminEmail = (process.env.INITIAL_ADMIN_EMAIL || '').trim().toLowerCase();
  const isInitialAdmin = Boolean(initialAdminEmail && email && email === initialAdminEmail);

  const existing = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);
  if (existing.length > 0) {
    const u = existing[0];
    if (isInitialAdmin && u.role !== 'super_admin') {
      const updated = await db
        .update(users)
        .set({ role: 'super_admin', updatedAt: new Date() })
        .where(eq(users.id, u.id))
        .returning();
      return updated[0];
    }
    return u;
  }

  const inserted = await db
    .insert(users)
    .values({
      uid: decoded.uid,
      email: email || `${decoded.uid}@user.local`,
      fullName: decoded.name || null,
      role: isInitialAdmin ? 'super_admin' : 'customer',
      isActive: true,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email: email || `${decoded.uid}@user.local`,
        updatedAt: new Date(),
      },
    })
    .returning();

  return inserted[0];
}

export async function resolveUserPermissions(user: DbUser): Promise<string[]> {
  if (user.role === 'super_admin') {
    return ['*'];
  }
  if (user.role === 'customer') {
    return ['customer:self'];
  }
  const memberships = await db
    .select({
      permissions: roles.permissions,
    })
    .from(staffMemberships)
    .innerJoin(roles, eq(staffMemberships.roleId, roles.id))
    .where(eq(staffMemberships.userId, user.id));

  const perms = new Set<string>();
  for (const m of memberships) {
    for (const p of m.permissions || []) {
      perms.add(p);
    }
  }
  if (perms.size === 0 && user.role === 'admin') {
    return [
      'catalogue:manage',
      'quotations:manage',
      'invoices:manage',
      'payments:manage',
      'renewals:manage',
      'customers:read',
      'settings:manage',
      'reports:read',
    ];
  }
  if (perms.size === 0 && user.role === 'finance') {
    return ['invoices:manage', 'payments:manage', 'reports:read', 'renewals:manage'];
  }
  if (perms.size === 0 && user.role === 'staff') {
    return ['quotations:manage', 'projects:manage', 'renewals:manage'];
  }
  return Array.from(perms);
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: 'Authentication token missing' });
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const dbUser = await getOrCreateUser(decoded);
    if (!dbUser.isActive) {
      return res.status(403).json({ error: 'Account is deactivated' });
    }
    req.firebaseUser = decoded;
    req.dbUser = dbUser;
    req.permissions = await resolveUserPermissions(dbUser);
    next();
  } catch (err) {
    console.error('Token verification failed:', err);
    return res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
};

export const optionalAuth = async (req: AuthRequest, _res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next();
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return next();
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const dbUser = await getOrCreateUser(decoded);
    if (dbUser.isActive) {
      req.firebaseUser = decoded;
      req.dbUser = dbUser;
      req.permissions = await resolveUserPermissions(dbUser);
    }
  } catch {
    // Guest fallback when token is invalid on optional routes
  }
  next();
};

export const requireStaff = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.dbUser) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const allowedRoles = ['staff', 'finance', 'admin', 'super_admin'];
  if (!allowedRoles.includes(req.dbUser.role)) {
    return res.status(403).json({ error: 'Administrator or staff privileges required' });
  }
  next();
};

export const requirePermission = (permission: string) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.dbUser) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const perms = req.permissions || [];
    if (perms.includes('*') || perms.includes(permission)) {
      return next();
    }
    return res.status(403).json({ error: `Missing required permission: ${permission}` });
  };
};

// Lightweight in-memory rate limiter for sensitive endpoints
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(keyPrefix: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please wait before trying again.' });
    }
    bucket.count += 1;
    next();
  };
}
