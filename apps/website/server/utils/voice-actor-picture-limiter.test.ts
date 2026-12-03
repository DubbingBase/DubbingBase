import { describe, expect, it } from "vitest";
import { createInMemoryUploadLimiter } from "./voice-actor-picture";

describe("createInMemoryUploadLimiter", () => {
  it("allows 10 uploads per key per minute, then again after the window", async () => {
    let time = 0;
    const limiter = createInMemoryUploadLimiter(() => time);

    for (let i = 0; i < 10; i++) expect((await limiter.limit({ key: "a" })).success).toBe(true);
    expect((await limiter.limit({ key: "a" })).success).toBe(false);
    expect((await limiter.limit({ key: "b" })).success).toBe(true);

    time = 60_000;
    expect((await limiter.limit({ key: "a" })).success).toBe(true);
  });
});
