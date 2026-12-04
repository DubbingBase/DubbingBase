export const normalizeCharacterName = (name: string | null | undefined): string => {
  if (!name) return "";
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, "") // Remove text in parentheses (...)
    .replace(/["'][^"']*["']/g, "") // Remove text in quotes '...' or "..."
    .replace(/\s+/g, " ") // Normalize spaces
    .trim();
};

type NormalizedCharacterName = {
  value: string;
  words: string[];
};

function splitCharacterNames(name: string): NormalizedCharacterName[] {
  return name
    .split("/")
    .map(normalizeCharacterName)
    .filter(Boolean)
    .map((value) => ({ value, words: value.split(" ") }));
}

function characterNamesMatch(
  charNames: readonly NormalizedCharacterName[],
  roleNames: readonly NormalizedCharacterName[],
): boolean {
  for (const charName of charNames) {
    for (const roleName of roleNames) {
      // Fast exact match
      if (charName.value === roleName.value) {
        return true;
      }

      // Word-boundary partial matching (to prevent "Sam" matching "Samantha")
      // If all words in either name exist in the other, they match.
      if (
        charName.words.every((word) => roleName.words.includes(word)) ||
        roleName.words.every((word) => charName.words.includes(word))
      ) {
        return true;
      }
    }
  }

  return false;
}

export function createCharacterMatcher(roleName: string): (characterName: string) => boolean {
  const normalizedRoleNames = splitCharacterNames(roleName);
  return (characterName) =>
    characterNamesMatch(splitCharacterNames(characterName), normalizedRoleNames);
}

export const findCharacter = (
  characterName: string | null | undefined,
  roleName: string | null | undefined,
): boolean => {
  if (!characterName || !roleName) return false;
  return characterNamesMatch(splitCharacterNames(characterName), splitCharacterNames(roleName));
};

function roleNameVariants(name: string): { primary: string; aliases: string[] } {
  const normalize = (value: string): string =>
    value
      .normalize("NFC")
      .toLowerCase()
      .replace(/[’‘ʼ]/g, "'")
      .replace(/[‐‑‒–—−]/g, "-")
      .replace(/\s+/g, " ")
      .trim();

  const parts = name
    .replace(/[“”]/g, '"')
    .split("/")
    .map((value) =>
      value.replace(/(?:\s*\((?:voice|uncredited|voice only|archive footage)\))+\s*$/i, "").trim(),
    )
    .filter(Boolean);
  const normalized = parts.map(normalize);
  const aliases = parts.length > 1 ? [...normalized] : [];
  for (const part of parts) {
    const nickname = /^(\S+)\s+(?:"([^"]+)"|'(.+?)'|‘(.+?)’)\s+(.+)$/.exec(part);
    if (nickname) {
      const [, givenName, doubleQuoted, singleQuoted, curlyQuoted, surname] = nickname;
      aliases.push(
        normalize(`${givenName} ${surname}`),
        normalize(`${doubleQuoted ?? singleQuoted ?? curlyQuoted} ${surname}`),
      );
    }
  }
  return { primary: normalized.join(" / "), aliases };
}

/**
 * Select the strongest unique role within this production. A primary name match
 * outranks an alias match. Distinct TVDB IDs at the strongest rank are ambiguous.
 * The role ID is usable even without a portrait.
 */
export function selectTvdbCharacter(
  names: readonly string[],
  characters: ReadonlyArray<{ id: number | string; name?: string | null; image?: string | null }>,
  tvdbCharacterId?: number,
): { id: string; image: string | null } | null {
  if (tvdbCharacterId !== undefined) {
    const id = String(tvdbCharacterId);
    const image = characters.find(
      (character) => String(character.id) === id && /^https?:\/\//.test(character.image ?? ""),
    )?.image;
    return { id, image: image ?? null };
  }

  const requested = names.map(roleNameVariants).filter(({ primary }) => Boolean(primary));
  if (!requested.length) return null;
  const primaryNames = new Set(requested.map(({ primary }) => primary));
  const aliases = new Set(requested.flatMap((name) => [name.primary, ...name.aliases]));
  const candidates = new Map<string, string | null>();
  let bestRank = 0;
  for (const { id, name, image } of characters) {
    if (!name) continue;
    const { primary, aliases: roleAliases } = roleNameVariants(name);
    const rank = primaryNames.has(primary)
      ? 2
      : aliases.has(primary) || roleAliases.some((alias) => aliases.has(alias))
        ? 1
        : 0;
    if (!rank || rank < bestRank) continue;
    if (rank > bestRank) candidates.clear();
    bestRank = rank;
    const key = String(id);
    if (!candidates.get(key)) {
      candidates.set(key, image && /^https?:\/\//.test(image) ? image : null);
    }
  }
  if (candidates.size !== 1) return null;
  for (const [id, image] of candidates) return { id, image };
  return null;
}
