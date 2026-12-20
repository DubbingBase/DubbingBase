import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { API_SCOPES } from "../../../shared/api-scopes";

const MIGRATIONS = resolve(
  import.meta.dirname,
  "../../../../../packages/database/supabase/migrations",
);

describe("api_tokens.scopes", () => {
  it("accepts exactly the scopes the API defines", () => {
    // The newest migration that mentions the constraint is the one in force.
    const sql = readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .reverse()
      .map((name) => readFileSync(resolve(MIGRATIONS, name), "utf8"))
      .find((migration) => /add constraint api_tokens_scopes_check\b/i.test(migration))
      ?? "";
    const list = /scopes <@ array\[([^\]]+)\]/i.exec(sql)?.[1] ?? "";
    const allowed = [...list.matchAll(/'([^']+)'/g)].map((match) => match[1]);
    expect([...allowed].sort()).toEqual([...API_SCOPES].sort());
  });
});
