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

type TvdbRole = {
  id: number | string;
  name?: string | null;
  image?: string | null;
  performer?: string | null;
};

function foldedName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .replace(/[’‘ʼ]/g, "'")
    .replace(/['.]/g, "")
    .replace(/[‐‑‒–—−-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function bestNamedRole(
  names: readonly string[],
  characters: readonly TvdbRole[],
  performerName: string,
): TvdbRole | null {
  const requested = names.map(roleNameVariants).filter(({ primary }) => Boolean(primary));
  if (!requested.length) return null;
  const primaryNames = new Set(requested.map(({ primary }) => primary));
  const aliases = new Set(requested.flatMap(({ primary, aliases }) => [primary, ...aliases]));
  const foldedAliases = new Set([...aliases].map(foldedName).filter(Boolean));
  const candidates = new Map<string, TvdbRole>();
  let bestRank = 0;
  for (const role of characters) {
    if (!role.name) continue;
    const { primary, aliases: roleAliases } = roleNameVariants(role.name);
    const rank = primaryNames.has(primary)
      ? 3
      : aliases.has(primary) || roleAliases.some((alias) => aliases.has(alias))
        ? 2
        : (!performerName || !role.performer || foldedName(role.performer) === performerName) &&
            [primary, ...roleAliases].some((alias) => foldedAliases.has(foldedName(alias)))
          ? 1
          : 0;
    if (!rank || rank < bestRank) continue;
    if (rank > bestRank) candidates.clear();
    bestRank = rank;
    const key = String(role.id);
    if (!candidates.has(key) || /^https?:\/\//.test(role.image ?? "")) candidates.set(key, role);
  }
  if (candidates.size !== 1) return null;
  return candidates.values().next().value ?? null;
}

/**
 * Use a saved ID or compare the original performer across casts. A performer with
 * multiple roles needs a unique name match within their own roles.
 */
export function selectTvdbCharacter(
  names: readonly string[],
  characters: readonly TvdbRole[],
  tvdbCharacterId?: number,
  performer?: { name: string | null | undefined; singleRole?: boolean },
): { id: string; image: string | null } | null {
  let id = tvdbCharacterId === undefined ? undefined : String(tvdbCharacterId);
  if (id === undefined) {
    const performerName = foldedName(performer?.name ?? "");
    const performerRoles = performerName
      ? characters.filter((role) => foldedName(role.performer ?? "") === performerName)
      : [];
    const [firstRole] = performerRoles;
    if (
      firstRole &&
      performer?.singleRole &&
      names.some((name) => name.trim()) &&
      names.every((name) => !name.includes("/")) &&
      firstRole.name &&
      !firstRole.name.includes("/") &&
      performerRoles.every((role) => String(role.id) === String(firstRole.id))
    ) {
      id = String(firstRole.id);
    } else {
      const match = bestNamedRole(names, firstRole ? performerRoles : characters, performerName);
      if (!match) return null;
      id = String(match.id);
    }
  }
  const image = characters.find(
    (role) => String(role.id) === id && /^https?:\/\//.test(role.image ?? ""),
  )?.image;
  return { id, image: image ?? null };
}
