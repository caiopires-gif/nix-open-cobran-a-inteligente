export const PERMISSIONS = {
  ORG_MANAGE: "org.manage",
  USERS_MANAGE: "users.manage",
  CUSTOMERS_READ: "customers.read",
  CUSTOMERS_WRITE: "customers.write",
  RECEIVABLES_READ: "receivables.read",
  RECEIVABLES_WRITE: "receivables.write",
  PAYMENTS_READ: "payments.read",
  PAYMENTS_WRITE: "payments.write",
  CONVERSATIONS_READ: "conversations.read",
  CONVERSATIONS_WRITE: "conversations.write",
  AUTOMATIONS_READ: "automations.read",
  AUTOMATIONS_WRITE: "automations.write",
  APPROVALS_READ: "approvals.read",
  APPROVALS_DECIDE: "approvals.decide",
  INTEGRATIONS_READ: "integrations.read",
  INTEGRATIONS_WRITE: "integrations.write",
  REPORTS_READ: "reports.read",
  AUDIT_READ: "audit.read",
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: PermissionKey[] = Object.values(PERMISSIONS);

export const PERMISSION_DESCRIPTIONS: Record<PermissionKey, string> = {
  [PERMISSIONS.ORG_MANAGE]: "Gerenciar dados da organização",
  [PERMISSIONS.USERS_MANAGE]: "Gerenciar usuários e papéis",
  [PERMISSIONS.CUSTOMERS_READ]: "Visualizar clientes",
  [PERMISSIONS.CUSTOMERS_WRITE]: "Criar e editar clientes",
  [PERMISSIONS.RECEIVABLES_READ]: "Visualizar cobranças",
  [PERMISSIONS.RECEIVABLES_WRITE]: "Criar e editar cobranças",
  [PERMISSIONS.PAYMENTS_READ]: "Visualizar pagamentos",
  [PERMISSIONS.PAYMENTS_WRITE]: "Criar cobranças de pagamento e simular liquidações",
  [PERMISSIONS.CONVERSATIONS_READ]: "Visualizar conversas",
  [PERMISSIONS.CONVERSATIONS_WRITE]: "Responder e assumir conversas",
  [PERMISSIONS.AUTOMATIONS_READ]: "Visualizar automações",
  [PERMISSIONS.AUTOMATIONS_WRITE]: "Criar e editar automações",
  [PERMISSIONS.APPROVALS_READ]: "Visualizar aprovações",
  [PERMISSIONS.APPROVALS_DECIDE]: "Aprovar ou rejeitar operações",
  [PERMISSIONS.INTEGRATIONS_READ]: "Visualizar integrações",
  [PERMISSIONS.INTEGRATIONS_WRITE]: "Configurar integrações",
  [PERMISSIONS.REPORTS_READ]: "Acessar relatórios",
  [PERMISSIONS.AUDIT_READ]: "Acessar logs de auditoria",
};

export const ROLE_DEFINITIONS: Record<string, { name: string; permissions: PermissionKey[] }> = {
  owner: {
    name: "Proprietário",
    permissions: ALL_PERMISSIONS,
  },
  admin: {
    name: "Administrador",
    permissions: ALL_PERMISSIONS.filter((p) => p !== PERMISSIONS.ORG_MANAGE),
  },
  finance: {
    name: "Financeiro",
    permissions: [
      PERMISSIONS.CUSTOMERS_READ,
      PERMISSIONS.CUSTOMERS_WRITE,
      PERMISSIONS.RECEIVABLES_READ,
      PERMISSIONS.RECEIVABLES_WRITE,
      PERMISSIONS.PAYMENTS_READ,
      PERMISSIONS.PAYMENTS_WRITE,
      PERMISSIONS.CONVERSATIONS_READ,
      PERMISSIONS.CONVERSATIONS_WRITE,
      PERMISSIONS.AUTOMATIONS_READ,
      PERMISSIONS.APPROVALS_READ,
      PERMISSIONS.APPROVALS_DECIDE,
      PERMISSIONS.INTEGRATIONS_READ,
      PERMISSIONS.REPORTS_READ,
    ],
  },
  operator: {
    name: "Operador de cobrança",
    permissions: [
      PERMISSIONS.CUSTOMERS_READ,
      PERMISSIONS.RECEIVABLES_READ,
      PERMISSIONS.PAYMENTS_READ,
      PERMISSIONS.CONVERSATIONS_READ,
      PERMISSIONS.CONVERSATIONS_WRITE,
      PERMISSIONS.APPROVALS_READ,
      PERMISSIONS.REPORTS_READ,
    ],
  },
  viewer: {
    name: "Consulta",
    permissions: [
      PERMISSIONS.CUSTOMERS_READ,
      PERMISSIONS.RECEIVABLES_READ,
      PERMISSIONS.PAYMENTS_READ,
      PERMISSIONS.CONVERSATIONS_READ,
      PERMISSIONS.REPORTS_READ,
    ],
  },
};
