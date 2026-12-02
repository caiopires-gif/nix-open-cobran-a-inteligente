import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ALL_PERMISSIONS, PERMISSIONS } from "@/server/auth/permissions";
import { createUser, listUsers, updateUser } from "@/server/modules/users/service";
import {
  getOrganizationSettings,
  organizationSettingsSchema,
  updateOrganizationSettings,
} from "@/server/modules/organization/service";
import { DEFAULT_NEGOTIATION_RULES, getNegotiationRules } from "@/server/modules/negotiations/rules";
import { createTemplate, listTemplates, updateTemplateStatus } from "@/server/modules/templates/service";
import { automationOverview } from "@/server/modules/automation/service";
import { createTestCustomer, createTestOrg, createTestReceivable, destroyOrg, type TestOrg } from "../helpers/fixtures";

describe("administração: usuários, configurações e modelos", () => {
  let orgA: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    orgA = await createTestOrg("admin-a");
    orgB = await createTestOrg("admin-b");
    // O fixture cria apenas o papel "owner"; adiciona "finance" para testar troca de papel.
    await db.role.create({
      data: {
        organizationId: orgA.orgId,
        key: "finance",
        name: "Financeiro",
        permissions: {
          connect: [PERMISSIONS.CUSTOMERS_READ, PERMISSIONS.RECEIVABLES_READ].map((key) => ({ key })),
        },
      },
    });
  });

  afterAll(async () => {
    await destroyOrg(orgA.orgId);
    await destroyOrg(orgB.orgId);
  });

  it("cria usuário com papel existente e impede e-mail duplicado", async () => {
    const created = await createUser(orgA.orgId, orgA.userId, {
      name: "Ana Financeiro",
      email: `ana-${orgA.slug}@example.test`,
      roleKey: "finance",
      password: "Senha@1234",
    });
    expect(created.role.key).toBe("finance");
    expect(created.status).toBe("active");

    const list = await listUsers(orgA.orgId);
    expect(list.some((u) => u.id === created.id)).toBe(true);

    await expect(
      createUser(orgA.orgId, orgA.userId, {
        name: "Ana Duplicada",
        email: `ana-${orgA.slug}@example.test`,
        roleKey: "finance",
        password: "Senha@1234",
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("protege o último proprietário ativo e o auto-bloqueio", async () => {
    await expect(
      updateUser(orgA.orgId, orgA.userId, orgA.userId, { roleKey: "finance" }),
    ).rejects.toMatchObject({ status: 422 });

    await expect(
      updateUser(orgA.orgId, orgA.userId, orgA.userId, { status: "disabled" }),
    ).rejects.toMatchObject({ status: 422 });

    const result = await updateUser(orgA.orgId, orgA.userId, orgA.userId, { name: "Proprietário Renomeado" });
    expect(result.name).toBe("Proprietário Renomeado");
  });

  it("isola usuários entre organizações", async () => {
    const listB = await listUsers(orgB.orgId);
    expect(listB.some((u) => u.id === orgA.userId)).toBe(false);
    await expect(
      updateUser(orgB.orgId, orgA.userId, orgB.userId, { name: "Invasor" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("persiste configurações da organização e aplica aos limites do agente", async () => {
    const before = await getOrganizationSettings(orgA.orgId);
    expect(before.negotiation).toEqual(DEFAULT_NEGOTIATION_RULES);

    const updated = await updateOrganizationSettings(orgA.orgId, orgA.userId, {
      name: "Organização Ajustada",
      document: "12345678000199",
      timezone: "America/Manaus",
      negotiation: {
        maxDiscountPercent: 20,
        maxInstallments: 6,
        maxExtensionDays: 30,
        minInstallmentAmount: 100,
        maxPromiseDays: 60,
      },
    });
    expect(updated.name).toBe("Organização Ajustada");
    expect(updated.timezone).toBe("America/Manaus");

    const rules = await getNegotiationRules(orgA.orgId);
    expect(rules.maxDiscountPercent).toBe(20);
    expect(rules.maxInstallments).toBe(6);
    expect(rules.minInstallmentAmount).toBe(100);

    await expect(
      updateOrganizationSettings(orgA.orgId, orgA.userId, {
        name: updated.name,
        document: "12345678000199",
        timezone: "Fuso/Inexistente",
        negotiation: updated.negotiation,
      }),
    ).rejects.toMatchObject({ status: 422 });

    const invalid = organizationSettingsSchema.safeParse({
      name: updated.name,
      document: "12345678000199",
      timezone: updated.timezone,
      negotiation: { ...updated.negotiation, maxDiscountPercent: 150 },
    });
    expect(invalid.success).toBe(false);
  });

  it("cria modelos de mensagem, valida duplicidade e permite aprovar", async () => {
    const template = await createTemplate(orgA.orgId, orgA.userId, {
      name: "Lembrete de vencimento",
      waTemplateName: `lembrete_${orgA.slug.replace(/-/g, "_")}`,
      language: "pt_BR",
      category: "UTILITY",
      bodyPreview: "Olá {{1}}, a cobrança {{2}} vence em {{3}}.",
    });
    expect(template.status).toBe("PENDING");

    await expect(
      createTemplate(orgA.orgId, orgA.userId, {
        name: "Duplicado",
        waTemplateName: template.waTemplateName,
        language: "pt_BR",
        category: "UTILITY",
        bodyPreview: "Outro corpo qualquer.",
      }),
    ).rejects.toMatchObject({ status: 409 });

    const approved = await updateTemplateStatus(orgA.orgId, template.id, orgA.userId, "APPROVED");
    expect(approved.status).toBe("APPROVED");

    const list = await listTemplates(orgA.orgId);
    expect(list.some((t) => t.id === template.id)).toBe(true);

    await expect(
      updateTemplateStatus(orgB.orgId, template.id, orgB.userId, "REJECTED"),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("visão de automações carrega execuções com dados do cliente", async () => {
    const customer = await createTestCustomer(orgA.orgId, { name: "Cliente Automação Teste" });
    const receivable = await createTestReceivable(orgA.orgId, customer.id);
    const rule = await db.automationRule.create({
      data: {
        organizationId: orgA.orgId,
        name: "Cobrança pós-vencimento teste",
        type: "POST_DUE_COLLECTION",
        enabled: true,
        config: {},
      },
    });
    await db.automationExecution.create({
      data: {
        organizationId: orgA.orgId,
        ruleId: rule.id,
        receivableId: receivable.id,
        status: "QUEUED",
        scheduledFor: new Date(),
      },
    });

    const overview = await automationOverview(orgA.orgId);
    const execution = overview.executions.find((ex) => ex.rule.name === rule.name);
    expect(execution?.receivable.documentNumber).toBe(receivable.documentNumber);
    expect(execution?.receivable.customer.name).toBe("Cliente Automação Teste");
  });

  it("catálogo de permissões inclui administração", () => {
    expect(ALL_PERMISSIONS).toContain(PERMISSIONS.USERS_MANAGE);
    expect(ALL_PERMISSIONS).toContain(PERMISSIONS.ORG_MANAGE);
  });
});
