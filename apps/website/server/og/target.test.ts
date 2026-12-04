import { describe, expect, it } from "vitest";
import { ogTargetKey, parseOgPath } from "./target";

describe("parseOgPath", () => {
  it("parses every supported card", () => {
    expect(parseOgPath("home.png")).toEqual({ type: "home" });
    expect(parseOgPath("voice-actor/42.png")).toEqual({ type: "voice-actor", id: 42 });
    expect(parseOgPath("actor/6384.png")).toEqual({ type: "actor", id: 6384 });
    expect(parseOgPath("movie/603.png")).toEqual({ type: "movie", id: 603 });
    expect(parseOgPath("show/1399.png")).toEqual({ type: "show", id: 1399 });
    expect(parseOgPath("game/1942")).toEqual({ type: "game", id: 1942 });
    expect(parseOgPath("season/1399/2.png")).toEqual({ type: "season", id: 1399, season: 2 });
    expect(parseOgPath("season/1399/0.png")).toEqual({ type: "season", id: 1399, season: 0 });
    expect(parseOgPath("episode/1399/2/5.png")).toEqual({
      type: "episode",
      id: 1399,
      season: 2,
      episode: 5,
    });
  });

  it.each([
    "",
    "unknown/1.png",
    "movie/0.png",
    "movie/-1.png",
    "movie/1.5.png",
    "movie/abc.png",
    "movie/12345678901234567890.png",
    "movie/603/extra.png",
    "movie.png",
    "home/1.png",
    "season/1399.png",
    "episode/1399/2/0.png",
    "episode/1399/2.png",
    "movie/603.png/more",
    "../movie/603.png",
  ])("rejects %j", (path) => {
    expect(parseOgPath(path)).toBeNull();
  });

  it("gives each card its own cache key", () => {
    const keys = [
      "home.png",
      "movie/1.png",
      "show/1.png",
      "season/1/1.png",
      "season/1/2.png",
      "episode/1/1/1.png",
      "episode/1/1/2.png",
    ].map((path) => {
      const target = parseOgPath(path);
      if (!target) throw new Error(path);
      return ogTargetKey(target);
    });
    expect(new Set(keys).size).toBe(keys.length);
  });
});
