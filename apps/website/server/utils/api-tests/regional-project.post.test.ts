import { createApp, toWebHandler } from "h3";
import { beforeEach, expect, it, vi } from "vitest";
import handler from "../../api/catalog/regional-project.post";

const { requireUser, rpc } = vi.hoisted(() => ({ requireUser: vi.fn(), rpc: vi.fn() }));
vi.mock("../auth", () => ({ requireUser }));
vi.mock("../db/client", () => ({ useSupabaseAdmin: () => ({ rpc }) }));
vi.mock("../db/known-content-ids", () => ({ invalidateKnownContentIds: vi.fn() }));

const key = "a0200000-0000-4000-8000-000000000001";
const input = { type: "shows", id: 254017, language: "fr-FR" };
const app = createApp();
app.use("/", handler);
function post(body: unknown) {
  return toWebHandler(app)(new Request("http://localhost/", {
    method: "POST",
    headers: { "content-type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
  }));
}
beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ id: "editor", app_metadata: { trusted: true } });
});
it("binds the actor and request key to the narrow resolver", async () => {
  rpc.mockResolvedValue({ data: [{ project_id: 7, replayed: false, audit_log_id: "audit" }], error: null });
  const result = await post(input);
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ id: 7, language: "fr-FR", replayed: false });
  expect(rpc).toHaveBeenCalledWith("find_or_create_dubbing_project", {
    p_actor_id: "editor", p_request_id: key, p_voice_actor_id: null,
    p_content_id: 254017, p_content_type: "tv", p_language: "fr-FR",
  });
});
it("rejects unexpected mutation fields and ordinary contributors", async () => {
  expect((await post({ ...input, status: "validated" })).status).toBe(400);
  requireUser.mockResolvedValue({ id: "reader", app_metadata: {} });
  expect((await post(input)).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});
