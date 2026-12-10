import { closeTestPool, getTestDatabaseUrl, resetTestDatabase } from "../helpers/test-db";

export default async function globalSetup(): Promise<void> {
  const databaseUrl = getTestDatabaseUrl();
  if (!databaseUrl) {
    if (process.env.REQUIRE_TEST_DB === "1") {
      throw new Error("REQUIRE_TEST_DB=1 but TEST_DATABASE_URL is not set");
    }
    console.info("Integration tests are skipped because TEST_DATABASE_URL is unset.");
    return;
  }

  try {
    await resetTestDatabase();
  } finally {
    await closeTestPool();
  }
}
