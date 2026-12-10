import { describe, expect, it } from "vitest";

import { assertSafeTestDatabaseUrl } from "./helpers/test-db";

describe("test database URL guard", () => {
  it.each([
    "postgresql://postgres:postgres@localhost:5432/eluda_test",
    "postgres://u:p@127.0.0.1:5432/eluda_test_2",
    "postgres://u:p@[::1]:5432/eluda_test",
  ])("accepts a local test database URL", (url) => {
    expect(() => assertSafeTestDatabaseUrl(url)).not.toThrow();
  });

  it("rejects hosted, remote, wrongly named and malformed database URLs without leaking passwords", () => {
    const cases = [
      { url: "postgres://user:supabase-secret@project.supabase.co:5432/eluda_test", details: ["project.supabase.co", "eluda_test"], password: "supabase-secret" },
      { url: "postgres://user:pooler-secret@region.pooler.supabase.com:5432/eluda_test", details: ["region.pooler.supabase.com", "eluda_test"], password: "pooler-secret" },
      { url: "postgres://user:remote-secret@db.example.com:5432/eluda_test", details: ["db.example.com", "eluda_test"], password: "remote-secret" },
      { url: "postgres://user:wrong-name-secret@localhost:5432/postgres", details: ["localhost", "postgres"], password: "wrong-name-secret" },
      { url: "postgres://user:production-secret@127.0.0.1:5432/production", details: ["127.0.0.1", "production"], password: "production-secret" },
      { url: "not-a-url malformed-secret", details: ["hostname=<unparseable>", "database=<unparseable>"], password: "malformed-secret" },
      { url: "https://user:protocol-secret@localhost:5432/eluda_test", details: ["localhost", "eluda_test"], password: "protocol-secret" },
    ];

    for (const { url, details, password } of cases) {
      let thrown: unknown;
      try {
        assertSafeTestDatabaseUrl(url);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, url.split("@").at(-1)).toBeInstanceOf(Error);
      const message = (thrown as Error).message;
      for (const detail of details) expect(message).toContain(detail);
      expect(message).not.toContain(password);
      expect(message).not.toContain(url);
    }
  });
});
