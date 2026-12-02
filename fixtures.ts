import { randomUUID } from "node:crypto";
import { Prisma, type ReceivableStatus } from "@prisma/client";
import { db } from "@/server/db";
import { ALL_PERMISSIONS } from "@/server/auth/permissions";
import { hashPassword } from "@/server/security/crypto";

let permissionsReady: Promise<void> | null = null;

export function ensurePermissions() {
  permissionsReady ??= (async () => {
    for (const key of ALL_PERMISSIONS) {
      await db.permission.upsert({ where: { key }, update: {}, create: { key, description: key } });
    }
  })();
  return permissionsReady;
}

export type TestOrg = { orgId: string; userId: string; slug: string };

export async function createTestOrg(tag: string): Promise<TestOrg> {
  await ensurePermissions();
  const suffix = `${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
  const slug = `test-${tag}-${suffix}`;
  const org = await db.organization.create({ data: { name: `Org ${tag} ${suffix}`, slug } });
  const role = await db.role.create({
    data: {
      organizationId: org.id,
      key: "owner",
      name: "Proprietário",
      permissions: { connect: ALL_PERMISSIONS.map((key) => ({ key })) },
    },
  });
  const user = await db.user.create({
    data: {
      organizationId: org.id,
      roleId: role.id,
      name: `Usuário ${tag}`,
      email: `${slug}@example.test`,
      passwordHash: await hashPassword("Test@1234"),
    },
  });
  return { orgId: org.id, userId: user.id, slug };
}

export async function destroyOrg(orgId: string) {
  await db.organization.delete({ where: { id: orgId } }).catch(() => undefined);
}

function uniqueDigits(length: number) {
  let value = "";
  while (value.length < length) value += Math.floor(Math.random() * 10).toString();
  return value;
}

export async function createTestCustomer(
  orgId: string,
  overrides: Partial<Prisma.CustomerUncheckedCreateInput> = {},
) {
  return db.customer.create({
    data: {
      organizationId: orgId,
      name: `Cliente Teste ${uniqueDigits(4)}`,
      personType: "PJ",
      document: uniqueDigits(14),
      phone: `+55119${uniqueDigits(8)}`,
      email: `cliente-${uniqueDigits(6)}@example.test`,
      ...overrides,
    },
  });
}

export async function createTestReceivable(
  orgId: string,
  customerId: string,
  overrides: {
    id?: string;
    amount?: number;
    status?: ReceivableStatus;
    dueOffsetDays?: number;
    documentNumber?: string;
  } = {},
) {
  const DAY = 24 * 60 * 60 * 1000;
  const amount = overrides.amount ?? 1200;
  return db.receivable.create({
    data: {
      organizationId: orgId,
      customerId,
      documentNumber: overrides.documentNumber ?? `DOC-${uniqueDigits(10)}`,
      description: "Título criado em teste automatizado",
      originalAmount: new Prisma.Decimal(amount.toFixed(2)),
      updatedAmount: new Prisma.Decimal(amount.toFixed(2)),
      issueDate: new Date(Date.now() - 40 * DAY),
      dueDate: new Date(Date.now() + (overrides.dueOffsetDays ?? -10) * DAY),
      status: overrides.status ?? "OVERDUE",
    },
  });
}
