import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { useAdminReports } from "./useAdminReports";

const { send } = vi.hoisted(() => ({
  send: vi.fn<(request: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(),
}));

mockNuxtImport(
  "useSupabaseClient",
  () => () =>
    createClient("https://mock.supabase.co", "mock-publishable-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: send },
    }),
);

describe("admin report links", () => {
  it("filters by report ID independently of the inbox page", async () => {
    const id = "8947df06-8d81-47a2-8591-0e484fd6ede9";
    send.mockResolvedValue(
      new Response(JSON.stringify([{ id }]), { headers: { "content-range": "0-0/1" } }),
    );

    const result = await useAdminReports().fetchReports(3, id);

    const url = new URL(String(send.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/rest/v1/user_reports");
    expect(url.searchParams.get("id")).toBe(`eq.${id}`);
    expect(url.searchParams.get("offset")).toBe("0");
    expect(result).toEqual({ reports: [{ id }], total: 1 });
  });
});
