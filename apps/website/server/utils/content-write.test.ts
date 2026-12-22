import { describe, expect, it } from "vitest";
import { mayAddContent } from "./content-write";

const write = {
  method: "POST",
  pathname: "/api/v1/movie/550/credits",
  status: 200,
  anonymous: false,
};

describe("mayAddContent", () => {
  it("matches a successful authenticated write", () => {
    expect(mayAddContent(write)).toBe(true);
    expect(mayAddContent({ ...write, method: "PATCH", status: 201 })).toBe(true);
  });

  it.each([
    { method: "GET" },
    { status: 400 },
    { anonymous: true },
    { pathname: "/movie/550" },
    { pathname: "/api/process-media-queue" },
    { pathname: "/api/media-queue" },
  ])("ignores %o", (change) => {
    expect(mayAddContent({ ...write, ...change })).toBe(false);
  });
});
