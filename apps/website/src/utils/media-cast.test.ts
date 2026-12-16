import { describe, expect, it } from "vitest";
import {
  countCreditedDubWorks,
  hasOriginalVersion,
  isOriginalVersionQuery,
  matchCastWorks,
  originalVersionCast,
  sameMediaId,
  summarizeCastCompletion,
} from "./media-cast";

describe("public dubbing credit count", () => {
  it("counts unique visible credits independently of TVDB links", () => {
    expect(
      countCreditedDubWorks([
        { id: "1-10", dubbingWorkId: 10, voiceActor: { id: 1 }, tvdbCharacterId: null },
        { id: "2-10", dubbingWorkId: 10, voiceActor: { id: 1 } },
        { id: "work-11", dubbingWorkId: 11, voiceActor: { id: 1 } },
        { id: "work-12", dubbingWorkId: 12, voiceActor: null },
        { id: 3, voiceActor: null },
      ]),
    ).toBe(2);
    expect(countCreditedDubWorks([])).toBe(0);
  });
});

describe("cast completion", () => {
  const cast = [
    { id: 1, voiceActor: { id: 1 }, tvdbCharacterId: 11 },
    { id: 2, voiceActor: { id: 2 }, tvdbCharacterId: null },
    { id: 3, voiceActor: null, tvdbCharacterId: 13 },
    { id: 4, voiceActor: null, tvdbCharacterId: null },
  ];

  it("counts entries with both a voice actor and a saved TVDB link for a dub", () => {
    expect(summarizeCastCompletion(cast, (actor) => actor.tvdbCharacterId != null, true)).toEqual({
      complete: 1,
      total: 4,
      percent: 25,
      requiresVoiceActor: true,
    });
  });

  it("counts saved links independently of voice actor assignments for original casts", () => {
    expect(summarizeCastCompletion(cast, (actor) => actor.tvdbCharacterId != null, false)).toEqual({
      complete: 2,
      total: 4,
      percent: 50,
      requiresVoiceActor: false,
    });
  });

  it("hides completion for empty casts and reserves 100% for fully complete casts", () => {
    expect(summarizeCastCompletion([], () => true, true)).toBeNull();
    const nearlyComplete = Array.from({ length: 201 }, (_, id) => ({ id }));
    expect(summarizeCastCompletion(nearlyComplete, (actor) => actor.id !== 0, false)?.percent).toBe(
      99,
    );
    expect(summarizeCastCompletion(nearlyComplete, () => true, false)?.percent).toBe(100);
  });
});

describe("matchCastWorks", () => {
  it("keeps every work when multiple voice actors share an actor", () => {
    const result = matchCastWorks(
      [{ id: 10 }],
      [
        { id: 1, actor_id: 10 },
        { id: 2, actor_id: 10 },
      ],
    );

    expect(result.matches[0]?.works.map((work) => work.id)).toEqual([1, 2]);
    expect(result.unmatchedWorks).toEqual([]);
  });

  it("returns works whose actor is absent from the media credits", () => {
    const result = matchCastWorks(
      [{ id: 10 }],
      [
        { id: 1, actor_id: 10 },
        { id: 2, actor_id: 99 },
        { id: 3, actor_id: null },
      ],
    );

    expect(result.unmatchedWorks.map((work) => work.id)).toEqual([2, 3]);
  });

  it("preserves work order and numeric/string actor ID matching", () => {
    const result = matchCastWorks(
      [{ id: 10 }, { id: 11 }],
      [
        { id: 1, actor_id: "10" },
        { id: 2, actor_id: 10 },
        { id: 3, actor_id: null },
        { id: 4, actor_id: 99 },
      ],
    );

    expect(result.matches.map(({ works }) => works.map(({ id }) => id))).toEqual([[1, 2], []]);
    expect(result.unmatchedWorks.map(({ id }) => id)).toEqual([3, 4]);
  });

  it("keeps each actor's matching work bucket and unmatched work IDs stable", () => {
    const result = matchCastWorks(
      [{ id: 10 }, { id: 10 }],
      [
        { id: 1, actor_id: 10 },
        { id: 2, actor_id: 99 },
        { id: 1, actor_id: null },
      ],
    );

    expect(result.matches.map(({ works }) => works.map(({ id }) => id))).toEqual([[1], [1]]);
    expect(result.matches[0]?.works).not.toBe(result.matches[1]?.works);
    expect(result.unmatchedWorks.map(({ actor_id }) => actor_id)).toEqual([99]);
  });
});

describe("sameMediaId", () => {
  it("matches equivalent numeric IDs regardless of serialization", () => {
    expect(sameMediaId("123", 123)).toBe(true);
    expect(sameMediaId("123", 124)).toBe(false);
    expect(sameMediaId(null, 123)).toBe(false);
  });
});

describe("original version casting", () => {
  it("requires a known language and cast before exposing the original version", () => {
    expect(hasOriginalVersion("fr", [{ id: 1 }])).toBe(true);
    expect(hasOriginalVersion(null, [{ id: 1 }])).toBe(false);
    expect(hasOriginalVersion("fr", [])).toBe(false);
    expect(isOriginalVersionQuery("original")).toBe(true);
    expect(isOriginalVersionQuery(["original"])).toBe(true);
    expect(isOriginalVersionQuery("42")).toBe(false);
  });

  it("uses cast performers without borrowing credits from a real same-language dub", () => {
    const cast = [{ id: 10, name: "Original Actor" }];

    const result = originalVersionCast(cast);

    expect(result).toHaveLength(1);
    expect(result[0]?.name).toBe("Original Actor");
    expect(result[0]?.voiceActor).toBeNull();
  });
});
