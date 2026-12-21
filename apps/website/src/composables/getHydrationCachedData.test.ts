import { describe, expect, it } from "vitest";
import { getHydrationCachedData, getRenderCachedData } from "./getHydrationCachedData";

describe("getHydrationCachedData", () => {
  it("reuses the SSR payload during initial hydration", () => {
    const payloadData = { dubbingProjects: [{ id: 1 }] };

    expect(
      getHydrationCachedData("detail", {
        isHydrating: true,
        payload: { data: { detail: payloadData } },
      }),
    ).toBe(payloadData);
  });

  it("does not reuse payload data during later client navigation", () => {
    const payloadData = { dubbingProjects: [{ id: 1 }] };

    expect(
      getHydrationCachedData("detail", {
        isHydrating: false,
        payload: { data: { detail: payloadData } },
      }),
    ).toBeUndefined();
  });
});

describe("getRenderCachedData", () => {
  const show = { serie: { name: "Show" } };

  it("reuses data an earlier component loaded in the same server render", () => {
    expect(
      getRenderCachedData("show-1-fr", {
        isHydrating: false,
        ssrContext: {},
        payload: { data: { "show-1-fr": show } },
      }),
    ).toBe(show);
  });

  it("loads normally when nothing was loaded yet in this server render", () => {
    expect(
      getRenderCachedData("show-1-fr", {
        isHydrating: false,
        ssrContext: {},
        payload: { data: {} },
      }),
    ).toBeUndefined();
  });

  it("still reuses the payload during hydration", () => {
    expect(
      getRenderCachedData("show-1-fr", {
        isHydrating: true,
        payload: { data: { "show-1-fr": show } },
      }),
    ).toBe(show);
  });

  it("refetches on later client navigation", () => {
    expect(
      getRenderCachedData("show-1-fr", {
        isHydrating: false,
        payload: { data: { "show-1-fr": show } },
      }),
    ).toBeUndefined();
  });
});
