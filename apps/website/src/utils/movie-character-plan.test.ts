import { describe, expect, it } from "vitest";
import { planMovieRoles, type MovieRolePlanRow } from "./movie-character-plan";

const draftIdFor = (key: string) => `draft:${key}`;
const castIds = new Map([
  [19506, 40],
  [7, 41],
]);

function row(over: Partial<MovieRolePlanRow> & { key: string }): MovieRolePlanRow {
  return { actor_id: null, character_name: "", voice_actor_id: 1, ...over };
}

describe("planMovieRoles", () => {
  it("gives a row the role of its TMDB cast entry, registering it once for every row that needs it", () => {
    const plan = planMovieRoles(
      [
        row({ key: "a", actor_id: 19506, character_name: "Ratchet" }),
        row({ key: "b", actor_id: 19506, character_name: "Ratchet", voice_actor_id: 2 }),
      ],
      castIds,
      [],
      draftIdFor,
    );
    expect(plan.roles.get("a")).toBe("draft:cast:40");
    expect(plan.roles.get("b")).toBe("draft:cast:40");
    expect(plan.drafts).toEqual({ "draft:cast:40": { name: "Ratchet", tmdb_cast_id: 40 } });
  });

  it("reuses a role already registered for the cast entry, whatever the row calls the character", () => {
    const plan = planMovieRoles(
      [row({ key: "a", actor_id: 19506, character_name: "Ratchet (voix)" })],
      castIds,
      [{ id: "role-1", name: "Ratchet", tmdb_cast_id: 40 }],
      draftIdFor,
    );
    expect(plan.roles.get("a")).toBe("role-1");
    expect(plan.drafts).toEqual({});
  });

  it("matches a character TMDB does not list by name, only against roles without a cast entry", () => {
    const existing = [
      { id: "cast-role", name: "Narrator", tmdb_cast_id: 41 },
      { id: "named-role", name: "narrator", tmdb_cast_id: null },
    ];
    const plan = planMovieRoles(
      [row({ key: "a", actor_id: "custom_1", character_name: "Narrator" })],
      castIds,
      existing,
      draftIdFor,
    );
    expect(plan.roles.get("a")).toBe("named-role");

    const unmatched = planMovieRoles(
      [row({ key: "a", actor_id: null, character_name: "Narrator" })],
      castIds,
      [existing[0]!],
      draftIdFor,
    );
    expect(unmatched.drafts).toEqual({
      "draft:name:narrator": { name: "Narrator", tmdb_cast_id: null },
    });
  });

  it("leaves rows without a voice actor or a character name alone", () => {
    const plan = planMovieRoles(
      [
        row({ key: "a", actor_id: 19506, character_name: "Ratchet", voice_actor_id: null }),
        row({ key: "b", actor_id: 7, character_name: "  " }),
      ],
      castIds,
      [],
      draftIdFor,
    );
    expect(plan.roles.size).toBe(0);
    expect(plan.drafts).toEqual({});
  });

  it("treats an actor outside the TMDB cast as a character without a cast entry", () => {
    const plan = planMovieRoles(
      [row({ key: "a", actor_id: 999, character_name: "Extra" })],
      castIds,
      [],
      draftIdFor,
    );
    expect(plan.drafts).toEqual({ "draft:name:extra": { name: "Extra", tmdb_cast_id: null } });
  });
});
