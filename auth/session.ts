import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { sha256, randomToken } from "@/server/security/crypto";
import { ForbiddenError, UnauthorizedError } from "@/server/errors";
import type { PermissionKey } from "@/server/auth/permissions";
import { logAudit } from "@/server/audit";

export const SESSION_COOKIE = "nix_session";
const SESSION_DAYS = 7;

export type AuthUser = {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  roleKey: string;
  roleName: string;
  permissions: string[];
  organization: { id: string; name: string; slug: string };
};

export function hasPermission(user: { permissions: string[] }, permission: PermissionKey): boolean {
  return user.permissions.includes(permission);
}

export async function issueSession(userId: string): Promise<string> {
  const token = randomToken();
  const hdrs = await headers();
  await db.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      ip: hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: hdrs.get("user-agent")?.slice(0, 250) ?? null,
      expiresAt: new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000),
    },
  });
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
  return token;
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: {
      user: {
        include: {
          role: { include: { permissions: true } },
          organization: true,
        },
      },
    },
  });
  if (!session || session.expiresAt < new Date()) {
    return null;
  }
  const { user } = session;
  if (user.status !== "active" || user.organization.status !== "ACTIVE") return null;
  return {
    id: user.id,
    organizationId: user.organizationId,
    name: user.name,
    email: user.email,
    roleKey: user.role.key,
    roleName: user.role.name,
    permissions: user.role.permissions.map((p) => p.key),
    organization: {
      id: user.organization.id,
      name: user.organization.name,
      slug: user.organization.slug,
    },
  };
}

export async function requireUser(permission?: PermissionKey): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) throw new UnauthorizedError();
  if (permission && !hasPermission(user, permission)) {
    throw new ForbiddenError();
  }
  return user;
}

/** Para páginas (server components): redireciona em vez de lançar. */
export async function requirePageUser(permission?: PermissionKey): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (permission && !hasPermission(user, permission)) redirect("/dashboard?erro=sem-permissao");
  return user;
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    const session = await db.session.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: true },
    });
    if (session) {
      await db.session.deleteMany({ where: { id: session.id } });
      await logAudit({
        organizationId: session.user.organizationId,
        actorType: "user",
        actorId: session.userId,
        action: "auth.logout",
        entityType: "user",
        entityId: session.userId,
      });
    }
  }
  store.delete(SESSION_COOKIE);
}
