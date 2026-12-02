import { env } from "@/lib/env";
import type { LLMProvider } from "@/server/modules/agent/llm/types";
import {
  AnthropicProvider,
  GoogleProvider,
  MockProvider,
  OpenAIProvider,
} from "@/server/modules/agent/llm/providers";

/** Factory: o restante da aplicação nunca depende de um fornecedor específico. */
export function getLLMProvider(): LLMProvider {
  const e = env();
  switch (e.LLM_PROVIDER) {
    case "openai":
      if (!e.OPENAI_API_KEY) throw new Error("LLM_PROVIDER=openai exige OPENAI_API_KEY.");
      return new OpenAIProvider(e.OPENAI_API_KEY, e.LLM_MODEL, e.LLM_TIMEOUT_MS);
    case "anthropic":
      if (!e.ANTHROPIC_API_KEY) throw new Error("LLM_PROVIDER=anthropic exige ANTHROPIC_API_KEY.");
      return new AnthropicProvider(e.ANTHROPIC_API_KEY, e.LLM_MODEL, e.LLM_TIMEOUT_MS);
    case "google":
      if (!e.GOOGLE_AI_API_KEY) throw new Error("LLM_PROVIDER=google exige GOOGLE_AI_API_KEY.");
      return new GoogleProvider(e.GOOGLE_AI_API_KEY, e.LLM_MODEL, e.LLM_TIMEOUT_MS);
    case "mock":
    default:
      return new MockProvider();
  }
}

export function llmInfo() {
  const p = getLLMProvider();
  return { provider: p.key, model: p.model, simulated: p.key === "mock" };
}
