import { describe, expect, it } from "vitest";
import { OG_SUBJECTS, entityCard } from "./card";
import { INCOMPLETE_TTL_SECONDS, cardTtlSeconds, ogCacheControl } from "./policy";
import { OG_SUBJECT_STYLES } from "./subjects";

describe("card lifetimes", () => {
  it("gives every kind of card a lifetime, shorter for editable people than productions", () => {
    for (const subject of OG_SUBJECTS) {
      const ttl = cardTtlSeconds(entityCard({ locale: "en", subject, title: "T" }));
      expect(ttl).toBe(OG_SUBJECT_STYLES[subject].ttlSeconds);
      expect(ttl).toBeGreaterThan(INCOMPLETE_TTL_SECONDS);
    }
    expect(OG_SUBJECT_STYLES["voice-actor"].ttlSeconds).toBeLessThan(
      OG_SUBJECT_STYLES.movie.ttlSeconds,
    );
  });

  it("keeps a card built during a failure only briefly", () => {
    const card = entityCard({ locale: "en", subject: "movie", title: "T", complete: false });
    expect(cardTtlSeconds(card)).toBe(INCOMPLETE_TTL_SECONDS);
  });
});

describe("ogCacheControl", () => {
  it("never lets a downstream cache outlive the server copy", () => {
    expect(ogCacheControl(3600)).toEqual({
      cacheControl: "public, max-age=300, s-maxage=3600",
      cdnCacheControl: "public, max-age=3600",
    });
    expect(ogCacheControl(42.9).cacheControl).toBe("public, max-age=42, s-maxage=42");
    expect(ogCacheControl(0).cacheControl).toBe("public, max-age=1, s-maxage=1");
  });
});
