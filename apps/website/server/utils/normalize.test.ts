import { describe, it, expect } from "vitest";
import {
  decodeHtmlEntities,
  isExploitableVoiceActorName,
  sanitizeExtractedCredit,
} from "./normalize";

describe("isExploitableVoiceActorName", () => {
  it.each([
    "N/A",
    "n/a",
    "N A",
    "?",
    "unknown",
    "Unknown",
    "inconnu",
    "Inconnue",
    "none",
    "aucun",
    "null",
    "NULL",
    "不明",
    "未知",
    "Unbekannt",
    "Desconocido",
    "uncredited",
  ])("rejects placeholder %s", (name) => {
    expect(isExploitableVoiceActorName(name)).toBe(false);
  });

  it.each(["-", "—", "–", "--", "...", "???"])("rejects dash/punctuation-only %s", (name) => {
    expect(isExploitableVoiceActorName(name)).toBe(false);
  });

  it.each(["", "   ", null, undefined])("rejects empty %s", (name) => {
    expect(isExploitableVoiceActorName(name)).toBe(false);
  });

  it.each(["Jean-Pierre", "Hélène", "François Dupont", "Marie-Josée", "唐沢", "Doe"])(
    "accepts real name %s",
    (name) => {
      expect(isExploitableVoiceActorName(name)).toBe(true);
    },
  );
});

describe("decodeHtmlEntities", () => {
  it.each([
    ["Aur&eacute;lia", "Aurélia"],
    ["&#201;lisabeth", "Élisabeth"],
    ["&#xC9;lisabeth", "Élisabeth"],
    ["Jo&euml;lle", "Joëlle"],
    ["Rafa&egrave;le", "Rafaèle"],
    ["Plain Name", "Plain Name"],
    ["Unknown &madeup; entity", "Unknown &madeup; entity"],
  ])("decodes %s", (input, expected) => {
    expect(decodeHtmlEntities(input)).toBe(expected);
  });
});

describe("sanitizeExtractedCredit", () => {
  const credit = (
    voiceActorFirstname: string,
    voiceActorName: string,
    performance: string | null = "Le Roi",
    actor = "Original Actor",
  ) => ({ actor, voiceActorFirstname, voiceActorName, performance });

  it("keeps a real credit and trims it", () => {
    expect(sanitizeExtractedCredit(credit(" Jean-Pierre ", "Dupont", " Le Roi "))).toEqual({
      firstname: "Jean-Pierre",
      lastname: "Dupont",
      performance: "Le Roi",
    });
  });

  it("decodes entities left in a name", () => {
    expect(sanitizeExtractedCredit(credit("Aur&eacute;lia", "Bruno"))).toEqual({
      firstname: "Aurélia",
      lastname: "Bruno",
      performance: "Le Roi",
    });
  });

  it.each([
    ["null", "null"],
    ["Inconnu", "Inconnu"],
    ["不明", "不明"],
    ["?", "?"],
    ["Unknown", "Unknown"],
  ])("rejects the placeholder voice actor %s", (firstname, lastname) => {
    expect(sanitizeExtractedCredit(credit(firstname, lastname))).toBeNull();
  });

  it.each([
    ["5", "Brainiac"],
    ["MAG", "40"],
    ["Pin / Ares", "Justin"],
    ["Alejandro (Peyo)", "García"],
    ["/ Minus", "Linus"],
    ["de marabouts", "voix"],
    ["le Bonhomme en Pain d’Épice (voix)", "Dan"],
    ["Pescara, la fille", "Muriel"],
    ["Sylvain", "H&#999999999;"],
    ["Un deux trois quatre cinq six", "Nom"],
  ])("rejects the misplaced cell %s %s", (firstname, lastname) => {
    expect(sanitizeExtractedCredit(credit(firstname, lastname))).toBeNull();
  });

  it("rejects a character copied into both name fields", () => {
    expect(sanitizeExtractedCredit(credit("Batman", "Batman", "Batman"))).toBeNull();
    expect(sanitizeExtractedCredit(credit("generał", "Generał", "generał"))).toBeNull();
    expect(sanitizeExtractedCredit(credit("Rhee", "Rhee", "Dr. X", "Rhee"))).toBeNull();
  });

  it("keeps a single-word stage name that is not the character", () => {
    expect(sanitizeExtractedCredit(credit("Louane", "Louane", "Elsa"))).toEqual({
      firstname: "Louane",
      lastname: "Louane",
      performance: "Elsa",
    });
  });

  it.each([
    "Unknown",
    "unknown character",
    "Inconnu",
    "Personnage inconnu",
    "non créditée",
    "Uncredited",
    "N/A",
    "?",
    "-",
    "Non",
    "voix",
    "",
    null,
  ])("drops the placeholder character %s but keeps the credit", (performance) => {
    expect(sanitizeExtractedCredit(credit("Jean", "Dupont", performance))).toEqual({
      firstname: "Jean",
      lastname: "Dupont",
    });
  });

  it("keeps a real role such as additional voices", () => {
    expect(sanitizeExtractedCredit(credit("Jean", "Dupont", "voix additionnelles"))).toEqual({
      firstname: "Jean",
      lastname: "Dupont",
      performance: "voix additionnelles",
    });
  });
});
