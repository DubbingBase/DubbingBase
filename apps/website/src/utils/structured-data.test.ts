import { describe, expect, it } from "vitest";
import {
  absoluteUrl,
  breadcrumbList,
  collectionPageNodes,
  creativeWorkNodes,
  imageMeta,
  isoDate,
  itemList,
  jsonLdLanguage,
  jsonLdScript,
  omitEmpty,
  openGraphLocale,
  personNodes,
  sameAsUrls,
  SCHEMA_CONTEXT,
  serializeJsonLd,
  tmdbPersonUrl,
  truncateMetaText,
  validHttpUrl,
  wikidataUrl,
} from "./structured-data";

const siteUrl = "https://dubbingbase.com";

// Same rule as `useLocalePath()` with `prefix_except_default` and `en` as the default locale.
const localePathFor = (locale: string) => (path: string) =>
  locale === "en" ? path : `/${locale}${path}`;

describe("serializeJsonLd", () => {
  it("escapes <, > and & so a value cannot close the script element", () => {
    const json = serializeJsonLd({
      "@context": SCHEMA_CONTEXT,
      "@type": "Thing",
      name: "</script><script>alert(1)</script> & <!--",
    });

    expect(json).not.toMatch(/[<>&]/);
    expect(json).toContain("\\u003c/script\\u003e");
    expect(json).toContain("\\u0026");
    expect(JSON.parse(json)).toMatchObject({ name: "</script><script>alert(1)</script> & <!--" });
  });

  it("drops empty values before serializing", () => {
    expect(
      JSON.parse(
        serializeJsonLd({
          "@context": SCHEMA_CONTEXT,
          "@type": "Thing",
          name: "A",
          image: "",
          description: undefined,
        }),
      ),
    ).toEqual({ "@context": SCHEMA_CONTEXT, "@type": "Thing", name: "A" });
  });

  it("builds a script entry that uses the same serialization", () => {
    expect(jsonLdScript({ "@context": SCHEMA_CONTEXT, "@type": "Thing", name: "A & B" })).toEqual({
      type: "application/ld+json",
      innerHTML: '{"@context":"https://schema.org","@type":"Thing","name":"A \\u0026 B"}',
    });
  });
});

describe("omitEmpty", () => {
  it("removes undefined, null, blank strings and containers left empty", () => {
    expect(
      omitEmpty({
        a: undefined,
        b: null,
        c: "",
        d: "   ",
        e: [],
        f: {},
        g: { h: "", i: [undefined, ""] },
        keep: "x",
      }),
    ).toEqual({ keep: "x" });
  });

  it("keeps 0 and false, and prunes arrays item by item", () => {
    expect(omitEmpty({ count: 0, flag: false, list: ["a", "", "b"] })).toEqual({
      count: 0,
      flag: false,
      list: ["a", "b"],
    });
  });
});

describe("jsonLdLanguage", () => {
  it("maps app locale codes to BCP 47 tags", () => {
    expect(jsonLdLanguage("en")).toBe("en-US");
    expect(jsonLdLanguage("fr")).toBe("fr-FR");
    expect(jsonLdLanguage("es")).toBe("es-ES");
    expect(jsonLdLanguage("ja")).toBe("ja-JP");
  });

  it("falls back to the default language for unknown codes", () => {
    expect(jsonLdLanguage("xx")).toBe("en-US");
  });
});

describe("breadcrumbList", () => {
  it("numbers the trail and localizes URLs for French and English", () => {
    const trail = (locale: string) =>
      breadcrumbList([
        { name: "Home", url: absoluteUrl(siteUrl, localePathFor(locale)("/")) },
        { name: "Movies", url: absoluteUrl(siteUrl, localePathFor(locale)("/movies")) },
        { name: "Dune", url: absoluteUrl(siteUrl, localePathFor(locale)("/movie/438631")) },
      ]);

    expect(trail("fr")).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: "https://dubbingbase.com/fr/" },
        {
          "@type": "ListItem",
          position: 2,
          name: "Movies",
          item: "https://dubbingbase.com/fr/movies",
        },
        {
          "@type": "ListItem",
          position: 3,
          name: "Dune",
          item: "https://dubbingbase.com/fr/movie/438631",
        },
      ],
    });
    expect(JSON.stringify(trail("en"))).toContain('"item":"https://dubbingbase.com/movie/438631"');
    expect(JSON.stringify(trail("en"))).not.toContain("/fr/");
  });

  it("skips entries without a name or a valid URL and keeps positions consecutive", () => {
    const list = breadcrumbList([
      { name: "Home", url: "https://dubbingbase.com/" },
      { name: "", url: "https://dubbingbase.com/movies" },
      { name: "Broken", url: "/relative" },
      { name: "Dune", url: "https://dubbingbase.com/movie/1" },
    ]);

    expect(list?.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "Home", item: "https://dubbingbase.com/" },
      { "@type": "ListItem", position: 2, name: "Dune", item: "https://dubbingbase.com/movie/1" },
    ]);
  });
});

describe("breadcrumbList without valid items", () => {
  it("returns undefined instead of an empty list", () => {
    expect(breadcrumbList([])).toBeUndefined();
    expect(breadcrumbList([{ name: "", url: "https://dubbingbase.com/" }])).toBeUndefined();
    expect(breadcrumbList([{ name: "Home", url: "/relative" }])).toBeUndefined();
  });
});

describe("absoluteUrl", () => {
  it("keeps the search template placeholder readable for the SearchAction target", () => {
    expect(absoluteUrl(siteUrl, `${localePathFor("fr")("/search")}?q={search_term_string}`)).toBe(
      "https://dubbingbase.com/fr/search?q={search_term_string}",
    );
  });
});

describe("personNodes", () => {
  it("emits plain Person nodes, bounded, without empty names or invalid URLs", () => {
    const people = [
      { name: "Ana", url: "https://dubbingbase.com/actor/1" },
      { name: "", url: "https://dubbingbase.com/actor/2" },
      { name: "Ben", url: "not a url" },
      { name: "Cleo" },
    ];

    expect(personNodes(people, 3)).toEqual([
      { "@type": "Person", name: "Ana", url: "https://dubbingbase.com/actor/1" },
      { "@type": "Person", name: "Ben", url: undefined },
      { "@type": "Person", name: "Cleo", url: undefined },
    ]);
    expect(personNodes(people, 1)).toHaveLength(1);
    const movie = JSON.parse(
      serializeJsonLd({
        "@context": SCHEMA_CONTEXT,
        "@type": "Movie",
        actor: personNodes(people),
      }),
    );
    expect(movie.actor[1]).toEqual({ "@type": "Person", name: "Ben" });
  });

  it("never emits a role wrapper", () => {
    expect(JSON.stringify(personNodes([{ name: "Ana" }]))).not.toContain("PerformanceRole");
  });
});

describe("external identifiers", () => {
  it("turns protocol-relative URLs into https and drops relative paths", () => {
    expect(validHttpUrl("//images.igdb.com/igdb/image/upload/t_cover_big/abc.jpg")).toBe(
      "https://images.igdb.com/igdb/image/upload/t_cover_big/abc.jpg",
    );
    expect(validHttpUrl("/supabase/storage/v1/object/public/studio_logos/a.png")).toBeUndefined();
    expect(validHttpUrl("images/a.png")).toBeUndefined();
    expect(validHttpUrl(null)).toBeUndefined();
  });

  it("accepts only absolute http(s) URLs", () => {
    expect(validHttpUrl("https://x.com/someone")).toBe("https://x.com/someone");
    expect(validHttpUrl("@someone")).toBeUndefined();
    expect(validHttpUrl("javascript:alert(1)")).toBeUndefined();
    expect(validHttpUrl("")).toBeUndefined();
    expect(validHttpUrl(42)).toBeUndefined();
  });

  it("builds Wikidata and TMDB profile URLs only from well-formed ids", () => {
    expect(wikidataUrl("Q42")).toBe("https://www.wikidata.org/wiki/Q42");
    expect(wikidataUrl("42")).toBeUndefined();
    expect(wikidataUrl("")).toBeUndefined();
    expect(wikidataUrl(null)).toBeUndefined();
    expect(tmdbPersonUrl(1234)).toBe("https://www.themoviedb.org/person/1234");
    expect(tmdbPersonUrl(0)).toBeUndefined();
    expect(tmdbPersonUrl(null)).toBeUndefined();
  });

  it("deduplicates sameAs candidates and drops invalid ones", () => {
    expect(sameAsUrls(["https://x.com/a", "https://x.com/a", "", "handle", undefined, 5])).toEqual([
      "https://x.com/a",
    ]);
  });

  it("accepts ISO dates only", () => {
    expect(isoDate("1980-05-03")).toBe("1980-05-03");
    expect(isoDate("1980")).toBe("1980");
    expect(isoDate("May 3rd")).toBeUndefined();
    expect(isoDate("")).toBeUndefined();
    expect(isoDate(null)).toBeUndefined();
  });
});

describe("itemList", () => {
  it("numbers the cards, skips unusable ones and bounds the list", () => {
    const list = itemList(
      [
        { name: "Dune", url: "https://dubbingbase.com/movie/1", image: "//image.tmdb.org/a.jpg" },
        { name: "", url: "https://dubbingbase.com/movie/2" },
        { name: "No URL", url: "/movie/3" },
        { name: "Alien", url: "https://dubbingbase.com/movie/4", image: "/relative.jpg" },
        { name: "Heat", url: "https://dubbingbase.com/movie/5" },
      ],
      2,
    );

    expect(list).toEqual({
      "@type": "ItemList",
      numberOfItems: 2,
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: "Dune",
          url: "https://dubbingbase.com/movie/1",
          image: "https://image.tmdb.org/a.jpg",
        },
        {
          "@type": "ListItem",
          position: 2,
          name: "Alien",
          url: "https://dubbingbase.com/movie/4",
          image: undefined,
        },
      ],
    });
  });

  it("returns undefined when no card is usable", () => {
    expect(itemList([])).toBeUndefined();
    expect(itemList([{ name: "", url: "https://dubbingbase.com/" }])).toBeUndefined();
  });
});

describe("collectionPageNodes", () => {
  it("nests the list as main entity and adds the page language and breadcrumb", () => {
    const [page, crumbs] = collectionPageNodes({
      name: "Films",
      url: "https://dubbingbase.com/fr/movies",
      locale: "fr",
      breadcrumb: [
        { name: "Accueil", url: "https://dubbingbase.com/fr" },
        { name: "Films", url: "https://dubbingbase.com/fr/movies" },
      ],
      items: [{ name: "Dune", url: "https://dubbingbase.com/fr/movie/1" }],
    });

    expect(page).toMatchObject({
      "@type": "CollectionPage",
      inLanguage: "fr-FR",
      mainEntity: { "@type": "ItemList", numberOfItems: 1 },
    });
    expect(crumbs).toMatchObject({ "@type": "BreadcrumbList" });
  });

  it("leaves the main entity out without items", () => {
    const [page] = collectionPageNodes({
      name: "Films",
      url: "https://dubbingbase.com/movies",
      locale: "en",
      breadcrumb: [],
      items: [],
    });

    expect(JSON.parse(serializeJsonLd([page]))[0]).not.toHaveProperty("mainEntity");
  });
});

describe("creativeWorkNodes", () => {
  it("keeps named works with a valid URL, bounded", () => {
    expect(
      creativeWorkNodes(
        [
          { name: "Dune", url: "https://dubbingbase.com/movie/1" },
          { name: "Nameless", url: "" },
          { name: "Alien", url: "https://dubbingbase.com/movie/2" },
        ],
        1,
      ),
    ).toEqual([{ "@type": "CreativeWork", name: "Dune", url: "https://dubbingbase.com/movie/1" }]);
  });
});

describe("openGraphLocale", () => {
  it("derives the Open Graph locale from the app locales", () => {
    expect(openGraphLocale("fr")).toBe("fr_FR");
    expect(openGraphLocale("en")).toBe("en_US");
    expect(openGraphLocale("es")).toBe("es_ES");
    expect(openGraphLocale("ja")).toBe("ja_JP");
    expect(openGraphLocale("xx")).toBe("en_US");
  });
});

describe("truncateMetaText", () => {
  it("returns short text unchanged apart from collapsed whitespace", () => {
    expect(truncateMetaText("  A  short\ntext ")).toBe("A short text");
  });

  it("cuts at a word boundary and ends with one ellipsis character", () => {
    const text = "alpha beta gamma delta epsilon zeta eta theta iota kappa";
    const result = truncateMetaText(text, 30);

    expect(result).toBe("alpha beta gamma delta…");
    expect(result.length).toBeLessThanOrEqual(30);
    expect(result).not.toContain("...");
  });

  it("keeps a word that ends exactly at the limit and drops trailing punctuation", () => {
    expect(truncateMetaText("alpha beta, gamma delta", 11)).toBe("alpha beta…");
  });

  it("cuts text without spaces at the limit", () => {
    const result = truncateMetaText("あ".repeat(200));

    expect(Array.from(result)).toHaveLength(160);
    expect(result.endsWith("…")).toBe(true);
  });

  it("never leaves half of a surrogate pair", () => {
    // 20 code units hold ten whole emoji; an odd limit would split the eleventh in half.
    expect(truncateMetaText("😀".repeat(100), 21)).toBe("😀".repeat(10) + "…");
    expect(truncateMetaText("😀".repeat(100), 20)).toBe("😀".repeat(9) + "…");
  });
});

describe("imageMeta", () => {
  it("gives the Open Graph and Twitter image entries for an image", () => {
    expect(imageMeta("https://image.tmdb.org/a.jpg")).toEqual([
      { property: "og:image", content: "https://image.tmdb.org/a.jpg" },
      { name: "twitter:image", content: "https://image.tmdb.org/a.jpg" },
    ]);
    expect(imageMeta("https://image.tmdb.org/a.jpg", { twitter: false })).toEqual([
      { property: "og:image", content: "https://image.tmdb.org/a.jpg" },
    ]);
  });

  it("gives no entry at all when the page has no image", () => {
    expect(imageMeta("")).toEqual([]);
    expect(imageMeta("  ")).toEqual([]);
    expect(imageMeta(null)).toEqual([]);
    expect(imageMeta(undefined)).toEqual([]);
  });
});
