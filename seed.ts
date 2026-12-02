import "dotenv/config";
import { PrismaClient, Prisma } from "@prisma/client";
import { hashPassword } from "../src/server/security/crypto";
import { ALL_PERMISSIONS, PERMISSION_DESCRIPTIONS, ROLE_DEFINITIONS } from "../src/server/auth/permissions";

const db = new PrismaClient();
const DEMO_PASSWORD = "Nix@2026";
const DAY = 24 * 60 * 60 * 1000;

function days(n: number): Date {
  return new Date(Date.now() + n * DAY);
}

function at9(offsetDays: number): Date {
  const d = days(offsetDays);
  return new Date(`${d.toISOString().slice(0, 10)}T12:00:00.000Z`);
}

function dec(value: number) {
  return new Prisma.Decimal(value.toFixed(2));
}

async function main() {
  console.log("Seeding NIX Open (modo demonstração)…");

  for (const key of ALL_PERMISSIONS) {
    await db.permission.upsert({
      where: { key },
      update: { description: PERMISSION_DESCRIPTIONS[key] },
      create: { key, description: PERMISSION_DESCRIPTIONS[key] },
    });
  }

  await db.organization.deleteMany({ where: { slug: "nix-demo" } });

  const org = await db.organization.create({
    data: {
      name: "NIX Open Demonstração",
      slug: "nix-demo",
      document: "55123456000190",
      settings: { demoMode: true, welcomeMessage: "Ambiente de demonstração com dados fictícios." },
    },
  });

  const roles: Record<string, string> = {};
  for (const [key, def] of Object.entries(ROLE_DEFINITIONS)) {
    const role = await db.role.create({
      data: {
        organizationId: org.id,
        key,
        name: def.name,
        permissions: { connect: def.permissions.map((p) => ({ key: p })) },
      },
    });
    roles[key] = role.id;
  }

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const admin = await db.user.create({
    data: {
      organizationId: org.id,
      roleId: roles.owner,
      name: "Marina Duarte",
      email: "admin@nixopen.com.br",
      passwordHash,
      lastLoginAt: new Date(),
    },
  });
  const finance = await db.user.create({
    data: {
      organizationId: org.id,
      roleId: roles.finance,
      name: "Rafael Lima",
      email: "financeiro@nixopen.com.br",
      passwordHash,
    },
  });
  const operator = await db.user.create({
    data: {
      organizationId: org.id,
      roleId: roles.operator,
      name: "Camila Souza",
      email: "operador@nixopen.com.br",
      passwordHash,
    },
  });
  void finance;
  void operator;

  const customersData = [
    { key: "andrade", name: "Supermercados Andrade Ltda", personType: "PJ" as const, document: "11222333000181", email: "financeiro@andrade-exemplo.com.br", phone: "+5511988776655", optOut: false },
    { key: "valeverde", name: "Metalúrgica Vale Verde S.A.", personType: "PJ" as const, document: "44555666000133", email: "contas@valeverde-exemplo.com.br", phone: "+5511977665544", optOut: false },
    { key: "horizonte", name: "Distribuidora Horizonte ME", personType: "PJ" as const, document: "77888999000122", email: "compras@horizonte-exemplo.com.br", phone: "+5511966554433", optOut: false },
    { key: "pilar", name: "Construtora Pilar Ltda", personType: "PJ" as const, document: "33222111000155", email: "financeiro@construtorapilar-exemplo.com.br", phone: "+5511955443322", optOut: false },
    { key: "beta", name: "Tech Solutions Beta Ltda", personType: "PJ" as const, document: "99888777000166", email: "adm@techbeta-exemplo.com.br", phone: "+5511944332211", optOut: false },
    { key: "paodourado", name: "Padaria Pão Dourado", personType: "PJ" as const, document: "55666777000188", email: "contato@paodourado-exemplo.com.br", phone: null, optOut: false },
    { key: "sorriso", name: "Clínica Sorriso Ltda", personType: "PJ" as const, document: "22333444000199", email: "adm@clinicasorriso-exemplo.com.br", phone: "+5511933221100", optOut: true },
    { key: "joao", name: "João Carlos Pereira", personType: "PF" as const, document: "39053344705", email: "joao.pereira@exemplo.com.br", phone: "+5511922110099", optOut: false },
  ];

  const customers: Record<string, { id: string; name: string; phone: string | null }> = {};
  for (const c of customersData) {
    const created = await db.customer.create({
      data: {
        organizationId: org.id,
        name: c.name,
        personType: c.personType,
        document: c.document,
        email: c.email,
        phone: c.phone,
        whatsappOptOut: c.optOut,
        financialOwner: "Rafael Lima",
      },
    });
    customers[c.key] = { id: created.id, name: created.name, phone: created.phone };
  }

  // ── Integrações (fictícias / simuladas) ────────────────────────────────
  await db.integration.createMany({
    data: [
      {
        organizationId: org.id,
        type: "WHATSAPP",
        provider: "meta",
        name: "WhatsApp comercial (demo)",
        status: "NOT_CONFIGURED",
        config: { integrationName: "WhatsApp comercial (demo)", displayPhone: "+55 11 4000-0000", webhookUrl: "https://sua-url-publica/api/whatsapp/webhook" },
      },
      {
        organizationId: org.id,
        type: "ERP",
        provider: "simulated",
        name: "ERP simulado (demo)",
        status: "CONFIGURED",
        config: { mode: "demo", note: "Importa clientes e títulos fictícios para demonstração." },
      },
      {
        organizationId: org.id,
        type: "PAYMENTS",
        provider: "simulated",
        name: "Pagamentos simulados (demo)",
        status: "CONFIGURED",
        config: { mode: "demo", note: "Checkout fictício local, sem movimentação financeira real." },
      },
    ],
  });

  const templates = await Promise.all([
    db.messageTemplate.create({
      data: {
        organizationId: org.id,
        name: "Lembrete de vencimento",
        waTemplateName: "lembrete_vencimento_demo",
        language: "pt_BR",
        category: "UTILITY",
        status: "APPROVED",
        bodyPreview: "Olá, {{1}}. A cobrança {{2}} no valor de {{3}} vence em breve. Se precisar de ajuda, estamos por aqui.",
      },
    }),
    db.messageTemplate.create({
      data: {
        organizationId: org.id,
        name: "Cobrança em atraso",
        waTemplateName: "cobranca_atraso_demo",
        language: "pt_BR",
        category: "UTILITY",
        status: "APPROVED",
        bodyPreview: "Olá, {{1}}. Identificamos a cobrança {{2}} em aberto no valor de {{3}}.",
      },
    }),
    db.messageTemplate.create({
      data: {
        organizationId: org.id,
        name: "Segunda via",
        waTemplateName: "segunda_via_demo",
        language: "pt_BR",
        category: "UTILITY",
        status: "PENDING",
        bodyPreview: "Olá, {{1}}. Segue a segunda via da cobrança {{2}}.",
      },
    }),
  ]);

  // ── Automações ─────────────────────────────────────────────────────────
  await db.automationRule.createMany({
    data: [
      {
        organizationId: org.id,
        name: "Lembrete antes do vencimento",
        type: "PRE_DUE_REMINDER",
        enabled: true,
        priority: 10,
        config: {
          daysBefore: 3,
          minIntervalHours: 24,
          allowedHoursStart: 8,
          allowedHoursEnd: 20,
          maxAttempts: 3,
          channels: ["WHATSAPP"],
          templateId: templates[0].id,
          negotiation: { maxDiscountPercent: 10, maxInstallments: 3, maxExtensionDays: 15, minInstallmentAmount: 50 },
        },
      },
      {
        organizationId: org.id,
        name: "Cobrança após vencimento",
        type: "POST_DUE_COLLECTION",
        enabled: true,
        priority: 20,
        config: {
          daysAfter: 1,
          repeatEveryDays: 3,
          minIntervalHours: 24,
          allowedHoursStart: 8,
          allowedHoursEnd: 20,
          maxAttempts: 4,
          escalateAfterDays: 10,
          stopOnStatuses: ["PAID", "CANCELLED", "PROMISED", "DISPUTED", "AWAITING_APPROVAL", "HUMAN_REVIEW"],
          channels: ["WHATSAPP"],
          templateId: templates[1].id,
          negotiation: { maxDiscountPercent: 10, maxInstallments: 3, maxExtensionDays: 15, minInstallmentAmount: 50 },
        },
      },
    ],
  });

  // ── Cobranças ──────────────────────────────────────────────────────────
  type SeedReceivable = {
    customerKey: string;
    documentNumber: string;
    description: string;
    amount: number;
    dueInDays: number;
    issueInDays: number;
    status: Prisma.ReceivableCreateInput["status"];
  };

  const receivableSeeds: SeedReceivable[] = [
    { customerKey: "andrade", documentNumber: "NF-4521", description: "Fornecimento de embalagens — lote 12", amount: 8450.9, dueInDays: -22, issueInDays: -52, status: "OVERDUE" },
    { customerKey: "andrade", documentNumber: "NF-4610", description: "Frete e logística — NF 4521", amount: 2380.0, dueInDays: 6, issueInDays: -24, status: "UPCOMING" },
    { customerKey: "andrade", documentNumber: "NF-4300", description: "Reposição de estoque — pedido 889", amount: 3120.5, dueInDays: -45, issueInDays: -75, status: "PAID" },
    { customerKey: "valeverde", documentNumber: "CT-88/2026", description: "Manutenção industrial — contrato 88", amount: 14900.0, dueInDays: -9, issueInDays: -39, status: "IN_COLLECTION" },
    { customerKey: "valeverde", documentNumber: "CT-90/2026", description: "Peças de reposição — pedido 115", amount: 5600.0, dueInDays: -30, issueInDays: -60, status: "IN_NEGOTIATION" },
    { customerKey: "horizonte", documentNumber: "NF-8891", description: "Pedido 8891 — materiais de escritório", amount: 1290.45, dueInDays: 12, issueInDays: -18, status: "UPCOMING" },
    { customerKey: "horizonte", documentNumber: "NF-9034", description: "Pedido 9034 — materiais de limpeza", amount: 640.0, dueInDays: -3, issueInDays: -33, status: "OVERDUE" },
    { customerKey: "horizonte", documentNumber: "NF-9100", description: "Pedido 9100 — papelaria", amount: 380.0, dueInDays: -1, issueInDays: -31, status: "PARTIALLY_PAID" },
    { customerKey: "pilar", documentNumber: "OB-221", description: "Obra Vila Nova — medição 3", amount: 27800.0, dueInDays: -12, issueInDays: -42, status: "PROMISED" },
    { customerKey: "pilar", documentNumber: "OB-230", description: "Obra Vila Nova — medição 4", amount: 15400.0, dueInDays: -60, issueInDays: -90, status: "AWAITING_APPROVAL" },
    { customerKey: "beta", documentNumber: "LIC-2026-01", description: "Licença anual de software", amount: 9800.0, dueInDays: 20, issueInDays: -10, status: "UPCOMING" },
    { customerKey: "beta", documentNumber: "SRV-118", description: "Serviço de implantação", amount: 4500.0, dueInDays: -18, issueInDays: -48, status: "DISPUTED" },
    { customerKey: "paodourado", documentNumber: "NF-7712", description: "Insumos de panificação", amount: 890.3, dueInDays: -7, issueInDays: -37, status: "HUMAN_REVIEW" },
    { customerKey: "sorriso", documentNumber: "NF-5540", description: "Equipamentos odontológicos", amount: 6200.0, dueInDays: -35, issueInDays: -65, status: "OVERDUE" },
    { customerKey: "joao", documentNumber: "REC-118", description: "Consultoria avulsa", amount: 1200.0, dueInDays: -5, issueInDays: -35, status: "CANCELLED" },
    { customerKey: "joao", documentNumber: "REC-120", description: "Consultoria avulsa — retainer", amount: 2400.0, dueInDays: -15, issueInDays: -45, status: "PROMISED" },
  ];

  const receivables: Record<string, { id: string; amount: number }> = {};
  for (const [index, r] of receivableSeeds.entries()) {
    const customer = customers[r.customerKey];
    const created = await db.receivable.create({
      data: {
        organizationId: org.id,
        customerId: customer.id,
        documentNumber: r.documentNumber,
        description: r.description,
        originalAmount: dec(r.amount),
        updatedAmount: dec(r.amount),
        paidAmount: dec(r.status === "PAID" ? r.amount : r.status === "PARTIALLY_PAID" ? 140 : 0),
        issueDate: days(r.issueInDays),
        dueDate: at9(r.dueInDays),
        status: r.status,
        origin: index % 3 === 0 ? "simulated_erp" : "manual",
        financialOwner: "Rafael Lima",
        assignedToId: index % 4 === 0 ? admin.id : null,
        lastInteractionAt: days(-Math.abs(r.dueInDays) % 12),
      },
    });
    receivables[r.documentNumber] = { id: created.id, amount: r.amount };
  }

  // Pagamentos confirmados
  await db.paymentTransaction.create({
    data: {
      organizationId: org.id,
      receivableId: receivables["NF-4300"].id,
      customerId: customers.andrade.id,
      provider: "simulated",
      externalId: "sim_pay_nf4300",
      idempotencyKey: "seed:pay:nf4300",
      method: "PIX",
      amount: dec(3120.5),
      status: "CONFIRMED",
      paidAt: days(-40),
      rawPayload: { seeded: true },
    },
  });
  await db.paymentTransaction.create({
    data: {
      organizationId: org.id,
      receivableId: receivables["NF-9100"].id,
      customerId: customers.horizonte.id,
      provider: "simulated",
      externalId: "sim_pay_nf9100",
      idempotencyKey: "seed:pay:nf9100",
      method: "PIX",
      amount: dec(140),
      status: "CONFIRMED",
      paidAt: days(-2),
      rawPayload: { seeded: true },
    },
  });

  // Promessas
  const promisePilar = await db.paymentPromise.create({
    data: {
      organizationId: org.id,
      receivableId: receivables["OB-221"].id,
      customerId: customers.pilar.id,
      promisedAmount: dec(27800),
      promisedDate: at9(4),
      status: "OPEN",
      source: "agent",
      notes: "Cliente prometeu pagar após recebimento do cliente final.",
    },
  });
  const followJob = await db.job.create({
    data: {
      organizationId: org.id,
      type: "promise_followup",
      payload: { promiseId: promisePilar.id },
      runAt: at9(4),
      dedupeKey: `promise:${promisePilar.id}:followup`,
    },
  });
  await db.paymentPromise.update({ where: { id: promisePilar.id }, data: { followUpJobId: followJob.id } });

  await db.paymentPromise.create({
    data: {
      organizationId: org.id,
      receivableId: receivables["REC-120"].id,
      customerId: customers.joao.id,
      promisedAmount: dec(2400),
      promisedDate: at9(2),
      status: "OPEN",
      source: "agent",
      notes: "Promessa registrada via WhatsApp.",
    },
  });

  // Negociação aprovada (parcelamento)
  await db.negotiation.create({
    data: {
      organizationId: org.id,
      receivableId: receivables["CT-90/2026"].id,
      customerId: customers.valeverde.id,
      kind: "INSTALLMENT",
      status: "APPROVED",
      createdBy: "agent",
      proposal: {
        installments: [
          { number: 1, dueDate: days(10).toISOString().slice(0, 10), amount: 1866.67 },
          { number: 2, dueDate: days(40).toISOString().slice(0, 10), amount: 1866.67 },
          { number: 3, dueDate: days(70).toISOString().slice(0, 10), amount: 1866.66 },
        ],
        totalAmount: 5600,
      },
      justification: "Cliente solicitou parcelamento em 3x, dentro da política.",
      validUntil: days(6),
    },
  });

  // Aprovação pendente (desconto acima do limite) + negociação
  const discountApproval = await db.approvalRequest.create({
    data: {
      organizationId: org.id,
      kind: "DISCOUNT",
      receivableId: receivables["OB-230"].id,
      customerId: customers.pilar.id,
      requestedBy: "agent",
      justification: "Cliente pediu 20% de desconto; acima do limite automático de 10%.",
      payload: { discountPercent: 20, originalOutstanding: 15400, newAmount: 12320 },
      expiresAt: days(5),
    },
  });
  await db.negotiation.create({
    data: {
      organizationId: org.id,
      receivableId: receivables["OB-230"].id,
      customerId: customers.pilar.id,
      kind: "DISCOUNT",
      status: "AWAITING_APPROVAL",
      createdBy: "agent",
      approvalRequestId: discountApproval.id,
      proposal: { discountPercent: 20, newAmount: 12320, maxDiscountPercent: 10 },
      justification: "Desconto acima do limite automático.",
      validUntil: days(5),
    },
  });

  // Contestação
  await db.approvalRequest.create({
    data: {
      organizationId: org.id,
      kind: "MANUAL_ACTION",
      receivableId: receivables["SRV-118"].id,
      customerId: customers.beta.id,
      requestedBy: "agent",
      justification: "Contestação registrada pelo cliente: “não reconheço esse serviço”.",
      payload: { tipo: "contestacao" },
      expiresAt: days(6),
    },
  });

  // Opt-out
  await db.optOutRecord.create({
    data: {
      organizationId: org.id,
      customerId: customers.sorriso.id,
      phone: customers.sorriso.phone,
      reason: "Solicitou interrupção via WhatsApp",
      source: "whatsapp",
    },
  });

  // ── Conversas de demonstração ──────────────────────────────────────────
  async function conversationWithMessages(params: {
    customerKey: string;
    channel: "WHATSAPP" | "WHATSAPP_SIMULATOR";
    mode: "AGENT" | "HUMAN";
    phone: string | null;
    messages: Array<{ direction: "INBOUND" | "OUTBOUND"; body: string; minutesAgo: number; intent?: string; author: "AGENT" | "HUMAN" | "CUSTOMER" | "SYSTEM"; type?: "TEXT" | "SYSTEM" }>;
  }) {
    const customer = customers[params.customerKey];
    const latest = Math.min(...params.messages.map((m) => m.minutesAgo));
    const lastInbound = params.messages.filter((m) => m.direction === "INBOUND").map((m) => m.minutesAgo);
    const lastOutbound = params.messages.filter((m) => m.direction === "OUTBOUND").map((m) => m.minutesAgo);
    const conversation = await db.conversation.create({
      data: {
        organizationId: org.id,
        customerId: customer.id,
        channel: params.channel,
        mode: params.mode,
        phone: params.phone,
        lastMessageAt: days(-latest / (24 * 60)),
        lastInboundAt: lastInbound.length ? days(-Math.min(...lastInbound) / (24 * 60)) : null,
        lastOutboundAt: lastOutbound.length ? days(-Math.min(...lastOutbound) / (24 * 60)) : null,
        unreadCount: 0,
      },
    });
    for (const m of params.messages) {
      await db.message.create({
        data: {
          organizationId: org.id,
          conversationId: conversation.id,
          customerId: customer.id,
          direction: m.direction,
          channel: params.channel,
          type: m.type ?? "TEXT",
          body: m.body,
          status: m.direction === "INBOUND" ? "RECEIVED" : "SENT",
          author: m.author,
          intent: m.intent ?? null,
          externalId: `seed_${conversation.id}_${m.minutesAgo}_${m.direction}`,
          createdAt: days(-m.minutesAgo / (24 * 60)),
        },
      });
    }
    return conversation;
  }

  const convAndrade = await conversationWithMessages({
    customerKey: "andrade",
    channel: "WHATSAPP_SIMULATOR",
    mode: "AGENT",
    phone: customers.andrade.phone,
    messages: [
      { direction: "OUTBOUND", body: `Olá, Ana! Identificamos em aberto a cobrança NF-4521 no valor de R$ 8.450,90, vencida em ${at9(-22).toLocaleDateString("pt-BR")}. Se já pagou, envie o comprovante por aqui. — NIX Open Demonstração`, minutesAgo: 2880, author: "AGENT" },
      { direction: "INBOUND", body: "Bom dia! Posso pagar na sexta que vem, pode ser?", minutesAgo: 2875, intent: "PAYMENT_PROMISE", author: "CUSTOMER" },
      { direction: "OUTBOUND", body: "Combinado! Registrei a promessa de pagamento de R$ 8.450,90 para sexta-feira. Vou acompanhar e, se precisar, falo com você nessa data.", minutesAgo: 2874, author: "AGENT" },
      { direction: "INBOUND", body: "Pode me mandar o link do pix?", minutesAgo: 120, intent: "PAYMENT_LINK", author: "CUSTOMER" },
      { direction: "OUTBOUND", body: "Claro! Aqui está o link para pagamento via Pix da cobrança NF-4521: http://localhost:3000/pagamento-simulado/sim_nao_validado — valor R$ 8.450,90.", minutesAgo: 119, author: "AGENT" },
    ],
  });

  await conversationWithMessages({
    customerKey: "valeverde",
    channel: "WHATSAPP_SIMULATOR",
    mode: "HUMAN",
    phone: customers.valeverde.phone,
    messages: [
      { direction: "OUTBOUND", body: "Olá, Bruno! Identificamos em aberto a cobrança CT-88/2026 no valor de R$ 14.900,00. Como podemos ajudar?", minutesAgo: 600, author: "AGENT" },
      { direction: "INBOUND", body: "Quero falar com um atendente humano sobre esse valor.", minutesAgo: 40, intent: "HUMAN_HANDOFF", author: "CUSTOMER" },
      { direction: "OUTBOUND", body: "Claro. Encaminhei sua conversa para um atendente humano — nosso time responde em horário comercial.", minutesAgo: 39, author: "AGENT" },
      { direction: "OUTBOUND", body: "Conversa assumida por um atendente humano.", minutesAgo: 38, author: "SYSTEM", type: "SYSTEM" },
    ],
  });

  await conversationWithMessages({
    customerKey: "horizonte",
    channel: "WHATSAPP_SIMULATOR",
    mode: "AGENT",
    phone: customers.horizonte.phone,
    messages: [
      { direction: "INBOUND", body: "Sobre o pedido 9034: vocês cobraram a mais. O valor correto era R$ 590,00.", minutesAgo: 300, intent: "AMOUNT_QUESTION", author: "CUSTOMER" },
      { direction: "OUTBOUND", body: "Obrigado pelo retorno! A cobrança NF-9034 está registrada em R$ 640,00. Vou encaminhar sua observação sobre o valor de R$ 590,00 para análise do time financeiro.", minutesAgo: 299, author: "AGENT" },
    ],
  });

  await conversationWithMessages({
    customerKey: "sorriso",
    channel: "WHATSAPP_SIMULATOR",
    mode: "AGENT",
    phone: customers.sorriso.phone,
    messages: [
      { direction: "OUTBOUND", body: "Olá! Identificamos a cobrança NF-5540 em aberto no valor de R$ 6.200,00.", minutesAgo: 900, author: "AGENT" },
      { direction: "INBOUND", body: "Não quero mais receber mensagens, por favor.", minutesAgo: 100, intent: "OPT_OUT", author: "CUSTOMER" },
      { direction: "OUTBOUND", body: "Entendido. Registrei que você não deseja mais receber mensagens por este canal e não enviaremos novas cobranças por aqui. Se precisar de algo, é só chamar.", minutesAgo: 99, author: "AGENT" },
    ],
  });

  // Agent run de exemplo (rastreabilidade)
  const lastInbound = await db.message.findFirst({
    where: { conversationId: convAndrade.id, direction: "INBOUND" },
    orderBy: { createdAt: "desc" },
  });
  if (lastInbound) {
    const run = await db.agentRun.create({
      data: {
        organizationId: org.id,
        conversationId: convAndrade.id,
        messageId: lastInbound.id,
        receivableId: receivables["NF-4521"].id,
        provider: "mock",
        model: "nix-mock-deterministic",
        status: "COMPLETED",
        intent: "PAYMENT_LINK",
        intentConfidence: new Prisma.Decimal("0.850"),
        inputSummary: lastInbound.body,
        outputSummary: "Link de pagamento Pix enviado com dados do backend.",
        latencyMs: 42,
        createdAt: days(-119 / (24 * 60)),
      },
    });
    await db.agentToolCall.createMany({
      data: [
        { organizationId: org.id, runId: run.id, toolName: "consultar_cobrancas", permission: "agent.receivables.read", status: "success", input: {}, output: { total: 2 }, durationMs: 8 },
        { organizationId: org.id, runId: run.id, toolName: "gerar_link_pagamento", permission: "agent.payments.write", status: "success", input: { receivableId: receivables["NF-4521"].id }, output: { link: "simulado" }, durationMs: 14 },
      ],
    });
  }

  // Auditoria de exemplo
  await db.auditLog.createMany({
    data: [
      { organizationId: org.id, actorType: "system", action: "seed.demo_dataset_created", entityType: "organization", entityId: org.id, after: { demo: true } },
      { organizationId: org.id, actorType: "agent", action: "promise.created", entityType: "payment_promise", entityId: promisePilar.id, after: { source: "agent" } },
    ],
  });

  console.log("\n──────────────────────────────────────────────");
  console.log("NIX Open — dados de demonstração criados");
  console.log(`Organização: ${org.name} (slug: nix-demo)`);
  console.log("Acessos:");
  console.log(`  admin@nixopen.com.br / ${DEMO_PASSWORD} (Proprietário)`);
  console.log(`  financeiro@nixopen.com.br / ${DEMO_PASSWORD} (Financeiro)`);
  console.log(`  operador@nixopen.com.br / ${DEMO_PASSWORD} (Operador)`);
  console.log("──────────────────────────────────────────────\n");
}

main()
  .catch((error) => {
    console.error("Falha no seed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
