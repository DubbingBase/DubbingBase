import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";

const mocks = vi.hoisted(() => ({ useSupabaseAdmin: vi.fn() }));
vi.mock("../db/client", () => ({ useSupabaseAdmin: mocks.useSupabaseAdmin }));

import { authenticateApiToken } from "./tokens";

const HOUR = 3_600_000;

interface Row {
  id: string;
  user_id: string;
  created_at: string;
  trusted_issued: boolean;
  scopes: string[];
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
}

interface Failures {
  lookupError?: boolean;
  ownerError?: { status?: number; code?: string };
}

function setup(
  row: Row | null,
  owner: { app_metadata?: { role?: string; trusted?: boolean; blocked?: boolean }; email_confirmed_at?: string; banned_until?: string } | null,
  failures: Failures = {},
) {
  const update = vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) }));
  const from = vi.fn(() => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () =>
          failures.lookupError
            ? { data: null, error: { code: "XX000" } }
            : { data: row, error: null },
      }),
    }),
    update,
  }));
  const getUserById = vi.fn(async () =>
    failures.ownerError
      ? { data: { user: null }, error: failures.ownerError }
      : { data: { user: owner }, error: null },
  );
  mocks.useSupabaseAdmin.mockReturnValue({ from, auth: { admin: { getUserById } } });
  return { update };
}

const base: Row = {
  id: "t1",
  user_id: "u1",
  created_at: new Date().toISOString(),
  trusted_issued: false,
  scopes: ["voice-actors:read", "voice-actors:update", "unknown:scope"],
  expires_at: null,
  revoked_at: null,
  last_used_at: new Date().toISOString(),
};
const admin = { app_metadata: { role: "admin" } };
const event: H3Event = Object.create(null);

beforeEach(() => vi.clearAllMocks());

describe("authenticateApiToken", () => {
  it("accepts an active token owned by an admin and drops unknown scopes", async () => {
    setup(base, admin);
    expect(await authenticateApiToken(event, "dbk_live_x")).toEqual({
      tokenId: "t1",
      userId: "u1",
      scopes: ["voice-actors:read", "voice-actors:update"],
    });
  });

  it.each([
    ["unknown token", null, admin],
    ["revoked token", { ...base, revoked_at: new Date().toISOString() }, admin],
    ["expired token", { ...base, expires_at: new Date(Date.now() - HOUR).toISOString() }, admin],
    ["deleted owner", base, null],
    ["owner demoted from admin", base, { app_metadata: { role: "user" } }],
    ["banned owner", base, { ...admin, banned_until: new Date(Date.now() + HOUR).toISOString() }],
  ])("rejects %s", async (_name, row, owner) => {
    setup(row, owner);
    expect(await authenticateApiToken(event, "dbk_live_x")).toBeNull();
  });

  it("accepts only a project-only credential for a confirmed, unblocked trusted editor", async () => {
    const trusted = { app_metadata: { trusted: true }, email_confirmed_at: new Date().toISOString() };
    const dedicated = {
      ...base,
      scopes: ["projects:create"],
      trusted_issued: true,
      expires_at: new Date(Date.parse(base.created_at) + HOUR).toISOString(),
    };
    setup(dedicated, trusted);
    expect(await authenticateApiToken(event, "dbk_live_x")).toMatchObject({ scopes: ["projects:create"] });
    setup({ ...dedicated, scopes: ["casting:contribute"] }, trusted);
    expect(await authenticateApiToken(event, "dbk_live_x")).toMatchObject({ scopes: ["casting:contribute"] });
    setup({ ...dedicated, scopes: ["casting:contribute", "projects:create"] }, trusted);
    expect(await authenticateApiToken(event, "dbk_live_x")).toBeNull();
    setup({ ...dedicated, trusted_issued: false }, trusted);
    expect(await authenticateApiToken(event, "dbk_live_x")).toBeNull();
    setup({ ...dedicated, trusted_issued: false }, admin);
    expect(await authenticateApiToken(event, "dbk_live_x")).not.toBeNull();
    setup({ ...dedicated, expires_at: null }, trusted);
    expect(await authenticateApiToken(event, "dbk_live_x")).toBeNull();
    setup({ ...dedicated, expires_at: new Date(Date.parse(base.created_at) + 31 * 24 * HOUR).toISOString() }, trusted);
    expect(await authenticateApiToken(event, "dbk_live_x")).toBeNull();
    const promoted = { ...trusted, app_metadata: { trusted: true, role: "admin" } };
    setup(dedicated, promoted);
    expect(await authenticateApiToken(event, "dbk_live_x")).toBeNull();
    setup({ ...dedicated, scopes: ["projects:create", "credits:create"] }, promoted);
    expect(await authenticateApiToken(event, "dbk_live_x")).toBeNull();
    setup({ ...dedicated, scopes: ["projects:create", "credits:create"] }, trusted);
    expect(await authenticateApiToken(event, "dbk_live_x")).toBeNull();
    setup(dedicated, { app_metadata: { trusted: true } });
    expect(await authenticateApiToken(event, "dbk_live_x")).toBeNull();
    setup(dedicated, { ...trusted, app_metadata: { trusted: true, blocked: true } });
    expect(await authenticateApiToken(event, "dbk_live_x")).toBeNull();
  });

  it("treats a deleted owner (404) as unauthorized but an auth outage as an error", async () => {
    setup(base, null, { ownerError: { status: 404, code: "user_not_found" } });
    expect(await authenticateApiToken(event, "dbk_live_x")).toBeNull();
    setup(base, null, { ownerError: { status: 500 } });
    await expect(authenticateApiToken(event, "dbk_live_x")).rejects.toThrow();
  });

  it("surfaces a failed token lookup instead of reporting a bad credential", async () => {
    setup(null, admin, { lookupError: true });
    await expect(authenticateApiToken(event, "dbk_live_x")).rejects.toThrow();
  });

  it("accepts an owner whose ban has ended", async () => {
    setup(base, { ...admin, banned_until: new Date(Date.now() - HOUR).toISOString() });
    expect(await authenticateApiToken(event, "dbk_live_x")).not.toBeNull();
  });

  it("refreshes last_used_at only when it is stale", async () => {
    const fresh = setup(base, admin);
    await authenticateApiToken(event, "dbk_live_x");
    expect(fresh.update).not.toHaveBeenCalled();
    const stale = setup({ ...base, last_used_at: null }, admin);
    await authenticateApiToken(event, "dbk_live_x");
    expect(stale.update).toHaveBeenCalledOnce();
  });
});
