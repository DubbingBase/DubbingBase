import { describe, expect, it } from "vitest";
import { parseCharacterLabels, resolveCharacterName } from "@app/shared-logic";

describe("resolveCharacterName", () => {
  const homer = { name: "Homer Simpson", localized_names: { fr: "Homer", "pt-BR": "Homer (BR)" } };

  it("prefers the exact locale, then its language, then the default name", () => {
    expect(resolveCharacterName(homer, "pt-BR")).toBe("Homer (BR)");
    expect(resolveCharacterName(homer, "fr-FR")).toBe("Homer");
    expect(resolveCharacterName(homer, "es")).toBe("Homer Simpson");
    expect(resolveCharacterName(homer, undefined)).toBe("Homer Simpson");
  });

  it("ignores empty and non-text labels and tolerates a malformed value", () => {
    expect(parseCharacterLabels({ fr: " ", es: 4, ja: "ホーマー" })).toEqual({ ja: "ホーマー" });
    expect(resolveCharacterName({ name: "Homer", localized_names: null }, "fr")).toBe("Homer");
    expect(resolveCharacterName({ name: "Homer", localized_names: ["fr"] }, "fr")).toBe("Homer");
  });
});
