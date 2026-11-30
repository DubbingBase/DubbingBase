import { isUuid } from "../../utils/game-character-validation";
import { loadCharacterPage, parseLocaleQuery } from "../../utils/character-identity";

// Mixes editable DubbingBase rows with provider data, so it keeps the default `no-store` policy.
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!isUuid(id)) {
    throw createError({ statusCode: 404, statusMessage: "Character not found" });
  }
  const page = await loadCharacterPage(event, id, parseLocaleQuery(getQuery(event).locale));
  if (!page) throw createError({ statusCode: 404, statusMessage: "Character not found" });
  return page;
});
