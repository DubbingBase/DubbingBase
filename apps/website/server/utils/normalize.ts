export function normalizeString(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Words the extraction sometimes writes where a source has no usable value. Compared after
// normalizeString, so punctuation and case never matter.
const NON_EXPLOITABLE_NAMES = new Set([
  "n a",
  "na",
  "unknown",
  "inconnu",
  "inconnue",
  "none",
  "aucun",
  "null",
  "undefined",
  "uncredited",
  "anonymous",
  "anonyme",
  "tba",
  "tbd",
  "unbekannt",
  "desconocido",
  "desconocida",
  "desconhecido",
  "sconosciuto",
  "onbekend",
  "nieznany",
  "неизвестно",
  "不明",
  "未知",
]);

// Placeholders for a character the source does not name. Such a credit keeps its voice actor but
// no character, because "unknown" is not a role.
const NON_EXPLOITABLE_PERFORMANCES =
  /^(?:unknown(?: character| role)?|inconnu(?:e)?|personnage inconnu|personaje desconocido|personagem desconhecido|personaggio sconosciuto|unbekannte(?:r)?(?: charakter)?|nieznana postać|non cr[ée]dit[ée]e?|not credited|uncredited|n a|na|none|aucun|null|undefined|tba|tbd|non|no|oui|yes|voix|voice|voz|stimme|不明|未知)$/u;

const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
  ["ndash", "–"],
  ["mdash", "—"],
  ["rsquo", "’"],
  ["lsquo", "‘"],
  ["szlig", "ß"],
  // Accented Latin letters: [entity base, lower case, upper case] ("eacute" é, "Eacute" É).
  ...(
    [
      ["agrave", "à", "À"],
      ["aacute", "á", "Á"],
      ["acirc", "â", "Â"],
      ["atilde", "ã", "Ã"],
      ["auml", "ä", "Ä"],
      ["aring", "å", "Å"],
      ["aelig", "æ", "Æ"],
      ["ccedil", "ç", "Ç"],
      ["egrave", "è", "È"],
      ["eacute", "é", "É"],
      ["ecirc", "ê", "Ê"],
      ["euml", "ë", "Ë"],
      ["igrave", "ì", "Ì"],
      ["iacute", "í", "Í"],
      ["icirc", "î", "Î"],
      ["iuml", "ï", "Ï"],
      ["ntilde", "ñ", "Ñ"],
      ["ograve", "ò", "Ò"],
      ["oacute", "ó", "Ó"],
      ["ocirc", "ô", "Ô"],
      ["otilde", "õ", "Õ"],
      ["ouml", "ö", "Ö"],
      ["oslash", "ø", "Ø"],
      ["ugrave", "ù", "Ù"],
      ["uacute", "ú", "Ú"],
      ["ucirc", "û", "Û"],
      ["uuml", "ü", "Ü"],
      ["yacute", "ý", "Ý"],
    ] satisfies [string, string, string][]
  ).flatMap(([name, lower, upper]) => [
    [name, lower] satisfies [string, string],
    [name.charAt(0).toUpperCase() + name.slice(1), upper] satisfies [string, string],
  ]),
]);

/** Decodes the HTML entities Wikipedia wikitext leaves in names (&eacute;, &#201;, &#xC9;). */
export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/giu, (entity, body: string) => {
    if (body.startsWith("#")) {
      const codePoint =
        body.charAt(1).toLowerCase() === "x"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      return Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : entity;
    }
    return NAMED_ENTITIES.get(body) ?? entity;
  });
}

/** True when a name is a real exploitable person name (not N/A, ?, unknown, dash-only, ...). Never modifies the input. */
export function isExploitableVoiceActorName(input: string | null | undefined): boolean {
  if (!input) return false;
  const trimmed = input.trim();
  if (!trimmed) return false;
  if (NON_EXPLOITABLE_NAMES.has(trimmed.toLowerCase())) return false;
  const norm = normalizeString(trimmed);
  if (!norm) return false;
  return !NON_EXPLOITABLE_NAMES.has(norm);
}

// Characters a person's name never contains: digits and the markup or separators that show up when
// a table cell was cut at the wrong place (a "Role / Role" cell, a "(voice)" note, a leftover entity).
const NAME_NOISE = /[\d/\\()[\]{}|<>=*_;:,@#&]|\.\.\.|…/u;
const NAME_ROLE_WORD = /(?:^|\s)(?:voix|voice|voz|stimme)(?:\s|$)/iu;
const MAX_NAME_PART_LENGTH = 40;
const MAX_NAME_PART_WORDS = 5;

function isPlausibleNamePart(part: string): boolean {
  return (
    part.length <= MAX_NAME_PART_LENGTH &&
    part.split(/\s+/u).length <= MAX_NAME_PART_WORDS &&
    !NAME_NOISE.test(part) &&
    !NAME_ROLE_WORD.test(part)
  );
}

export interface RawExtractedCredit {
  actor: string;
  voiceActorFirstname: string;
  voiceActorName: string;
  performance: string | null;
}

export interface CleanExtractedCredit {
  firstname: string;
  lastname: string;
  performance?: string;
}

/**
 * Cleans one credit the model extracted and rejects it (null) when its voice actor is not a person:
 * a placeholder, a character or role written where the name goes, or a cell cut at the wrong place.
 * A placeholder character is dropped but the credit stays.
 */
export function sanitizeExtractedCredit(entry: RawExtractedCredit): CleanExtractedCredit | null {
  const clean = (value: string) => decodeHtmlEntities(value).replace(/\s+/gu, " ").trim();
  const firstname = clean(entry.voiceActorFirstname);
  const lastname = clean(entry.voiceActorName);
  if (!isExploitableVoiceActorName(firstname) || !isExploitableVoiceActorName(lastname))
    return null;
  if (!isPlausibleNamePart(firstname) || !isPlausibleNamePart(lastname)) return null;

  const rawPerformance = entry.performance ? clean(entry.performance) : "";
  // A value made only of punctuation ("-", "?") normalizes to nothing and is a placeholder too.
  const normalizedPerformance = normalizeString(rawPerformance);
  const performance =
    normalizedPerformance && !NON_EXPLOITABLE_PERFORMANCES.test(normalizedPerformance)
      ? rawPerformance
      : undefined;

  // The same text in both name fields that also is the character (or the original actor) is the
  // character copied over, not a stage name.
  const echoed = normalizeString(firstname) === normalizeString(lastname);
  if (
    echoed &&
    [performance, clean(entry.actor)].some(
      (other) => other !== undefined && normalizeString(other) === normalizeString(firstname),
    )
  ) {
    return null;
  }

  return performance === undefined ? { firstname, lastname } : { firstname, lastname, performance };
}
