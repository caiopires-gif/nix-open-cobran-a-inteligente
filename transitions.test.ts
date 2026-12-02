import { describe, expect, it } from "vitest";
import { canTransition } from "@/server/modules/receivables/service";

describe("máquina de estados do título", () => {
  it("permite fluxo normal de cobrança", () => {
    expect(canTransition("UPCOMING", "OVERDUE")).toBe(true);
    expect(canTransition("OVERDUE", "IN_COLLECTION")).toBe(true);
    expect(canTransition("IN_COLLECTION", "IN_NEGOTIATION")).toBe(true);
    expect(canTransition("IN_NEGOTIATION", "PROMISED")).toBe(true);
    expect(canTransition("PROMISED", "PAID")).toBe(true);
    expect(canTransition("OVERDUE", "DISPUTED")).toBe(true);
    expect(canTransition("OVERDUE", "AWAITING_APPROVAL")).toBe(true);
    expect(canTransition("PARTIALLY_PAID", "PAID")).toBe(true);
  });

  it("bloqueia transições a partir de estados finais", () => {
    expect(canTransition("PAID", "OVERDUE")).toBe(false);
    expect(canTransition("PAID", "IN_COLLECTION")).toBe(false);
    expect(canTransition("CANCELLED", "PAID")).toBe(false);
    expect(canTransition("CANCELLED", "IN_COLLECTION")).toBe(false);
  });

  it("bloqueia retorno a estados anteriores incoerentes", () => {
    expect(canTransition("IN_COLLECTION", "UPCOMING")).toBe(false);
    expect(canTransition("PROMISED", "AWAITING_APPROVAL")).toBe(false);
  });

  it("permite reabrir análise humana para cobrança", () => {
    expect(canTransition("HUMAN_REVIEW", "IN_COLLECTION")).toBe(true);
    expect(canTransition("DISPUTED", "IN_COLLECTION")).toBe(true);
  });
});
