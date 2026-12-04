import { describe, expect, it } from "vitest";
import { ADMIN_ONLY_API_SCOPES, API_SCOPES, scopesForOwner } from "./api-scopes";

describe("admin-only API scopes", () => {
  it("covers every delete, merge and update scope, and no read or create scope", () => {
    const destructive = API_SCOPES.filter((scope) => /:(update|merge|delete)$/.test(scope));
    expect([...ADMIN_ONLY_API_SCOPES].sort()).toEqual([...destructive].sort());
  });

  it("limits a non-admin owner to read and create scopes", () => {
    expect(scopesForOwner(API_SCOPES, false).every((scope) => /:(read|create)$/.test(scope))).toBe(
      true,
    );
    expect(scopesForOwner(["credits:read", "credits:delete"], false)).toEqual(["credits:read"]);
  });

  it("leaves an admin's scopes untouched", () => {
    expect(scopesForOwner(API_SCOPES, true)).toEqual([...API_SCOPES]);
  });
});
