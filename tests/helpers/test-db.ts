import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { Pool, type PoolClient } from "pg";

const safeDatabaseName = /^eluda_test(_[a-z0-9]+)?$/;
const safeHostnames = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
let sharedPool: Pool | undefined;

export function assertSafeTestDatabaseUrl(url: string): void {
  let hostname = "<unparseable>";
  let databaseName = "<unparseable>";
  let parsed: URL;

  try {
    parsed = new URL(url);
    hostname = parsed.hostname.toLowerCase();
    databaseName = parsed.pathname.replace(/^\/+/, "");
  } catch {
    throw new Error(`Unsafe TEST_DATABASE_URL: malformed URL; hostname=${hostname}; database=${databaseName}`);
  }

  const fail = (rule: string): never => {
    throw new Error(`Unsafe TEST_DATABASE_URL: ${rule}; hostname=${hostname}; database=${databaseName}`);
  };

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    fail("protocol must be postgres: or postgresql:");
  }
  if (!safeHostnames.has(hostname)) {
    fail("hostname must be local");
  }
  if (!safeDatabaseName.test(databaseName)) {
    fail("database name must match eluda_test or eluda_test_<lowercase letters or digits>");
  }
}

export function getTestDatabaseUrl(): string | undefined {
  return process.env.TEST_DATABASE_URL || undefined;
}

export function hasTestDatabase(): boolean {
  return Boolean(getTestDatabaseUrl());
}

export function getTestPool(): Pool {
  if (sharedPool) return sharedPool;

  const url = getTestDatabaseUrl();
  if (!url) throw new Error("TEST_DATABASE_URL is not set");
  assertSafeTestDatabaseUrl(url);
  sharedPool = new Pool({ connectionString: url, max: 10 });
  return sharedPool;
}

export async function closeTestPool(): Promise<void> {
  if (!sharedPool) return;
  const pool = sharedPool;
  sharedPool = undefined;
  await pool.end();
}

async function createRequiredRoles(client: PoolClient): Promise<void> {
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'CREATE ROLE anon NOLOGIN';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE 'CREATE ROLE authenticated NOLOGIN';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        EXECUTE 'CREATE ROLE service_role NOLOGIN';
      END IF;
    END
    $$;
  `);
}

export async function resetTestDatabase(): Promise<void> {
  const client = await getTestPool().connect();
  try {
    const { rows } = await client.query<{ current_database: string }>("SELECT current_database()");
    const currentDatabase = rows[0]?.current_database ?? "";
    if (!/^eluda_test/.test(currentDatabase)) {
      throw new Error(`Refusing to reset database; actual database name must start with eluda_test; database=${currentDatabase}`);
    }

    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await createRequiredRoles(client);
    await client.query(`
      ALTER DEFAULT PRIVILEGES IN SCHEMA public
        GRANT ALL ON TABLES TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public
        GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
    `);

    const migrationsDirectory = path.join(process.cwd(), "prisma", "migrations");
    const migrations = readdirSync(migrationsDirectory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    for (const migration of migrations) {
      const sqlPath = path.join(migrationsDirectory, migration, "migration.sql");
      const sql = readFileSync(sqlPath, "utf8");
      await client.query(sql);
    }
  } finally {
    client.release();
  }
}

export async function truncateAllTables(): Promise<void> {
  const pool = getTestPool();
  const { rows } = await pool.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
  );
  if (rows.length === 0) return;

  const tables = rows.map(({ tablename }) => `"${tablename.replaceAll('"', '""')}"`).join(", ");
  await pool.query(`TRUNCATE TABLE ${tables} CASCADE`);
}
