import { processWhatsAppWebhook, verifyWebhookChallenge } from "@/server/modules/whatsapp/webhook";
import { AppError } from "@/server/errors";

export const dynamic = "force-dynamic";

/** Verificação do webhook exigida pela Meta (hub.challenge). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const challenge = await verifyWebhookChallenge({
    mode: url.searchParams.get("hub.mode"),
    token: url.searchParams.get("hub.verify_token"),
    challenge: url.searchParams.get("hub.challenge"),
  });
  if (challenge === null) {
    return new Response("Verificação recusada.", { status: 403 });
  }
  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

/**
 * Recebe eventos do WhatsApp Cloud API.
 * Corpo bruto preservado para validação HMAC; deduplicação por wamid; processamento assíncrono via fila.
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  const signature = req.headers.get("x-hub-signature-256");
  try {
    const result = await processWhatsAppWebhook(rawBody, signature);
    return Response.json({ received: true, ...result }, { status: 200 });
  } catch (error) {
    if (error instanceof AppError) {
      return Response.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("[whatsapp:webhook] erro:", error);
    return Response.json({ error: "Erro ao processar webhook." }, { status: 500 });
  }
}
