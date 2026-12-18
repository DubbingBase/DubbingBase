import { afterEach, describe, expect, it, vi } from "vitest";

const tmdb = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../api/tmdb", () => ({
  TMDBClient: class {
    get = tmdb.get;
  },
}));

import { checkExternalId, namesMatch } from "./external-id-check";

afterEach(() => {
  vi.unstubAllGlobals();
  tmdb.get.mockReset();
});

describe("namesMatch", () => {
  it("ignores case, accents, punctuation and word order", () => {
    expect(namesMatch("Hélène  Bizot", "bizot, helene")).toBe(true);
    expect(namesMatch("Jean Dupont", "Jean Dupont-Martin")).toBe(false);
    expect(namesMatch("", "")).toBe(false);
  });
});

describe("checkExternalId", () => {
  it("compares the TMDB person's name with the profile", async () => {
    tmdb.get.mockResolvedValue({ name: "Ada Lovelace" });
    expect(await checkExternalId("tmdb_id", "7", "Lovelace Ada")).toEqual({
      found: true,
      verified: true,
      foundName: "Ada Lovelace",
    });
    tmdb.get.mockResolvedValue({ name: "Someone Else" });
    expect(await checkExternalId("tmdb_id", "7", "Ada Lovelace")).toMatchObject({
      found: true,
      verified: false,
    });
  });

  it("reports an unknown TMDB id and rethrows an outage", async () => {
    tmdb.get.mockRejectedValueOnce(new Error("TMDB API error: 404"));
    expect(await checkExternalId("tmdb_id", "7", "Ada Lovelace")).toEqual({ found: false });
    tmdb.get.mockRejectedValueOnce(new Error("TMDB API error: 503"));
    await expect(checkExternalId("tmdb_id", "7", "Ada Lovelace")).rejects.toThrow("503");
  });

  it("matches a Wikidata label or alias and reports a missing entity", async () => {
    const respond = (entities: unknown) =>
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: true, json: async () => ({ entities }) }),
      );
    respond({
      Q1: {
        labels: { en: { language: "en", value: "A. Lovelace" } },
        aliases: { en: [{ language: "en", value: "Ada Lovelace" }] },
      },
    });
    expect(await checkExternalId("wikidata_id", "Q1", "Ada Lovelace")).toEqual({
      found: true,
      verified: true,
      foundName: "Ada Lovelace",
    });
    respond({ Q2: { id: "Q2", missing: "" } });
    expect(await checkExternalId("wikidata_id", "Q2", "Ada Lovelace")).toEqual({ found: false });
  });
});
