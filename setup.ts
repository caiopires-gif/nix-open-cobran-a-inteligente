import "dotenv/config";
import { afterAll } from "vitest";
import { db } from "@/server/db";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL ausente. Configure o .env antes de rodar os testes.");
}

afterAll(async () => {
  await db.$disconnect();
});
