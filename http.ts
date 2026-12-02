import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError } from "@/server/errors";
import { requireUser, type AuthUser } from "@/server/auth/session";
import type { PermissionKey } from "@/server/auth/permissions";

export function ok<T>(data: T, status = 200) {
  return NextResponse.json(data, { status });
}

export function fail(message: string, status = 400, code = "bad_request", details?: unknown) {
  return NextResponse.json({ error: { message, code, details } }, { status });
}

type Handler<T> = (ctx: { user: AuthUser; req: Request; params: T }) => Promise<Response>;

/** Wrapper de rota autenticada: valida sessão/permissão e converte erros em JSON consistente. */
export function withAuth<T = Record<string, never>>(permission: PermissionKey | null, handler: Handler<T>) {
  return async (req: Request, context: { params: Promise<T> }) => {
    try {
      const user = await requireUser(permission ?? undefined);
      const params = context?.params ? await context.params : ({} as T);
      return await handler({ user, req, params });
    } catch (error) {
      return toErrorResponse(error);
    }
  };
}

export function toErrorResponse(error: unknown) {
  if (error instanceof AppError) {
    return fail(error.message, error.status, error.code, error.details);
  }
  if (error instanceof ZodError) {
    return fail("Dados inválidos.", 422, "validation_error", error.issues);
  }
  console.error("[api] erro inesperado:", error);
  return fail("Erro interno. Tente novamente.", 500, "internal_error");
}

export async function parseBody<T>(req: Request, schema: { parse: (v: unknown) => T }): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError("Corpo da requisição deve ser JSON válido.", 400, "invalid_json");
  }
  return schema.parse(raw);
}

export function clientIp(req: Request): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}
