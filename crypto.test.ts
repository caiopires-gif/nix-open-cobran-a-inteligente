import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decryptJson,
  decryptSecret,
  encryptJson,
  encryptSecret,
  hashPassword,
  sha256,
  verifyHmacSha256,
  verifyPassword,
} from "@/server/security/crypto";

describe("senhas (scrypt)", () => {
  it("gera hash diferente do texto e valida corretamente", async () => {
    const hash = await hashPassword("Nix@2026");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(hash).not.toContain("Nix@2026");
    expect(await verifyPassword("Nix@2026", hash)).toBe(true);
    expect(await verifyPassword("senha-errada", hash)).toBe(false);
  });

  it("rejeita hash com formato inválido", async () => {
    expect(await verifyPassword("qualquer", "formato-invalido")).toBe(false);
  });
});

describe("segredos (AES-256-GCM)", () => {
  it("criptografa e descriptografa texto", () => {
    const secret = "EAAG-token-do-whatsapp";
    const encrypted = encryptSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptSecret(encrypted)).toBe(secret);
  });

  it("detecta adulteração no payload", () => {
    const encrypted = encryptSecret('{"accessToken":"abc"}');
    const parts = encrypted.split(".");
    parts[3] = Buffer.from("conteudo-adulterado").toString("base64");
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });

  it("roundtrip de JSON de integração", () => {
    const payload = { accessToken: "abc", appSecret: "xyz" };
    expect(decryptJson(encryptJson(payload))).toEqual(payload);
    expect(decryptJson(null)).toBeNull();
    expect(decryptJson("lixo")).toBeNull();
  });
});

describe("HMAC de webhook", () => {
  it("aceita assinatura válida com e sem prefixo sha256=", () => {
    const secret = "segredo-webhook";
    const body = '{"event":"PAYMENT_CONFIRMED"}';
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    expect(verifyHmacSha256(secret, body, signature)).toBe(true);
    expect(verifyHmacSha256(secret, body, `sha256=${signature}`)).toBe(true);
  });

  it("rejeita assinatura inválida, segredo errado ou corpo alterado", () => {
    const secret = "segredo-webhook";
    const body = '{"event":"PAYMENT_CONFIRMED"}';
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    expect(verifyHmacSha256("outro-segredo", body, signature)).toBe(false);
    expect(verifyHmacSha256(secret, `${body} `, signature)).toBe(false);
    expect(verifyHmacSha256(secret, body, "deadbeef")).toBe(false);
  });
});

describe("utilitários", () => {
  it("sha256 é determinístico", () => {
    expect(sha256("abc")).toBe(sha256("abc"));
    expect(sha256("abc")).not.toBe(sha256("abd"));
  });
});
