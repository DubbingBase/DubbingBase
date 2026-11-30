import { findCharacters, parseLocaleQuery } from "../utils/character-identity";
import { useSupabaseAdmin } from "../utils/db/client";
import { gameCharacterError } from "../utils/game-character-validation";

/** Characters whose default name or label in the visitor's locale contains the query. */
export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const text = typeof query.q === "string" ? query.q.trim() : "";
  if (text.length < 2 || text.length > 100) {
    throw gameCharacterError(400, "Search text must be 2 to 100 characters");
  }
  try {
    return {
      characters: await findCharacters(
        useSupabaseAdmin(event),
        text,
        parseLocaleQuery(query.locale),
        20,
      ),
    };
  } catch {
    throw gameCharacterError(500, "Characters could not be searched");
  }
});
