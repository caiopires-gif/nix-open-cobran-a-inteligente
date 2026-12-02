export type LLMRole = "user" | "assistant";

export type LLMRequest = {
  system: string;
  messages: Array<{ role: LLMRole; content: string }>;
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
};

export type LLMResponse = {
  text: string;
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
};

export interface LLMProvider {
  readonly key: string;
  readonly model: string;
  complete(req: LLMRequest): Promise<LLMResponse>;
}
