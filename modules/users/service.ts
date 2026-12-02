import { z } from "zod";
import { db } from "@/server/db";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { hashPassword } from "@/server/security/crypto";
import { ROLE_DEFINITIONS } from "@/server/auth/permissions";

export const createUserSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do usuário.").max(120),
  email: z.string().trim().toLowerCase().email("Informe um e-mail válido."),
  roleKey: z.string().trim().min(1, "Selecione um papel."),
  password: z.string().min(8, "A senha deve ter ao menos 8 caracteres.").max(200),
});

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().toLowerCase().email("Informe um e-mail válido.").optional(),
    roleKey: z.string().trim().min(1).optional(),
    status: z.enum(["active", "disabled"]).optional(),
    password: z.string().min(8, "A senha deve ter ao menos 8 caracteres.").max(200).optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: "Nenhuma alteração informada.",
  });

const userSelect = {
  id: true,
  name: true,
  email: true,
  status: true,
  lastLoginAt: true,
  createdAt: true,
  role: { select: { id: true, key: true, name: true } },
} as const;

export async function listUsers(organizationId: string) {
  return db.user.findMany({
    where: { organizationId },
    select: userSelect,
    orderBy: [{ status: "asc" }, { name: "asc" }],
  });
}

export async function listAssignableRoles(organizationId: string) {
  return db.role.findMany({
    where: { organizationId },
    select: { id: true, key: true, name: true, _count: { select: { permissions: true } } },
    orderBy: { name: "asc" },
  });
}

async function resolveRole(organizationId: string, roleKey: string) {
  if (!(roleKey in ROLE_DEFINITIONS)) throw new ValidationError("Papel inválido.");
  const role = await db.role.findFirst({ where: { organizationId, key: roleKey } });
  if (!role) throw new ValidationError("Papel não encontrado nesta organização.");
  return role;
}

export async function createUser(
  organizationId: string,
  actorId: string,
  input: z.infer<typeof createUserSchema>,
) {
  const role = await resolveRole(organizationId, input.roleKey);
  try {
    const user = await db.user.create({
      data: {
        organizationId,
        roleId: role.id,
        name: input.name,
        email: input.email,
        passwordHash: await hashPassword(input.password),
      },
      select: userSelect,
    });
    await logAudit({
      organizationId,
      actorType: "user",
      actorId,
      action: "user.created",
      entityType: "user",
      entityId: user.id,
      after: { email: user.email, role: role.key, status: user.status },
    });
    return user;
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      throw new ConflictError("Já existe um usuário com este e-mail.");
    }
    throw error;
  }
}

export async function updateUser(
  organizationId: string,
  userId: string,
  actorId: string,
  input: z.infer<typeof updateUserSchema>,
) {
  const target = await db.user.findFirst({
    where: { id: userId, organizationId },
    include: { role: true },
  });
  if (!target) throw new NotFoundError("Usuário");

  const nextRole = input.roleKey ? await resolveRole(organizationId, input.roleKey) : null;
  const losesOwner = target.role.key === "owner" && nextRole !== null && nextRole.key !== "owner";
  const disablesOwner = target.role.key === "owner" && input.status === "disabled";

  if (losesOwner || disablesOwner) {
    const activeOwners = await db.user.count({
      where: { organizationId, status: "active", role: { key: "owner" } },
    });
    if (activeOwners <= 1) {
      throw new ValidationError("A organização precisa de ao menos um proprietário ativo.");
    }
  }
  if (target.id === actorId && input.status === "disabled") {
    throw new ValidationError("Você não pode desativar o próprio usuário.");
  }

  const data: Record<string, unknown> = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.email !== undefined) data.email = input.email;
  if (input.status !== undefined) data.status = input.status;
  if (nextRole) data.roleId = nextRole.id;
  if (input.password !== undefined) data.passwordHash = await hashPassword(input.password);

  try {
    const updated = await db.user.update({ where: { id: target.id }, data, select: userSelect });
    await logAudit({
      organizationId,
      actorType: "user",
      actorId,
      action: "user.updated",
      entityType: "user",
      entityId: updated.id,
      before: { role: target.role.key, status: target.status, email: target.email },
      after: {
        role: updated.role.key,
        status: updated.status,
        email: updated.email,
        passwordChanged: input.password !== undefined,
      },
    });
    return updated;
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      throw new ConflictError("Já existe um usuário com este e-mail.");
    }
    throw error;
  }
}
