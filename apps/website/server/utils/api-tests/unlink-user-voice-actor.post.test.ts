import { createApp, createError, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const actorId = "56365002-0000-4000-8000-000000000001";
const targetUserId = "56365002-0000-4000-8000-000000000002";
const requestId = "56365002-0000-4000-8000-000000000003";
const linkId = "56365002-0000-4000-8000-000000000004";

const rpcMock = vi.hoisted(() => vi.fn());

let handler: typeof import("../../api/unlink-user-voice-actor.post").default;
let actor: { id: string; app_metadata: { role: string } } | undefined = {
  id: actorId,
  app_metadata: { role: "admin" },
};

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  handler = (await import("../../api/unlink-user-voice-actor.post")).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  actor = { id: actorId, app_metadata: { role: "admin" } };
  rpcMock.mockResolvedValue({
    data: [{ deleted: true, audit_log_id: "audit-id", replayed: false }],
    error: null,
  });
});

afterAll(() => vi.unstubAllGlobals());

const validBody = {
  request_id: requestId,
  user_id: targetUserId,
  voice_actor_id: 41,
  link_id: linkId,
};

async function post(body: unknown): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => {
      event.context.user = actor;
      event.context.supabase = { rpc: rpcMock };
      return handler(event);
    }),
  );
  return toWebHandler(app)(
    new Request("http://localhost/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("POST /api/unlink-user-voice-actor", () => {
  it("unlinks through the audited database function as the authenticated administrator", async () => {
    const response = await post(validBody);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      deleted: true,
      auditLogId: "audit-id",
    });
    expect(rpcMock).toHaveBeenCalledOnce();
    expect(rpcMock).toHaveBeenCalledWith("delete_user_voice_actor_link_controlled", {
      p_actor_id: actorId,
      p_request_id: requestId,
      p_user_id: targetUserId,
      p_voice_actor_id: 41,
      p_expected_link_id: linkId,
    });
  });

  it("rejects non-admins, anonymous callers, unknown fields and malformed input before the RPC", async () => {
    actor = { id: actorId, app_metadata: { role: "user" } };
    const unauthorized = await post(validBody);
    actor = undefined;
    const anonymous = await post(validBody);
    actor = { id: actorId, app_metadata: { role: "admin" } };
    const unknown = await post({ ...validBody, created_by: actorId });
    const malformed = await post({ ...validBody, link_id: "not-a-uuid" });
    const missingLink = await post({
      request_id: requestId,
      user_id: targetUserId,
      voice_actor_id: 41,
    });

    expect(unauthorized.status).toBe(403);
    expect(anonymous.status).toBe(401);
    expect(unknown.status).toBe(400);
    expect(malformed.status).toBe(400);
    expect(missingLink.status).toBe(400);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("reports a link that changed since it was selected and fails closed otherwise", async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: { code: "P2001" } });
    const changed = await post(validBody);
    rpcMock.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    const denied = await post(validBody);
    rpcMock.mockResolvedValueOnce({ data: null, error: { code: "XX000" } });
    const failed = await post(validBody);

    expect(changed.status).toBe(409);
    expect(denied.status).toBe(403);
    expect(failed.status).toBe(500);
  });
});
