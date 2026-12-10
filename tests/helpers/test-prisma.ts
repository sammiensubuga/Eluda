import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../prisma/generated/client";
import { assertSafeTestDatabaseUrl, getTestDatabaseUrl } from "./test-db";

export function createTestPrisma(): PrismaClient {
  const connectionString = getTestDatabaseUrl();
  if (!connectionString) throw new Error("TEST_DATABASE_URL is not set");
  assertSafeTestDatabaseUrl(connectionString);
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}
