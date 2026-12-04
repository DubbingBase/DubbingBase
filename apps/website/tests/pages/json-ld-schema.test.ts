import { describe, expect, it } from "vitest";
import { expandWithSchemaOrg } from "./schema-org-expansion";

describe("schema.org expansion guard", () => {
  it("expands a valid document", async () => {
    const expanded = await expandWithSchemaOrg([
      { "@context": "https://schema.org", "@type": "Movie", name: "Dune" },
    ]);

    expect(expanded).toHaveLength(1);
  });

  it("rejects a property schema.org does not define and names it", async () => {
    await expect(
      expandWithSchemaOrg([
        { "@context": "https://schema.org", "@type": "Movie", name: "Dune", fakeProperty: "x" },
      ]),
    ).rejects.toThrow(/fakeProperty/);
  });

  it("rejects Google's query-input, which is not a schema.org property", async () => {
    await expect(
      expandWithSchemaOrg([
        {
          "@context": "https://schema.org",
          "@type": "SearchAction",
          target: "https://dubbingbase.com/search?q={search_term_string}",
          "query-input": "required name=search_term_string",
        },
      ]),
    ).rejects.toThrow(/query-input/);
  });

  it("rejects a type schema.org does not define", async () => {
    await expect(
      expandWithSchemaOrg([{ "@context": "https://schema.org", "@type": "FakeType", name: "x" }]),
    ).rejects.toThrow();
  });

  it("refuses any other remote context", async () => {
    await expect(
      expandWithSchemaOrg([{ "@context": "https://example.com/context", name: "x" }]),
    ).rejects.toThrow(/example\.com/);
  });
});
