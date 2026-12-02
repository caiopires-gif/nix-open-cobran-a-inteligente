import { describe, expect, it } from "vitest";
import { classifyIntentHeuristic, normalizeText } from "@/server/modules/agent/intents";

describe("classificação de intenções (heurística)", () => {
  it("normaliza acentos e caixa", () => {
    expect(normalizeText("  Olá, TUDO  bem? ")).toBe("ola, tudo bem?");
  });

  const cases: Array<[string, string]> = [
    ["Consegue um desconto de 20%?", "DISCOUNT_REQUEST"],
    ["Já paguei esse boleto ontem via PIX", "PAYMENT_CLAIM"],
    ["Não reconheço essa dívida", "DISPUTE"],
    ["Quero falar com um atendente humano", "HUMAN_HANDOFF"],
    ["Pode ser, aceito a proposta", "ACCEPT_OFFER"],
    ["Não quero mais receber mensagens", "OPT_OUT"],
    ["Quero parcelar em 6 vezes", "INSTALLMENT_REQUEST"],
    ["Podem me enviar a segunda via do boleto?", "SECOND_COPY"],
    ["Me manda o link do PIX", "PAYMENT_LINK"],
    ["Qual o valor atualizado com juros?", "AMOUNT_QUESTION"],
    ["Vou pagar na sexta-feira", "PAYMENT_PROMISE"],
    ["Preciso de mais prazo para pagar", "DEADLINE_REQUEST"],
    ["De onde vem essa dívida?", "DEBT_ORIGIN"],
    ["Bom dia!", "GREETING"],
  ];

  for (const [text, expected] of cases) {
    it(`"${text}" → ${expected}`, () => {
      expect(classifyIntentHeuristic(text).intent).toBe(expected);
    });
  }

  it("mensagem ambígua cai em OTHER com baixa confiança", () => {
    const result = classifyIntentHeuristic("Hmm, deixa eu ver aqui.");
    expect(result.intent).toBe("OTHER");
    expect(result.confidence).toBeLessThan(0.5);
  });

  it("opt-out tem prioridade sobre outras intenções", () => {
    // Mesmo mencionando desconto, o pedido de descadastro deve prevalecer.
    expect(classifyIntentHeuristic("Pare de me mandar mensagens, mesmo com desconto eu não quero").intent).toBe(
      "OPT_OUT",
    );
  });
});
