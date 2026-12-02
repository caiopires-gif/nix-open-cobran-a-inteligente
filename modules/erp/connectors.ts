import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { AppError, ValidationError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { decryptJson } from "@/server/security/crypto";
import type { IntegrationSecrets } from "@/server/modules/integrations/service";

export type ErpSyncResult = {
  customersCreated: number;
  customersUpdated: number;
  receivablesCreated: number;
  messages: string[];
};

export type ConnectorContext = {
  organizationId: string;
  integrationId: string;
  config: Record<string, unknown>;
  secrets: IntegrationSecrets;
};

export interface ErpConnector {
  readonly key: string;
  readonly label: string;
  healthCheck(ctx: ConnectorContext): Promise<{ ok: boolean; message: string }>;
  importCustomers(ctx: ConnectorContext): Promise<{ created: number; updated: number }>;
  importReceivables(ctx: ConnectorContext): Promise<{ created: number; updated: number }>;
}

function simulatedDataset(organizationId: string) {
  const suffix = organizationId.slice(-4).toUpperCase();
  return [
    {
      name: `Supermercados Andrade ${suffix}`,
      document: `112223330001${String(Math.abs(hash(organizationId)) % 100).padStart(2, "0")}`.slice(0, 14),
      email: "financeiro@andrade-exemplo.com.br",
      phone: "+5511988776655",
      receivables: [
        { number: `SIM-${suffix}-1001`, description: "Fornecimento de embalagens — lote 12", amount: 8450.9, dueInDays: -22, issueInDays: -52 },
        { number: `SIM-${suffix}-1002`, description: "Frete e logística — NF 4521", amount: 2380.0, dueInDays: 6, issueInDays: -24 },
      ],
    },
    {
      name: `Metalúrgica Vale Verde ${suffix}`,
      document: `445556660001${String(Math.abs(hash(organizationId + "b")) % 100).padStart(2, "0")}`.slice(0, 14),
      email: "contas@valeverde-exemplo.com.br",
      phone: "+5511977665544",
      receivables: [
        { number: `SIM-${suffix}-2001`, description: "Manutenção industrial — contrato 88", amount: 14900.0, dueInDays: -9, issueInDays: -39 },
      ],
    },
    {
      name: `Distribuidora Horizonte ${suffix}`,
      document: `778889990001${String(Math.abs(hash(organizationId + "c")) % 100).padStart(2, "0")}`.slice(0, 14),
      email: "compras@horizonte-exemplo.com.br",
      phone: "+5511966554433",
      receivables: [
        { number: `SIM-${suffix}-3001`, description: "Pedido 8891 — materiais de escritório", amount: 1290.45, dueInDays: 12, issueInDays: -18 },
        { number: `SIM-${suffix}-3002`, description: "Pedido 9034 — materiais de limpeza", amount: 640.0, dueInDays: -3, issueInDays: -33 },
      ],
    },
  ];
}

function hash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i += 1) h = (Math.imul(31, h) + value.charCodeAt(i)) | 0;
  return h;
}

/**
 * Conector simulado (demo): importa clientes e títulos fictícios de forma idempotente.
 * Nunca representa dados reais — origem fica registrada como "simulated_erp".
 */
export const simulatedErp: ErpConnector = {
  key: "simulated",
  label: "ERP simulado (demo)",
  async healthCheck() {
    return { ok: true, message: "Conector simulado operacional. Nenhum dado real é usado." };
  },
  async importCustomers({ organizationId }) {
    let created = 0;
    let updated = 0;
    for (const item of simulatedDataset(organizationId)) {
      const existing = await db.customer.findFirst({
        where: { organizationId, document: item.document },
      });
      if (existing) {
        await db.customer.update({
          where: { id: existing.id },
          data: { name: item.name, email: item.email, phone: item.phone },
        });
        updated += 1;
      } else {
        await db.customer.create({
          data: {
            organizationId,
            name: item.name,
            personType: "PJ",
            document: item.document,
            email: item.email,
            phone: item.phone,
            externalErpId: `sim:${item.document}`,
          },
        });
        created += 1;
      }
    }
    return { created, updated };
  },
  async importReceivables({ organizationId }) {
    let created = 0;
    let updated = 0;
    const now = Date.now();
    for (const item of simulatedDataset(organizationId)) {
      const customer = await db.customer.findFirst({
        where: { organizationId, document: item.document },
      });
      if (!customer) continue;
      for (const r of item.receivables) {
        const dueDate = new Date(now + r.dueInDays * 24 * 60 * 60 * 1000);
        const issueDate = new Date(now + r.issueInDays * 24 * 60 * 60 * 1000);
        const existing = await db.receivable.findFirst({
          where: { organizationId, customerId: customer.id, documentNumber: r.number },
        });
        if (existing) {
          await db.receivable.update({
            where: { id: existing.id },
            data: {
              originalAmount: new Prisma.Decimal(r.amount.toFixed(2)),
              updatedAmount: new Prisma.Decimal(r.amount.toFixed(2)),
              description: r.description,
            },
          });
          updated += 1;
        } else {
          await db.receivable.create({
            data: {
              organizationId,
              customerId: customer.id,
              documentNumber: r.number,
              description: r.description,
              originalAmount: new Prisma.Decimal(r.amount.toFixed(2)),
              updatedAmount: new Prisma.Decimal(r.amount.toFixed(2)),
              issueDate,
              dueDate,
              status: dueDate < new Date() ? "OVERDUE" : "UPCOMING",
              origin: "simulated_erp",
              erpId: `sim:${r.number}`,
            },
          });
          created += 1;
        }
      }
    }
    return { created, updated };
  },
};

function notImplemented(key: string, label: string, requirements: string[]): ErpConnector {
  const missing = () =>
    new AppError(
      `Conector ${label} não ativado: faltam credenciais e mapeamento da API oficial. Requisitos: ${requirements.join("; ")}.`,
      501,
      "connector_not_implemented",
      { provider: key, requirements },
    );
  return {
    key,
    label,
    async healthCheck() {
      return { ok: false, message: `Não ativado. Requisitos: ${requirements.join("; ")}.` };
    },
    async importCustomers() {
      throw missing();
    },
    async importReceivables() {
      throw missing();
    },
  };
}

/**
 * Estruturas preparadas para integrações reais. Nenhum endpoint é inventado:
 * cada conector deve ser completado com a documentação oficial do fornecedor
 * e testado com credenciais reais antes de ser habilitado (ver docs/CONECTORES.md).
 */
export const omieConnector = notImplemented("omie", "Omie", [
  "App Key e App Secret (Omie)",
  "Mapeamento dos métodos de contas a receber da API oficial",
]);
export const sapConnector = notImplemented("sap", "SAP", [
  "Base URL do serviço OData/S4HANA",
  "Credenciais OAuth/service user",
  "Mapeamento de Business Partners e A/R invoices",
]);
export const totvsConnector = notImplemented("tovs", "TOTVS", [
  "Endpoint do Protheus/fluig conforme produto contratado",
  "Credenciais e mapeamento dos títulos (SE1)",
]);
export const sankhyaConnector = notImplemented("sankhya", "Sankhya", [
  "URL do gateway e credenciais",
  "Mapeamento de parceiros e financeiros (TGFFIN)",
]);
export const genericRestConnector = notImplemented("generic_rest", "API REST genérica", [
  "URL base, método de autenticação e esquema de dados",
  "Mapeamento de clientes e títulos",
]);

export const erpConnectors: Record<string, ErpConnector> = {
  simulated: simulatedErp,
  omie: omieConnector,
  sap: sapConnector,
  tovs: totvsConnector,
  sankhya: sankhyaConnector,
  generic_rest: genericRestConnector,
};

export function getErpConnector(key: string): ErpConnector {
  const connector = erpConnectors[key];
  if (!connector) throw new ValidationError(`Conector ERP desconhecido: ${key}.`);
  return connector;
}

export async function syncErpIntegration(integrationId: string, actorId?: string) {
  const integration = await db.integration.findUnique({
    where: { id: integrationId },
    include: { organization: true },
  });
  if (!integration || integration.type !== "ERP") throw new AppError("Integração ERP não encontrada.", 404);
  const connector = getErpConnector(integration.provider);
  const ctx: ConnectorContext = {
    organizationId: integration.organizationId,
    integrationId: integration.id,
    config: (integration.config as Record<string, unknown>) ?? {},
    secrets: decryptJson<IntegrationSecrets>(integration.secretsEncrypted) ?? {},
  };
  const health = await connector.healthCheck(ctx);
  if (!health.ok) {
    await db.integration.update({
      where: { id: integration.id },
      data: { status: "ERROR", lastError: health.message },
    });
    throw new AppError(health.message, 501, "connector_unavailable");
  }
  const customers = await connector.importCustomers(ctx);
  const receivables = await connector.importReceivables(ctx);
  await db.integration.update({
    where: { id: integration.id },
    data: { status: "CONNECTED", lastError: null },
  });
  await logAudit({
    organizationId: integration.organizationId,
    actorType: actorId ? "user" : "system",
    actorId: actorId ?? null,
    action: "erp.sync_completed",
    entityType: "integration",
    entityId: integration.id,
    after: { provider: integration.provider, customers, receivables },
  });
  return {
    connectionName: integration.name,
    provider: integration.provider,
    customersCreated: customers.created,
    customersUpdated: customers.updated,
    receivablesCreated: receivables.created,
    messages: [
      `${customers.created} cliente(s) criado(s), ${customers.updated} atualizado(s).`,
      `${receivables.created} título(s) criado(s), ${receivables.updated} atualizado(s).`,
    ],
  } satisfies ErpSyncResult & { connectionName: string; provider: string };
}
