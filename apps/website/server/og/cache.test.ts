// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { getOrRenderOgImage } from "./cache";

const png = (...bytes: number[]) => new Uint8Array(bytes);

describe("getOrRenderOgImage", () => {
  it("renders once and then serves the cached image", async () => {
    const render = vi.fn(async () => png(1, 2, 3));
    const first = await getOrRenderOgImage("test:once", render);
    const second = await getOrRenderOgImage("test:once", render);
    expect(render).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(first?.etag).toMatch(/^"[\w-]+"$/);
  });

  it("shares one render between concurrent requests", async () => {
    let finish: (value: Uint8Array) => void = () => {};
    const render = vi.fn(() => new Promise<Uint8Array>((resolve) => (finish = resolve)));
    const requests = [1, 2, 3].map(() => getOrRenderOgImage("test:shared", render));
    finish(png(9));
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
      .fn<() => Promise<Uint8Array | null>>()
      .mockRejectedValueOnce(new Error("provider down"))
      .mockResolvedValueOnce(png(4));
    await expect(getOrRenderOgImage("test:failure", render)).rejects.toThrow("provider down");
    expect((await getOrRenderOgImage("test:failure", render))?.png).toEqual(png(4));
    expect(render).toHaveBeenCalledTimes(2);
  });
});
