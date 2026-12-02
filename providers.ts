import type { LLMProvider, LLMRequest, LLMResponse } from "@/server/modules/agent/llm/types";

/**
 * Provedor determinístico usado no modo demonstração (sem chaves).
 * Não gera texto livre: o orquestrador usa templates auditáveis com dados do backend.
 */
export class MockProvider implements LLMProvider {
  readonly key = "mock";
  readonly model = "nix-mock-deterministic";

  async complete(req: LLMRequest): Promise<LLMResponse> {
    const last = req.messages[req.messages.length - 1]?.content ?? "";
    return {
      text: `[simulado] ${last.slice(0, 120)}`,
      provider: this.key,
      model: this.model,
      tokensIn: 0,
      tokensOut: 0,
    };
  }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export class OpenAIProvider implements LLMProvider {
  readonly key = "openai";
  readonly model: string;
  private apiKey: string;
  private timeoutMs: number;

  constructor(apiKey: string, model: string, timeoutMs: number) {
    this.apiKey = apiKey;
    this.model = model || "gpt-4.1-mini";
    this.timeoutMs = timeoutMs;
  }

  async complete(req: LLMRequest): Promise<LLMResponse> {
    const res = await fetchWithTimeout(
      "https://api.openai.com/v1/chat/completions",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          temperature: req.temperature ?? 0.3,
          max_tokens: req.maxTokens ?? 800,
          ...(req.json ? { response_format: { type: "json_object" } } : {}),
          messages: [{ role: "system", content: req.system }, ...req.messages],
        }),
      },
      this.timeoutMs,
    );
    if (!res.ok) {
      throw new Error(`OpenAI HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      choices: Array<{ message: { content: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    return {
      text: json.choices?.[0]?.message?.content ?? "",
      provider: this.key,
      model: this.model,
      tokensIn: json.usage?.prompt_tokens ?? 0,
      tokensOut: json.usage?.completion_tokens ?? 0,
    };
  }
}

export class AnthropicProvider implements LLMProvider {
  readonly key = "anthropic";
  readonly model: string;
  private apiKey: string;
  private timeoutMs: number;

  constructor(apiKey: string, model: string, timeoutMs: number) {
    this.apiKey = apiKey;
    this.model = model || "claude-sonnet-4-5";
    this.timeoutMs = timeoutMs;
  }

  async complete(req: LLMRequest): Promise<LLMResponse> {
    const res = await fetchWithTimeout(
      "https://api.anthropic.com/v1/messages",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: req.maxTokens ?? 800,
          temperature: req.temperature ?? 0.3,
          system: req.system,
          messages: req.messages,
        }),
      },
      this.timeoutMs,
    );
    if (!res.ok) {
      throw new Error(`Anthropic HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      content: Array<{ type: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    return {
      text: json.content?.filter((c) => c.type === "text").map((c) => c.text).join("\n") ?? "",
      provider: this.key,
      model: this.model,
      tokensIn: json.usage?.input_tokens ?? 0,
      tokensOut: json.usage?.output_tokens ?? 0,
    };
  }
}

export class GoogleProvider implements LLMProvider {
  readonly key = "google";
  readonly model: string;
  private apiKey: string;
  private timeoutMs: number;

  constructor(apiKey: string, model: string, timeoutMs: number) {
    this.apiKey = apiKey;
    this.model = model || "gemini-2.0-flash";
    this.timeoutMs = timeoutMs;
  }

  async complete(req: LLMRequest): Promise<LLMResponse> {
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.system }] },
          contents: req.messages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
          generationConfig: {
            temperature: req.temperature ?? 0.3,
            maxOutputTokens: req.maxTokens ?? 800,
            ...(req.json ? { responseMimeType: "application/json" } : {}),
          },
        }),
      },
      this.timeoutMs,
    );
    if (!res.ok) {
      throw new Error(`Google AI HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    return {
      text: json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "",
      provider: this.key,
      model: this.model,
      tokensIn: json.usageMetadata?.promptTokenCount ?? 0,
      tokensOut: json.usageMetadata?.candidatesTokenCount ?? 0,
    };
  }
}
