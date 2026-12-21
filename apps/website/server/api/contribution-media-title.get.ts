import * as v from "valibot";
import { defineUserHandler } from "../utils/auth-handlers";
import { TMDBClient } from "../utils/api/tmdb";
import { asString } from "../utils/narrow";

const querySchema = v.object({
  kind: v.picklist(["movie", "tv", "video_game", "audiobook", "toy"]),
  id: v.pipe(v.string(), v.regex(/^[1-9][0-9]{0,11}$/)),
  language: v.optional(v.pipe(v.string(), v.regex(/^[a-z]{2}(?:-[A-Za-z]{2})?$/))),
});

/** The title of a work named by a task, so a contributor can recognise it. Only TMDB works have one. */
export default defineUserHandler(async (event) => {
  const parsed = v.safeParse(querySchema, getQuery(event));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Invalid media" });
  const { kind, id, language } = parsed.output;
  if (kind !== "movie" && kind !== "tv") return { title: null };

  try {
    const media = await new TMDBClient().get(`${kind}/${id}`, undefined, language);
    return { title: asString(media[kind === "movie" ? "title" : "name"]) ?? null };
  } catch (error) {
    // A missing or unreachable title only leaves the card with its link.
    console.warn(
      "Contribution media title lookup failed:",
      error instanceof Error ? error.message : "",
    );
    return { title: null };
  }
});
