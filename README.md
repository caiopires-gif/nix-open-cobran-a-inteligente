# NIX Open — Agente de Cobrança Inteligente

SaaS multi-tenant para cobrança B2B integrada a WhatsApp Business (Cloud API oficial), e-mail
corporativo, ERPs, bancos/adquirentes e IA, com aprovação humana para negociações fora de política.

> **Modo demonstração:** o projeto nasce com dados fictícios e integrações simuladas.
> Nenhum dado é real e nenhuma mensagem sai para números reais enquanto `WHATSAPP_MODE=simulator`.
> O que está implementado, simulado e pendente está em [docs/IMPLEMENTADO_SIMULADO_PENDENTE.md](docs/IMPLEMENTADO_SIMULADO_PENDENTE.md).

## Stack

| Camada | Escolha |
| --- | --- |
| Web | Next.js 15 (App Router) + React 19 + TypeScript + Tailwind CSS 4 |
| API | Route Handlers do Next.js (mesma base, sessão HttpOnly) |
| Banco | PostgreSQL 17 + Prisma 6 (migrações versionadas) |
| Fila | Tabela `Job` no Postgres com `FOR UPDATE SKIP LOCKED`, backoff e dead-letter |
| Worker | Processo Node separado (`npm run worker`) |
| IA | Abstração multi-provedor: `mock` (padrão), OpenAI, Anthropic, Google |
| WhatsApp | Cloud API oficial (Graph v22.0) + simulador interno |

## Requisitos

- Node.js 22+ (o repositório foi validado com Node 24)
- npm 10+
- PostgreSQL 17 (local, Docker ou cluster embutido para desenvolvimento)

## Instalação (passo a passo)

```bash
npm install
cp .env.example .env     # ajuste DATABASE_URL e SECRETS_ENCRYPTION_KEY
```

### 1. Banco de dados

Opção A — Docker:

```bash
docker compose up -d db
```

Opção B — Postgres embutido (sem Docker):

```bash
npm run dev:db           # sobe Postgres 17 em .tmp/pgdata, porta 5432
```

O cluster embutido é criado em UTF-8 e timezone UTC (necessário para acentos/emoji e para a fila).

### 2. Migrações e dados de demonstração

```bash
npm run db:deploy        # aplica migrações
npm run db:seed          # cria empresa demo, usuários, clientes, títulos etc.
```

### 3. Aplicação

```bash
npm run build && npm start   # produção local
# ou
npm run dev                  # desenvolvimento
```

Acesse `http://localhost:3000` e entre com:

| Usuário | E-mail | Senha | Papel |
| --- | --- | --- | --- |
| Marina Duarte | `admin@nixopen.com.br` | `Nix@2026` | Proprietário |
| Rafael Lima | `financeiro@nixopen.com.br` | `Nix@2026` | Financeiro |
| Camila Souza | `operador@nixopen.com.br` | `Nix@2026` | Operador |

### 4. Worker (automações, follow-ups, manutenção)

```bash
npm run worker
```

Sem o worker, mensagens de automação, follow-ups de promessa e a varredura periódica não rodam
(as respostas do agente em conversas continuam funcionando pelo fluxo síncrono).

## Variáveis de ambiente

Todas em `.env` (modelo em `.env.example`). Validação em `src/lib/env.ts`.

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `DATABASE_URL` | sim | Conexão PostgreSQL |
| `SECRETS_ENCRYPTION_KEY` | sim | base64 de 32 bytes (AES-256-GCM) para segredos de integrações. **Gere outra em produção** (`openssl rand -base64 32`) |
| `APP_URL` | sim | URL pública (links de pagamento, webhooks) |
| `LLM_PROVIDER` | não | `mock` (padrão) \| `openai` \| `anthropic` \| `google` |
| `LLM_MODEL` | não | Modelo do provedor escolhido |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GOOGLE_AI_API_KEY` | não | Chaves dos provedores (somente backend) |
| `LLM_MAX_TOKENS` / `LLM_TIMEOUT_MS` | não | Limites de custo/latência |
| `WHATSAPP_MODE` | não | `simulator` (padrão) \| `cloud` |
| `WORKER_POLL_MS` | não | Intervalo de polling do worker (padrão 2000 ms) |
| `WORKER_LOCK_SECONDS` | não | Tempo até um job travado voltar à fila (padrão 120 s) |

Segredos cadastrados pela tela **Integrações** são criptografados com `SECRETS_ENCRYPTION_KEY`
e nunca retornam ao navegador.

## Scripts

| Comando | Função |
| --- | --- |
| `npm run dev` / `npm run build && npm start` | Web |
| `npm run dev:db` | Postgres embutido de desenvolvimento |
| `npm run db:migrate` / `db:deploy` | Migrações (dev / deploy) |
| `npm run db:seed` | Dados fictícios de demonstração |
| `npm run worker` | Worker de filas |
| `npm test` | Testes Vitest (unitários + integração com banco) |
| `npm run smoke` | Smoke HTTP ponta a ponta (app precisa estar rodando) |
| `npm run typecheck` | TypeScript estrito |

## O que a aplicação faz

- **Painel**: KPIs de carteira, aging, recebimentos, aprovações pendentes, fila e conversas.
- **Clientes**: cadastro PF/PJ com validação de CPF/CNPJ, opt-out de WhatsApp, histórico e ações de
  **LGPD** (exportação de dados e anonimização com retenção fiscal).
- **Cobranças**: 11 status (a vencer, vencida, em cobrança, negociação, promessa, aguardando
  aprovação, parcialmente paga, paga, contestada, cancelada, análise humana), link de pagamento,
  pagamentos, promessas, negociações e histórico auditado.
- **Conversas**: caixa de entrada com alternância AGENTE/HUMANO, simulador de WhatsApp e registro
  das execuções do agente (intenção, ferramentas, suspeita de prompt injection).
- **Aprovações**: negociações fora de política (desconto/parcelamento/prorrogação) exigem decisão
  humana; aprovar aplica o novo valor ao título.
- **Automações**: regras antes/depois do vencimento com limites de negociação, fila e execuções.
- **Integrações**: WhatsApp Cloud API (cadastro de credenciais + teste real), ERP (simulado e
  conectores preparados), pagamentos (simulado/Asaas) e **modelos de mensagem** (cadastro e
  controle de status aprovado/pendente/rejeitado).
- **Usuários e papéis**: criação, troca de papel, ativação/desativação e redefinição de senha com
  guardas (nunca zerar os proprietários ativos; ninguém desativa o próprio usuário).
- **Configurações**: dados da organização, fuso horário e **limites de negociação** que alimentam
  diretamente o agente (`org.manage`, exclusivo do proprietário).
- **Relatórios** e **Auditoria** completos.

## Segurança e LGPD (resumo)

- Sessões em cookie HttpOnly (`nix_session`), token hasheado no banco (SHA-256), expiração 7 dias.
- Senhas com scrypt; login com rate limit (8 tentativas/10 min por IP+e-mail) e resposta genérica.
- RBAC por permissões (`customers.read`, `approvals.decide`, …) aplicado no servidor em toda API.
- Isolamento por `organizationId` em todas as consultas e operações (coberto por testes).
- Segredos de integração com AES-256-GCM; nunca expostos no frontend.
- Trilha de auditoria para login, cadastros, mudanças de status, aprovações, agente e integrações.
- WhatsApp apenas via Cloud API oficial — sem WhatsApp Web/QR Code.
- O agente nunca marca pagamento como recebido por alegação do cliente; nunca inventa condições;
  trata mensagens do cliente como dados não confiáveis (prompt injection detectada e neutralizada).

## Documentação

- [docs/WHATSAPP.md](docs/WHATSAPP.md) — conexão oficial e simulador
- [docs/WEBHOOK.md](docs/WEBHOOK.md) — Webhooks de WhatsApp e pagamentos
- [docs/AGENTE_E_FERRAMENTAS.md](docs/AGENTE_E_FERRAMENTAS.md) — agente, ferramentas e política
- [docs/CONECTORES.md](docs/CONECTORES.md) — ERPs
- [docs/INTEGRACOES_FINANCEIRAS.md](docs/INTEGRACOES_FINANCEIRAS.md) — bancos/adquirentes
- [docs/DEPLOY.md](docs/DEPLOY.md) — Docker Compose, produção e operação
- [docs/CREDENCIAIS.md](docs/CREDENCIAIS.md) — lista de credenciais externas necessárias
- [docs/LGPD.md](docs/LGPD.md) — exportação e anonimização de titulares
- [docs/IMPLEMENTADO_SIMULADO_PENDENTE.md](docs/IMPLEMENTADO_SIMULADO_PENDENTE.md) — status honesto

## Testes

```bash
npm test        # 65 testes: 33 unitários + 32 de integração (banco real de dev)
npm run smoke   # 75 verificações HTTP contra o app em execução
```

Cobrem, entre outros: “já paguei” sem baixa, contestação, desconto acima da alçada com aprovação,
parcelamento dentro/fora do limite, transferência para humano, opt-out, prompt injection,
pagamento parcial e idempotente, duplicidade de webhook, retry com backoff, dead-letter,
ERP simulado idempotente, conector real sem credenciais retornando 501, isolamento multi-tenant,
gestão de usuários/papéis, configurações da organização refletidas nos limites do agente,
cadastro de integrações e modelos de mensagem.
