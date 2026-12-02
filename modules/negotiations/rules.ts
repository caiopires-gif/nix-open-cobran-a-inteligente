import { db } from "@/server/db";

export type NegotiationRules = {
  maxDiscountPercent: number;
  maxInstallments: number;
  maxExtensionDays: number;
  minInstallmentAmount: number;
  maxPromiseDays: number;
};

export const DEFAULT_NEGOTIATION_RULES: NegotiationRules = {
  maxDiscountPercent: 10,
  maxInstallments: 3,
  maxExtensionDays: 15,
  minInstallmentAmount: 50,
  maxPromiseDays: 90,
};

/** Regras vêm do backend (configuração da empresa), nunca do texto do cliente ou do LLM. */
export async function getNegotiationRules(organizationId: string): Promise<NegotiationRules> {
  const organization = await db.organization.findUnique({
    where: { id: organizationId },
    select: { settings: true },
  });
  const orgSettings = (organization?.settings ?? {}) as { negotiation?: Partial<NegotiationRules> };
  if (orgSettings.negotiation && Object.keys(orgSettings.negotiation).length > 0) {
    return { ...DEFAULT_NEGOTIATION_RULES, ...orgSettings.negotiation };
  }

  const rule = await db.automationRule.findFirst({
    where: { organizationId, enabled: true },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
  });
  const config = (rule?.config ?? {}) as { negotiation?: Partial<NegotiationRules> };
  return { ...DEFAULT_NEGOTIATION_RULES, ...(config.negotiation ?? {}) };
}
