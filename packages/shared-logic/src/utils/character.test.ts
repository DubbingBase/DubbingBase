import { describe, it, expect } from "vitest";
import { normalizeCharacterName, findCharacter, selectTvdbCharacter } from "./character";

describe("normalizeCharacterName", () => {
  it("should return empty string for empty input", () => {
    expect(normalizeCharacterName("")).toBe("");
    expect(normalizeCharacterName(null)).toBe("");
    expect(normalizeCharacterName(undefined)).toBe("");
  });

  it("should convert to lowercase", () => {
    expect(normalizeCharacterName("Peter Parker")).toBe("peter parker");
  });

  it("should remove text in parentheses", () => {
    expect(normalizeCharacterName("Spider-Man (Peter Parker)")).toBe("spider-man");
    expect(normalizeCharacterName("Batman (uncredited)")).toBe("batman");
  });

  it("should remove text in quotes", () => {
    expect(normalizeCharacterName('James "Logan" Howlett')).toBe("james howlett");
    expect(normalizeCharacterName("Dwayne 'The Rock' Johnson")).toBe("dwayne johnson");
  });

  it("should normalize spaces", () => {
    expect(normalizeCharacterName("  Iron   Man  ")).toBe("iron man");
  });

  it("should handle combination of modifications", () => {
    expect(normalizeCharacterName('  Peter   "Spider-Man" Parker (young) ')).toBe("peter parker");
  });
});

describe("findCharacter", () => {
  it("should return false for falsy inputs", () => {
    expect(findCharacter("", "Batman")).toBe(false);
    expect(findCharacter("Batman", "")).toBe(false);
    expect(findCharacter(null, "Batman")).toBe(false);
  });

  it("should return true for exact matches", () => {
    expect(findCharacter("Batman", "Batman")).toBe(true);
    expect(findCharacter("Peter Parker", "peter parker")).toBe(true);
  });

  it("should match multiple characters separated by slash", () => {
    expect(findCharacter("Peter Parker / Spider-Man", "Spider-Man")).toBe(true);
    expect(findCharacter("Peter Parker", "Peter Parker / Spider-Man")).toBe(true);
    expect(findCharacter("Batman / Bruce Wayne", "Bruce Wayne")).toBe(true);
  });

  it("should match when one name is fully contained in another as words", () => {
    expect(findCharacter("Peter Parker", "Peter")).toBe(true);
    expect(findCharacter("Peter", "Peter Parker")).toBe(true);
    expect(findCharacter("Spider-Man", "The Amazing Spider-Man")).toBe(true);
    expect(findCharacter("The Amazing Spider-Man", "Spider-Man")).toBe(true);
  });

  it("should not match partial words (prevent false positives)", () => {
    expect(findCharacter("Samantha", "Sam")).toBe(false);
    expect(findCharacter("Sam", "Samantha")).toBe(false);
    expect(findCharacter("Tony Stark", "Ton")).toBe(false);
    expect(findCharacter("Robb Stark", "Rob")).toBe(false);
  });

  it("should handle complex names with parentheses and quotes", () => {
    expect(findCharacter("Peter Parker (Spider-Man)", "Peter Parker")).toBe(true);
    // Since parentheses are removed in normalization: 'Peter Parker (Spider-Man)' becomes 'peter parker'
    expect(findCharacter("Peter Parker (Spider-Man)", "Spider-Man")).toBe(false);

    // Test with quotes
    expect(findCharacter('James "Logan" Howlett', "James Howlett")).toBe(true);
    expect(findCharacter('James "Logan" Howlett', "Logan")).toBe(false); // "Logan" is removed in normalization
  });
});

describe("selectTvdbCharacter", () => {
  const movie671 = [
    { id: 1, name: "Ron Weasley", image: "https://artworks.thetvdb.com/ron-2001.jpg" },
    { id: 2, name: "Harry Potter", image: "https://artworks.thetvdb.com/harry.jpg" },
  ];
  const movie672 = [
    { id: 9, name: "Ron Weasley", image: "https://artworks.thetvdb.com/ron-2002.jpg" },
  ];

  it("resolves the two Ron Weasley movies separately from their own production", () => {
    expect(selectTvdbCharacter(["Ron Weasley"], movie671)).toEqual({
      id: "1",
      image: "https://artworks.thetvdb.com/ron-2001.jpg",
    });
    expect(selectTvdbCharacter(["ron weasley (voice)"], movie672)).toEqual({
      id: "9",
      image: "https://artworks.thetvdb.com/ron-2002.jpg",
    });
  });

  it("considers every supplied name", () => {
    expect(selectTvdbCharacter(["Unknown", "Harry Potter"], movie671)?.id).toBe("2");
  });

  it.each([
    ["Rick O'Connell", 'Richard "Rick" O\'Connell'],
    ["Rick O'Connell", "Richard ‘Rick’ O’Connell (voice)"],
    ["Anne-Marie O'Neil", "ANNE‑MARIE O’NEIL (voice) (uncredited)"],
    ["Spider-Man", "Peter Parker / Spider-Man"],
  ])("matches %s to %s", (name, tvdbName) => {
    expect(selectTvdbCharacter([name], [{ id: 5, name: tvdbName }])?.id).toBe("5");
  });

  it("prefers an exact name to an alias, regardless of the supplied name order", () => {
    expect(
      selectTvdbCharacter(
        ["Rick O'Connell", "Richard O'Connell"],
        [
          { id: 1, name: 'Richard "Rick" O\'Connell' },
          { id: 2, name: "Richard O'Connell" },
        ],
      )?.id,
    ).toBe("2");
  });

  it("ignores word containment and preserves meaningful qualifiers", () => {
    expect(selectTvdbCharacter(["Guard"], [{ id: 1, name: "Prison Guard" }])).toBeNull();
    expect(selectTvdbCharacter(["John Smith"], [{ id: 1, name: "John Smith (young)" }])).toBeNull();
    expect(
      selectTvdbCharacter(
        ["John Smith"],
        [
          { id: 1, name: "John Smith" },
          { id: 2, name: "Young John Smith" },
        ],
      )?.id,
    ).toBe("1");
  });

  it("leaves tied explicit aliases unresolved", () => {
    expect(
      selectTvdbCharacter(
        ["Robin"],
        [
          { id: 1, name: "Dick Grayson / Robin" },
          { id: 2, name: "Jason Todd / Robin" },
        ],
      ),
    ).toBeNull();
  });

  it("prefers an exact standalone name to a name in a multi-role credit", () => {
    expect(
      selectTvdbCharacter(
        ["Robin"],
        [
          { id: 1, name: "Dick Grayson / Robin" },
          { id: 2, name: "Robin" },
        ],
      )?.id,
    ).toBe("2");
  });

  it.each([
    ["Alex O'Connell", 'Alexander "Alex" Rupert O\'Connell', "Freddie Boath"],
    ['Obi-Wan "Ben" Kenobi', "Ben Obi-Wan Kenobi", "Alec Guinness"],
    ["Ser Jorah Mormont", "Jorah Mormont", "Iain Glen"],
    ["Prince Daemon Targaryen", "Daemon Targaryen", "Matt Smith"],
    ["Juanita 'Princess' Sánchez", "Juanita ‘Princess’ Sanchez", "Paola Lázaro"],
    ["Donquixote Doflamingo (voice)", "Doflamingo Donquixote", "Hideyuki Tanaka"],
    ["Rock Lee (voice)", "Rock-Lee", "Yōichi Masukawa"],
  ])("aligns the cast credit %s with the TVDB role %s", (name, tvdbName, performer) => {
    expect(
      selectTvdbCharacter([name], [{ id: 5, name: tvdbName, performer }], undefined, {
        name: performer,
        singleRole: true,
      })?.id,
    ).toBe("5");
  });

  it("uses the performer to distinguish TVDB credits with the same character name", () => {
    const roles = [
      { id: 65120457, name: "Rick Sanchez", performer: "Justin Roiland" },
      { id: 69033084, name: "Rick Sanchez", performer: "Ian Cardoni" },
    ];
    expect(selectTvdbCharacter(["Rick Sanchez"], roles)).toBeNull();
    expect(
      selectTvdbCharacter(["Rick Sanchez"], roles, undefined, { name: "Ian Cardoni" })?.id,
    ).toBe("69033084");
  });

  it("requires a role name when either cast has several roles for the performer", () => {
    const roles = [
      { id: 1, name: "Jason Lannister", performer: "Jefferson Hall" },
      { id: 2, name: "Tyland Lannister", performer: "Jefferson Hall" },
    ];
    expect(
      selectTvdbCharacter(["Tyland Lannister"], roles, undefined, {
        name: "Jefferson Hall",
        singleRole: true,
      })?.id,
    ).toBe("2");
    expect(
      selectTvdbCharacter(["Lord Tyland Lannister"], roles, undefined, {
        name: "Jefferson Hall",
        singleRole: true,
      }),
    ).toBeNull();
    expect(
      selectTvdbCharacter(["Lord Tyland Lannister"], roles.slice(0, 1), undefined, {
        name: "Jefferson Hall",
      }),
    ).toBeNull();
  });

  it("folds accents and punctuation after exact names and explicit aliases", () => {
    expect(selectTvdbCharacter(["Rock Lee"], [{ id: 1, name: "Rock-Lee" }])?.id).toBe("1");
    expect(selectTvdbCharacter(["Assistant D.A."], [{ id: 2, name: "Assistant DA" }])?.id).toBe(
      "2",
    );
    expect(
      selectTvdbCharacter(
        ["Juanita Sánchez"],
        [
          { id: 3, name: "Juanita Sanchez" },
          { id: 4, name: "Juanita Sánchez" },
        ],
      )?.id,
    ).toBe("4");
  });

  it("rejects a punctuation-only match when the credited performers differ", () => {
    expect(
      selectTvdbCharacter(
        ["Assistant D.A."],
        [{ id: 12140226, name: "Assistant DA", performer: "Will Zahrn" }],
        undefined,
        { name: "Tim Krueger", singleRole: true },
      ),
    ).toBeNull();
  });

  it("rejects ambiguous, missing and non-http matches", () => {
    expect(selectTvdbCharacter(["Ron Weasley"], [...movie671, ...movie672])).toBeNull();
    expect(selectTvdbCharacter(["Hermione Granger"], movie671)).toBeNull();
    // Non-http images are dropped, but the role itself still identifies the character.
    expect(selectTvdbCharacter(["Ron"], [{ id: 3, name: "Ron", image: "javascript:x" }])).toEqual({
      id: "3",
      image: null,
    });
  });
});
