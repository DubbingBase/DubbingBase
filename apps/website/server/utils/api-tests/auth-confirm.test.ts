// @vitest-environment node
import { createApp, setCookie, toWebHandler, type H3Event } from "h3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../../routes/auth/confirm";

const verifyOtp = vi.hoisted(() => vi.fn());

vi.mock("#supabase/server", () => ({
  serverSupabaseClient: (event: H3Event) => ({
    auth: {
      verifyOtp: async (input: unknown) => {
        const result = await verifyOtp(input);
        if (result.data.session) setCookie(event, "test-session", "present");
        return result;
      },
    },
  }),
}));

const token = "a".repeat(56);
const pkceToken = `pkce_${token}`;
const path = "https://dubbingbase.example/auth/confirm";

function openLink(query: string) {
  const app = createApp().use("/auth/confirm", handler);
  return toWebHandler(app)(new Request(`${path}?${query}`));
}

function confirm(body: Record<string, string>, site = "same-origin") {
  const app = createApp().use("/auth/confirm", handler);
  return toWebHandler(app)(
    new Request(path, {
      method: "POST",
      body: new URLSearchParams(body),
      headers: { "sec-fetch-site": site },
    }),
  );
}

beforeEach(() => {
  verifyOtp.mockReset();
  verifyOtp.mockResolvedValue({ data: { session: {} }, error: null });
});

describe("email authentication callback", () => {
  it("shows a confirmation form without consuming an email link on GET", async () => {
    const response = await openLink(`token_hash=${token}&type=email`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await response.text()).toContain('method="post"');
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it.each(["email", "magiclink", "signup"])(
    "verifies %s and preserves session cookies on a fixed redirect",
    async (type) => {
      const response = await confirm({
        token_hash: token,
        type,
        next: "https://elsewhere.example",
      });
      expect(verifyOtp).toHaveBeenCalledWith({ token_hash: token, type });
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe("/profile");
      expect(response.headers.get("set-cookie")).toContain("test-session=present");
      expect(response.headers.get("cache-control")).toBe("no-store");
    },
  );

  it("preserves the PKCE prefix from the email through confirmation", async () => {
    const link = await openLink(`token_hash=${pkceToken}&type=email`);
    expect(link.status).toBe(200);
    expect(await link.text()).toContain(`name="token_hash" value="${pkceToken}"`);
    expect(verifyOtp).not.toHaveBeenCalled();

    const response = await confirm({ token_hash: pkceToken, type: "email" });
    expect(verifyOtp).toHaveBeenCalledTimes(1);
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: pkceToken, type: "email" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/profile");
    expect(response.headers.get("set-cookie")).toContain("test-session=present");
  });

  it("rejects malformed or repeated tokens and unsupported actions", async () => {
    expect((await openLink(`token_hash=${token}&token_hash=${token}&type=email`)).status).toBe(400);
    expect((await confirm({ token_hash: "<invalid>", type: "email" })).status).toBe(400);
    expect((await confirm({ token_hash: "pkce_<invalid>", type: "email" })).status).toBe(400);
    expect((await confirm({ token_hash: token, type: "recovery" })).status).toBe(400);
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("rejects a cross-origin POST", async () => {
    expect((await confirm({ token_hash: token, type: "email" }, "cross-site")).status).toBe(403);
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("does not sign in or redirect when the link is expired or no session is returned", async () => {
    verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: new Error("expired token") });
    verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: null });
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await confirm({ token_hash: token, type: "email" });
      expect(response.status).toBe(400);
      expect(response.headers.has("location")).toBe(false);
      expect(response.headers.has("set-cookie")).toBe(false);
    }
  });
});
