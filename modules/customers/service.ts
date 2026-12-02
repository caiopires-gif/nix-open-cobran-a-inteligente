import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { normalizePhoneBR } from "@/lib/format";

export const customerInputSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do cliente."),
  personType: z.enum(["PF", "PJ"]).default("PJ"),
  document: z.string().trim().min(11, "CPF/CNPJ inválido."),
  email: z.string().trim().email("E-mail inválido.").optional().or(z.literal("")).transform((v) => v || null),
  phone: z.string().trim().optional().or(z.literal("")).transform((v) => v || null),
  notes: z.string().trim().max(2000).optional().or(z.literal("")).transform((v) => v || null),
  financialOwner: z.string().trim().max(120).optional().or(z.literal("")).transform((v) => v || null),
  status: z.enum(["ACTIVE", "INACTIVE", "BLOCKED"]).default("ACTIVE"),
});

export type CustomerInput = z.infer<typeof customerInputSchema>;

function validateDocument(personType: "PF" | "PJ", document: string) {
  const digits = document.replace(/\D/g, "");
  if (personType === "PF" && digits.length !== 11) {
    throw new ValidationError("CPF deve ter 11 dígitos.");
  }
  if (personType === "PJ" && digits.length !== 14) {
    throw new ValidationError("CNPJ deve ter 14 dígitos.");
  }
  return digits;
}

function normalizeInput(input: CustomerInput) {
  return {
    ...input,
    document: validateDocument(input.personType, input.document),
    phone: normalizePhoneBR(input.phone),
  };
}

const customerStatusFilterSchema = z.enum(["ACTIVE", "INACTIVE", "BLOCKED"]);

export async function listCustomers(
  organizationId: string,
  opts: { search?: string; status?: string; take?: number } = {},
) {
  const take = Math.min(opts.take ?? 100, 200);
  const status = opts.status ? customerStatusFilterSchema.safeParse(opts.status) : null;
  if (status && !status.success) throw new ValidationError("Status de cliente inválido.");
  const search = opts.search?.trim();
  const digits = search?.replace(/\D/g, "") ?? "";
  const filters: Prisma.CustomerWhereInput[] = [];
  if (search) {
    filters.push({ name: { contains: search, mode: "insensitive" } });
    filters.push({ email: { contains: search, mode: "insensitive" } });
    if (digits.length >= 3) {
      filters.push({ document: { contains: digits } });
      filters.push({ phone: { contains: digits } });
    }
  }
  return db.customer.findMany({
    where: {
      organizationId,
      ...(status?.success ? { status: status.data } : {}),
      ...(filters.length > 0 ? { OR: filters } : {}),
    },
    include: {
      _count: { select: { receivables: true } },
      receivables: {
        where: { status: { notIn: ["PAID", "CANCELLED"] } },
        select: { updatedAmount: true, status: true },
      },
    },
    orderBy: { name: "asc" },
    take,
  });
}

export async function getCustomer(organizationId: string, id: string) {
  const customer = await db.customer.findFirst({
    where: { id, organizationId },
    include: {
      receivables: { orderBy: { dueDate: "desc" }, take: 50 },
      promises: { orderBy: { promisedDate: "desc" }, take: 20 },
      conversations: { orderBy: { lastMessageAt: "desc" }, take: 10 },
      optOuts: { where: { active: true } },
    },
  });
  if (!customer) throw new NotFoundError("Cliente");
  return customer;
}

export async function createCustomer(organizationId: string, input: CustomerInput, actorId: string) {
  const data = normalizeInput(input);
  try {
    const customer = await db.customer.create({ data: { ...data, organizationId } });
    await logAudit({
      organizationId,
      actorType: "user",
      actorId,
      action: "customer.created",
      entityType: "customer",
      entityId: customer.id,
      after: { name: customer.name, document: customer.document },
    });
    return customer;
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      throw new ConflictError("Já existe um cliente com este CPF/CNPJ nesta empresa.");
    }
    throw error;
  }
}

export async function updateCustomer(
  organizationId: string,
  id: string,
  input: Partial<CustomerInput>,
  actorId: string,
) {
  const existing = await db.customer.findFirst({ where: { id, organizationId } });
  if (!existing) throw new NotFoundError("Cliente");
  const merged = customerInputSchema.partial().parse(input);
  const data: Record<string, unknown> = { ...merged };
  if (merged.personType || merged.document) {
    data.document = validateDocument(
      merged.personType ?? existing.personType,
      merged.document ?? existing.document,
    );
  }
  if ("phone" in merged) data.phone = normalizePhoneBR(merged.phone ?? null);
  try {
    const customer = await db.customer.update({ where: { id }, data });
    await logAudit({
      organizationId,
      actorType: "user",
      actorId,
      action: "customer.updated",
      entityType: "customer",
      entityId: customer.id,
      before: { name: existing.name, status: existing.status, phone: existing.phone },
      after: { name: customer.name, status: customer.status, phone: customer.phone },
    });
    return customer;
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      throw new ConflictError("Já existe um cliente com este CPF/CNPJ nesta empresa.");
    }
    throw error;
  }
}

export async function findCustomerByPhone(organizationId: string, phone: string) {
  const normalized = normalizePhoneBR(phone) ?? phone;
  return db.customer.findFirst({ where: { organizationId, phone: normalized } });
}
