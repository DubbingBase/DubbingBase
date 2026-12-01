import { createClient } from "@supabase/supabase-js";
import { createApp, createRouter, toWebHandler } from "h3";
import { beforeEach, expect, it, vi } from "vitest";
import jobs from "../../api/v1/jobs/index.get";
import crew from "../../api/v1/projects/[projectId]/crew/index.get";
import sync from "../../api/v1/projects/[projectId]/crew/sync.post";

const mocks = vi.hoisted(() => ({
  authenticateApiToken: vi.fn(),
  useSupabaseAdmin: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("./tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tokens")>()),
  authenticateApiToken: mocks.authenticateApiToken,
}));
vi.mock("../db/client", () => ({ useSupabaseAdmin: mocks.useSupabaseAdmin }));

const router = createRouter();
router.get("/api/v1/jobs", jobs);
router.get("/api/v1/projects/:projectId/crew", crew);
router.post("/api/v1/projects/:projectId/crew/sync", sync);
const handle = toWebHandler(createApp().use(router));
const assignment = { job_id: 8, person_id: 12 };

function request(path: string, body?: unknown): Promise<Response> {
  return handle(
    new Request(`http://localhost/api/v1/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: "Bearer dbk_live_test", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authenticateApiToken.mockResolvedValue({ userId: "admin", scopes: ["credits:create"] });
  mocks.useSupabaseAdmin.mockReturnValue({ rpc: mocks.rpc });
});

it.each(["jobs", "projects/19339/crew"])("requires credits:read for GET %s", async (path) => {
  expect((await request(path)).status).toBe(403);
  expect(mocks.useSupabaseAdmin).not.toHaveBeenCalled();
});

it("requires credits:create to preview", async () => {
  mocks.authenticateApiToken.mockResolvedValue({ userId: "admin", scopes: ["credits:read"] });
  const response = await request("projects/19339/crew/sync?dry_run=true", {
    assignments: [assignment],
  });
  expect(response.status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("rejects the same job and person twice before calling the database", async () => {
  const response = await request("projects/19339/crew/sync", {
    assignments: [assignment, { ...assignment }],
  });
  expect(response.status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("accepts several people on one job in a single request", async () => {
  const assignments = [assignment, { ...assignment, person_id: 15 }];
  const data = { dry_run: false, data: assignments.map((item) => ({ ...item, action: "create" })) };
  mocks.rpc.mockResolvedValue({ data, error: null });

  const response = await request("projects/19339/crew/sync", { assignments });

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual(data);
  expect(mocks.rpc).toHaveBeenCalledWith("api_sync_dubbing_project_crew", {
    p_actor_id: "admin",
    p_project_id: 19339,
    p_assignments: assignments,
    p_dry_run: false,
  });
});

it("passes dry_run and the project ID to the RPC", async () => {
  const data = { dry_run: true, data: [{ ...assignment, action: "create" }] };
  mocks.rpc.mockResolvedValue({ data, error: null });
  const response = await request("projects/19339/crew/sync?dry_run=true", {
    assignments: [assignment],
  });
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual(data);
  expect(mocks.rpc).toHaveBeenCalledWith("api_sync_dubbing_project_crew", {
    p_actor_id: "admin",
    p_project_id: 19339,
    p_assignments: [assignment],
    p_dry_run: true,
  });
});

it("returns job labels and the names on current project assignments", async () => {
  const job = { id: 8, name: "Chargé de production" };
  const credit = {
    ...assignment,
    id: 81,
    job,
    person: { id: 12, firstname: "Sample", lastname: "Person" },
  };
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname === "/rest/v1/jobs") return Response.json([job]);
    expect(url.pathname).toBe("/rest/v1/dubbing_projects");
    expect(url.searchParams.get("id")).toBe("eq.19339");
    return Response.json([{ crew: [credit] }]);
  });
  mocks.authenticateApiToken.mockResolvedValue({ userId: "admin", scopes: ["credits:read"] });
  mocks.useSupabaseAdmin.mockReturnValue(
    createClient("https://database.example", "test-key", { global: { fetch } }),
  );

  const catalog = await request("jobs");
  const projectCrew = await request("projects/19339/crew");
  expect(catalog.status).toBe(200);
  expect(projectCrew.status).toBe(200);
  await expect(catalog.json()).resolves.toEqual({ data: [job] });
  await expect(projectCrew.json()).resolves.toEqual({ data: [credit] });
});
