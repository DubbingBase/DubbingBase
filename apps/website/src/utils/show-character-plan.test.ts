import { describe, expect, it } from "vitest";
import { planShowRoles, type ShowRolePlanRow, type TmdbShowRole } from "./show-character-plan";

const draftIdFor = (key: string) => `draft:${key}`;
const fry = "5256c8c219c2956ff604858a";
const farnsworth = "5256c8c219c2956ff604858b";
const leela = "5256c8c219c2956ff604858c";
const rolesByPerson = new Map<number, readonly TmdbShowRole[]>([
  [
    15831,
    [
      { creditId: fry, character: "Philip J. Fry" },
      { creditId: farnsworth, character: "Professor Farnsworth (voice)" },
    ],
  ],
  [7, [{ creditId: leela, character: "Turanga Leela" }]],
]);

function row(over: Partial<ShowRolePlanRow> & { key: string }): ShowRolePlanRow {
  return { actor_id: null, character_name: "", voice_actor_id: 1, ...over };
}

describe("planShowRoles", () => {
  it("gives a row the role of its actor's credit, registering it once for every row that needs it", () => {
    const plan = planShowRoles(
      [
        row({ key: "a", actor_id: 15831, character_name: "Philip J. Fry" }),
        row({ key: "b", actor_id: 15831, character_name: "philip j. fry", voice_actor_id: 2 }),
      ],
      rolesByPerson,
      [],
      draftIdFor,
    );
    expect(plan.roles.get("a")).toBe(`draft:credit:${fry}`);
    expect(plan.roles.get("b")).toBe(`draft:credit:${fry}`);
    expect(plan.drafts).toEqual({
      [`draft:credit:${fry}`]: { name: "Philip J. Fry", tmdb_credit_id: fry },
    });
  });

  it("tells an actor's several characters apart by name, ignoring a trailing (voice)", () => {
    const plan = planShowRoles(
      [row({ key: "a", actor_id: 15831, character_name: "Professor Farnsworth" })],
      rolesByPerson,
      [],
      draftIdFor,
    );
    expect(Object.values(plan.drafts)).toEqual([
      { name: "Professor Farnsworth", tmdb_credit_id: farnsworth },
    ]);
  });

  it("takes an actor's only credit whatever the dub calls the character", () => {
    const plan = planShowRoles(
      [row({ key: "a", actor_id: 7, character_name: "Leela" })],
      rolesByPerson,
      [],
      draftIdFor,
    );
    expect(Object.values(plan.drafts)).toEqual([{ name: "Leela", tmdb_credit_id: leela }]);
  });

  it("gives a row of an actor with several characters and no matching name no credit", () => {
    const plan = planShowRoles(
      [row({ key: "a", actor_id: 15831, character_name: "Zoidberg" })],
      rolesByPerson,
      [],
      draftIdFor,
    );
    expect(plan.drafts).toEqual({
      "draft:name:zoidberg": { name: "Zoidberg", tmdb_credit_id: null },
    });
  });

  it("reuses the role already registered for the credit, or for the name when there is no credit", () => {
    const existing = [
      { id: "role-fry", name: "Fry", tmdb_credit_id: fry },
      { id: "role-narrator", name: "Narrator", tmdb_credit_id: null },
      { id: "role-other", name: "Narrator", tmdb_credit_id: leela },
    ];
    const plan = planShowRoles(
      [
        row({ key: "a", actor_id: 15831, character_name: "Philip J. Fry" }),
        row({ key: "b", actor_id: "custom_1", character_name: "narrator" }),
      ],
      rolesByPerson,
      existing,
      draftIdFor,
    );
    expect(plan.roles.get("a")).toBe("role-fry");
    expect(plan.roles.get("b")).toBe("role-narrator");
    expect(plan.drafts).toEqual({});
  });

  it("leaves rows without a voice actor or a character name alone", () => {
    const plan = planShowRoles(
      [
        row({ key: "a", actor_id: 7, character_name: "Leela", voice_actor_id: null }),
        row({ key: "b", actor_id: 7, character_name: "  " }),
      ],
      rolesByPerson,
      [],
      draftIdFor,
    );
    expect(plan.roles.size).toBe(0);
    expect(plan.drafts).toEqual({});
  });
});
