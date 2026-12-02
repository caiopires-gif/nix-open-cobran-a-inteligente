import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  SECRETS_ENCRYPTION_KEY: z.string().min(1),
  LLM_PROVIDER: z.enum(["mock", "openai", "anthropic", "google"]).default("mock"),
  LLM_MODEL: z.string().optional().default(""),
  OPENAI_API_KEY: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  GOOGLE_AI_API_KEY: z.string().optional().default(""),
  LLM_MAX_TOKENS: z.coerce.number().int().positive().default(800),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  WHATSAPP_MODE: z.enum(["simulator", "cloud"]).default("simulator"),
  WORKER_POLL_MS: z.coerce.number().int().positive().default(2000),
  WORKER_LOCK_SECONDS: z.coerce.number().int().positive().default(120),
});

let cached: z.infer<typeof schema> | null = null;

export function env() {
  if (cached) return cached;
  // DATABASE_URL e SECRETS_ENCRYPTION_KEY só são obrigatórios em runtime (não no build).
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Configuração de ambiente inválida: ${missing}. Veja .env.example.`);
  }
  cached = parsed.data;
  return cached;
}

export const isProd = () => process.env.NODE_ENV === "production";
