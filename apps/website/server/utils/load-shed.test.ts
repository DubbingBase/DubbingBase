import { createServer, request as httpRequest } from "node:http";
import { createApp, createRouter, defineEventHandler, toNodeListener, toWebHandler } from "h3";
import { describe, expect, it } from "vitest";
import { InFlightLimiter, isLimitedRequest, maxInFlightFromEnv } from "./load-shed";

describe("in-flight limiter", () => {
  it("rejects past the cap and frees a slot exactly once", () => {
    const limiter = new InFlightLimiter(2);
    const first = limiter.tryAcquire();
    const second = limiter.tryAcquire();
    expect(limiter.tryAcquire()).toBeNull();
    first?.();
    first?.();
    expect(limiter.current).toBe(1);
    expect(limiter.tryAcquire()).not.toBeNull();
    second?.();
  });

  it("reads the cap from the environment with a safe default", () => {
    expect(maxInFlightFromEnv({ MAX_INFLIGHT_REQUESTS: "40" })).toBe(40);
    expect(maxInFlightFromEnv({ MAX_INFLIGHT_REQUESTS: "0" })).toBe(96);
    expect(maxInFlightFromEnv({})).toBe(96);
  });
});

describe("which requests are limited", () => {
  const seen: boolean[] = [];
  const app = createApp();
  const router = createRouter();
  router.get(
    "/**",
    defineEventHandler((event) => {
      seen.push(isLimitedRequest(event, new URL(event.path, "http://x").pathname));
      return "ok";
    }),
  );
  app.use(router);

  it("limits network requests for pages but not assets", async () => {
    seen.length = 0;
    const server = createServer(toNodeListener(app));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("server has no TCP address");
    const { port } = address;
    const get = (path: string) =>
      new Promise<void>((resolve, reject) => {
        httpRequest({ host: "127.0.0.1", port, path }, (res) => {
          res.resume();
          res.on("end", resolve);
        })
          .on("error", reject)
          .end();
      });
    await get("/fr/movie/1");
    await get("/_nuxt/entry.js");
    await get("/favicon.ico");
    await new Promise<void>((resolve) => server.close(() => resolve()));
    expect(seen).toEqual([true, false, false]);
  });

  it("never limits in-process calls that use a mock request", async () => {
    seen.length = 0;
    await toWebHandler(app)(new Request("http://localhost/fr/movie/1"));
    expect(seen).toEqual([false]);
  });
});
