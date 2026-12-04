// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { getOrRenderOgImage, type RenderedOgImage } from "./cache";

const rendered = (byte: number, ttlSeconds = 3600): RenderedOgImage => ({
  png: new Uint8Array([byte]),
  ttlSeconds,
});

afterEach(() => vi.useRealTimers());

describe("getOrRenderOgImage", () => {
  it("renders once and then serves the cached image", async () => {
    const render = vi.fn(async () => rendered(1));
    const first = await getOrRenderOgImage("test:once", render);
    const second = await getOrRenderOgImage("test:once", render);
    expect(render).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(first?.etag).toMatch(/^"[\w-]+"$/);
  });

  it("keeps each image for the lifetime its card asked for", async () => {
    vi.useFakeTimers();
    const render = vi
      .fn<() => Promise<RenderedOgImage | null>>()
      .mockResolvedValueOnce(rendered(1, 60))
      .mockResolvedValueOnce(rendered(2, 60));
    const first = await getOrRenderOgImage("test:ttl", render);
    expect(first?.expiresAt).toBe(Date.now() + 60_000);

    vi.advanceTimersByTime(59_000);
    expect(await getOrRenderOgImage("test:ttl", render)).toBe(first);
    vi.advanceTimersByTime(2_000);
    const second = await getOrRenderOgImage("test:ttl", render);
    expect(render).toHaveBeenCalledTimes(2);
    expect(second?.png).toEqual(new Uint8Array([2]));
  });

  it("shares one render between concurrent requests", async () => {
    let finish: (value: RenderedOgImage) => void = () => {};
    const render = vi.fn(() => new Promise<RenderedOgImage>((resolve) => (finish = resolve)));
    const requests = [1, 2, 3].map(() => getOrRenderOgImage("test:shared", render));
    finish(rendered(9));
    const images = await Promise.all(requests);
    expect(render).toHaveBeenCalledTimes(1);
    expect(images[0]).toBe(images[2]);
  });

  it("remembers unknown records briefly", async () => {
    const render = vi.fn(async () => null);
    expect(await getOrRenderOgImage("test:missing", render)).toBeNull();
    expect(await getOrRenderOgImage("test:missing", render)).toBeNull();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("does not cache a failed render", async () => {
    const render = vi
      .fn<() => Promise<RenderedOgImage | null>>()
      .mockRejectedValueOnce(new Error("provider down"))
      .mockResolvedValueOnce(rendered(4));
    await expect(getOrRenderOgImage("test:failure", render)).rejects.toThrow("provider down");
    expect((await getOrRenderOgImage("test:failure", render))?.png).toEqual(new Uint8Array([4]));
    expect(render).toHaveBeenCalledTimes(2);
  });
});
