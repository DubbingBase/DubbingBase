import { describe, expect, it } from "vitest";
import {
  DEFAULT_ENQUEUE_MIN_POPULARITY,
  enqueueOnNavigateMinPopularity,
  shouldEnqueueOnNavigate,
} from "./enqueue-on-navigate";

const popular = { popularity: 40, adult: false, external_ids: { wikidata_id: "Q1" } };

describe("enqueueOnNavigateMinPopularity", () => {
  it("defaults when unset, empty or not a number", () => {
    expect(enqueueOnNavigateMinPopularity({})).toBe(DEFAULT_ENQUEUE_MIN_POPULARITY);
    expect(enqueueOnNavigateMinPopularity({ ENQUEUE_ON_NAVIGATE_MIN_POPULARITY: " " })).toBe(
      DEFAULT_ENQUEUE_MIN_POPULARITY,
    );
    expect(enqueueOnNavigateMinPopularity({ ENQUEUE_ON_NAVIGATE_MIN_POPULARITY: "lots" })).toBe(
      DEFAULT_ENQUEUE_MIN_POPULARITY,
    );
    expect(enqueueOnNavigateMinPopularity({ ENQUEUE_ON_NAVIGATE_MIN_POPULARITY: "-3" })).toBe(
      DEFAULT_ENQUEUE_MIN_POPULARITY,
    );
  });

  it("reads a number with either prefix, and 0 lowers the bar to everything", () => {
    expect(enqueueOnNavigateMinPopularity({ ENQUEUE_ON_NAVIGATE_MIN_POPULARITY: "35.5" })).toBe(
      35.5,
    );
    expect(enqueueOnNavigateMinPopularity({ NUXT_ENQUEUE_ON_NAVIGATE_MIN_POPULARITY: "0" })).toBe(
      0,
    );
  });

  it("turns queueing off", () => {
    expect(
      enqueueOnNavigateMinPopularity({ ENQUEUE_ON_NAVIGATE_MIN_POPULARITY: "OFF" }),
    ).toBeNull();
  });
});

describe("shouldEnqueueOnNavigate", () => {
  it("queues a popular title with no dubbing data", () => {
    expect(shouldEnqueueOnNavigate(popular, false, 20)).toBe(true);
    expect(shouldEnqueueOnNavigate({ ...popular, popularity: 20 }, false, 20)).toBe(true);
  });

  it("skips a title below the threshold or without a popularity", () => {
    expect(shouldEnqueueOnNavigate({ ...popular, popularity: 19.9 }, false, 20)).toBe(false);
    expect(shouldEnqueueOnNavigate({ ...popular, popularity: undefined }, false, 20)).toBe(false);
  });

  it("skips titles that already have dubbing data, adult titles and titles without Wikidata", () => {
    expect(shouldEnqueueOnNavigate(popular, true, 20)).toBe(false);
    expect(shouldEnqueueOnNavigate({ ...popular, adult: true }, false, 20)).toBe(false);
    expect(shouldEnqueueOnNavigate({ ...popular, external_ids: {} }, false, 20)).toBe(false);
    expect(shouldEnqueueOnNavigate(null, false, 20)).toBe(false);
  });

  it("does nothing when queueing is off", () => {
    expect(shouldEnqueueOnNavigate(popular, false, null)).toBe(false);
  });
});
