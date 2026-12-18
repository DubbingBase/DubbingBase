import { describe, expect, it } from "vitest";
import { isAnswerCategory, parseAnswerTask } from "./contribution-tasks";

describe("parseAnswerTask", () => {
  it("reads a credit to confirm", () => {
    expect(
      parseAnswerTask("confirm_work_credit", {
        id: 9,
        language: "fr-FR",
        media_kind: "movie",
        media_content_id: 603,
        actor: { id: 4, firstname: "Ada", lastname: "Lovelace" },
        role: "Neo",
      }),
    ).toEqual({
      category: "confirm_work_credit",
      id: 9,
      language: "fr-FR",
      media: { kind: "movie", contentId: 603 },
      actor: { id: 4, firstname: "Ada", lastname: "Lovelace" },
      role: "Neo",
    });
  });

  it("reads a duplicate pair and refuses one that is not a pair", () => {
    const actor = (id: number) => ({ id, firstname: "A", lastname: "B", work_count: 3 });
    expect(
      parseAnswerTask("report_duplicate_actor", { id: "1:2", actors: [actor(1), actor(2)] }),
    ).toMatchObject({ id: "1:2", actors: [{ id: 1, workCount: 3 }, { id: 2 }] });
    expect(parseAnswerTask("report_duplicate_actor", { id: "1:2", actors: [actor(1)] })).toBeNull();
  });

  it("keeps the role candidates and the evidence of a Wikipedia review", () => {
    const task = parseAnswerTask("review_wikipedia_credit", {
      id: 3,
      content_type: "movie",
      content_id: 11,
      language: "fr-FR",
      evidence: { firstname: "Jo", lastname: "Doe", source_character_name: "Big Boss" },
      roles: [{ id: "r1", name: "Boss" }, { id: 5 }],
    });
    expect(task).toMatchObject({
      actor: "Jo Doe",
      sourceCharacterName: "Big Boss",
      roles: [{ id: "r1", name: "Boss" }],
    });
  });

  it("returns null for the wrong shape and recognises the categories", () => {
    expect(parseAnswerTask("localize_character", "nope")).toBeNull();
    expect(
      parseAnswerTask("confirm_external_id", { id: 1, field: "other", value: "x" }),
    ).toBeNull();
    expect(isAnswerCategory("localize_character")).toBe(true);
    expect(isAnswerCategory("enrich_studio")).toBe(false);
  });
});
