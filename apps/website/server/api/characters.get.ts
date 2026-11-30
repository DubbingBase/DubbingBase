import { resolveCharacterName } from "@app/shared-logic";
import { useSupabaseAdmin } from "../utils/db/client";
import { parseLocaleQuery } from "../utils/character-identity";
import { gameCharacterError } from "../utils/game-character-validation";

/** Characters whose default name or label in the visitor's locale contains the query. */
export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const text = typeof query.q === "string" ? query.q.trim() : "";
  if (text.length < 2 || text.length > 100) {
    throw gameCharacterError(400, "Search text must be 2 to 100 characters");
  }
  const locale = parseLocaleQuery(query.locale);
  // Match the text literally: escape the LIKE wildcards (`\`, `%`, `_`), then quote the value for PostgREST,
  // where a double-quoted value may contain `,` `(` `)` `:` and only `\` and `"` need another backslash.
  const likeLiteral = text.replace(/[\\%_]/g, "\\$&");
  const pattern = `"*${likeLiteral.replace(/[\\"]/g, "\\$&")}*"`;

  const filters = [`name.ilike.${pattern}`];
  if (locale) {
    filters.push(`localized_names->>${locale}.ilike.${pattern}`);
    const language = locale.split("-")[0];
    if (language && language !== locale) {
      filters.push(`localized_names->>${language}.ilike.${pattern}`);
    }
  }
  const { data, error } = await useSupabaseAdmin(event)
    .from("characters")
    .select("id, name, localized_names, roles:game_characters(count)")
    .or(filters.join(","))
    .order("name")
    .limit(20);
  if (error) throw gameCharacterError(500, "Characters could not be searched");

  return {
    characters: data.map((character) => ({
      id: character.id,
      name: resolveCharacterName(character, locale),
      defaultName: character.name,
      roleCount: character.roles[0]?.count ?? 0,
    })),
  };
});
