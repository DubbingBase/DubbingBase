import { eqMediaRef, MEDIA_FILTER_EMBED } from "@app/shared-logic";
import * as v from "valibot";
import { defineApiRoute } from "../../../../utils/api-v1/define";
import { MEDIA_NOT_FOUND_DESCRIPTION, requireMedia } from "../../../../utils/api-v1/credits";
import { mediaKey, mediaParams, apiMediaPath } from "../../../../utils/api-v1/media";
import { useSupabaseAdmin } from "../../../../utils/db/client";

const PAGE = 1000;

export const route = defineApiRoute({
  summary: "List the characters credited on a media entry",
  description:
    "Lists locally registered roles and character names from dubbing credits. An imported movie or show can return an empty data array even when TMDB lists a cast. Register a TMDB role with PUT /{type}/{id}/cast/{castId}/character.",
  tags: ["Credits"],
  scope: "characters:read",
  notFound: MEDIA_NOT_FOUND_DESCRIPTION,
  params: mediaParams,
  query: v.object({}),
  response: v.object({
    path: v.string(),
    /** Character names as written on credits; the same name in several languages is one entry. */
    data: v.array(
      v.object({
        name: v.string(),
        game_character_id: v.nullable(v.string()),
        /** The IGDB character this game character is linked to, if any (games only). */
        igdb_character_id: v.nullable(v.number()),
        wikidata_qid: v.nullable(v.string()),
        /** The TVDB character this role is linked to, if any (movies and shows). */
        tvdb_character_id: v.nullable(v.number()),
        /**
         * The DubbingBase character this role belongs to across titles, if any (games, movies and shows). Its page is
         * `/characters/{id}` on the website.
         */
        character_id: v.nullable(v.string()),
        /** The movie character of this role and the TMDB cast entry it stands for (movies only). */
        movie_character_id: v.nullable(v.string()),
        tmdb_cast_id: v.nullable(v.number()),
        /** The show character of this role and the TMDB credit it stands for (shows only). */
        show_character_id: v.nullable(v.string()),
        tmdb_credit_id: v.nullable(v.string()),
        languages: v.array(v.string()),
        credits: v.number(),
      }),
    ),
  }),
  handler: async ({ event, params }) => {
    const key = mediaKey(params.type, params.id);
    await requireMedia(event, key);
    const supabase = useSupabaseAdmin(event);
    const { data: projects, error: projectError } = await eqMediaRef(
      supabase.from("dubbing_projects").select(`id, language, ${MEDIA_FILTER_EMBED}`),
      key.contentType,
      key.contentId,
    );
    if (projectError) throw projectError;
    const languageOf = new Map((projects ?? []).map((project) => [project.id, project.language]));

    const groups = new Map<
      string,
      {
        name: string;
        game_character_id: string | null;
        igdb_character_id: number | null;
        wikidata_qid: string | null;
        tvdb_character_id: number | null;
        character_id: string | null;
        movie_character_id: string | null;
        tmdb_cast_id: number | null;
        show_character_id: string | null;
        tmdb_credit_id: string | null;
        languages: Set<string>;
        credits: number;
      }
    >();
    if (languageOf.size > 0) {
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from("work")
          .select(
            "dubbing_project_id, character_name, game_character_id, movie_character_id, show_character_id",
          )
          .in("dubbing_project_id", [...languageOf.keys()])
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        for (const row of data ?? []) {
          const name = row.character_name?.trim() ?? "";
          // A game, film or show credit is identified by its registered character even when it has no name.
          const roleId = row.game_character_id ?? row.movie_character_id ?? row.show_character_id;
          if (!name && !roleId) continue;
          const id = roleId ?? `|${name.toLowerCase()}`;
          const group = groups.get(id) ?? {
            name,
            game_character_id: row.game_character_id,
            igdb_character_id: null,
            wikidata_qid: null,
            tvdb_character_id: null,
            character_id: null,
            movie_character_id: row.movie_character_id,
            tmdb_cast_id: null,
            show_character_id: row.show_character_id,
            tmdb_credit_id: null,
            languages: new Set<string>(),
            credits: 0,
          };
          const language = languageOf.get(row.dubbing_project_id);
          if (language) group.languages.add(language);
          group.credits += 1;
          groups.set(id, group);
        }
        if (!data || data.length < PAGE) break;
      }
    }
    if (key.contentType === "video_game") {
      // Characters registered for the game appear even before they have a credit.
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await eqMediaRef(
          supabase
            .from("game_characters")
            .select(
              `id, name, igdb_character_id, wikidata_qid, character_id, ${MEDIA_FILTER_EMBED}`,
            ),
          key.contentType,
          key.contentId,
        )
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        for (const character of data ?? []) {
          const group = groups.get(character.id);
          if (group) {
            if (!group.name) group.name = character.name.trim();
            group.igdb_character_id = character.igdb_character_id;
            group.wikidata_qid = character.wikidata_qid;
            group.character_id = character.character_id;
            continue;
          }
          groups.set(character.id, {
            name: character.name.trim(),
            game_character_id: character.id,
            igdb_character_id: character.igdb_character_id,
            wikidata_qid: character.wikidata_qid,
            tvdb_character_id: null,
            character_id: character.character_id,
            movie_character_id: null,
            tmdb_cast_id: null,
            show_character_id: null,
            tmdb_credit_id: null,
            languages: new Set<string>(),
            credits: 0,
          });
        }
        if (!data || data.length < PAGE) break;
      }
    }
    if (key.contentType === "movie") {
      // A movie's characters appear with their link, on the entry of their credits (credits are
      // identified by their role); a role without credits stands alone.
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await eqMediaRef(
          supabase
            .from("movie_characters")
            .select(
              `id, name, tmdb_cast_id, tvdb_character_id, wikidata_qid, character_id, ${MEDIA_FILTER_EMBED}`,
            ),
          key.contentType,
          key.contentId,
        )
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        for (const role of data ?? []) {
          const name = role.name.trim();
          const group = groups.get(role.id);
          if (group) {
            if (!group.name) group.name = name;
            group.tmdb_cast_id = role.tmdb_cast_id;
            group.tvdb_character_id = role.tvdb_character_id;
            group.wikidata_qid = role.wikidata_qid;
            group.character_id = role.character_id;
            continue;
          }
          groups.set(role.id, {
            name,
            game_character_id: null,
            igdb_character_id: null,
            wikidata_qid: role.wikidata_qid,
            tvdb_character_id: role.tvdb_character_id,
            character_id: role.character_id,
            movie_character_id: role.id,
            tmdb_cast_id: role.tmdb_cast_id,
            show_character_id: null,
            tmdb_credit_id: null,
            languages: new Set<string>(),
            credits: 0,
          });
        }
        if (!data || data.length < PAGE) break;
      }
    }
    if (key.contentType === "tv") {
      // A show's characters appear with their link, on the entry of their credits; a role without
      // credits stands alone.
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await eqMediaRef(
          supabase
            .from("show_characters")
            .select(
              `id, name, tmdb_credit_id, tvdb_character_id, wikidata_qid, character_id, ${MEDIA_FILTER_EMBED}`,
            ),
          key.contentType,
          key.contentId,
        )
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        for (const role of data ?? []) {
          const name = role.name.trim();
          const group = groups.get(role.id);
          if (group) {
            if (!group.name) group.name = name;
            group.tmdb_credit_id = role.tmdb_credit_id;
            group.tvdb_character_id = role.tvdb_character_id;
            group.wikidata_qid = role.wikidata_qid;
            group.character_id = role.character_id;
            continue;
          }
          groups.set(role.id, {
            name,
            game_character_id: null,
            igdb_character_id: null,
            wikidata_qid: role.wikidata_qid,
            tvdb_character_id: role.tvdb_character_id,
            character_id: role.character_id,
            movie_character_id: null,
            tmdb_cast_id: null,
            show_character_id: role.id,
            tmdb_credit_id: role.tmdb_credit_id,
            languages: new Set<string>(),
            credits: 0,
          });
        }
        if (!data || data.length < PAGE) break;
      }
    }
    return {
      path: `${apiMediaPath(key.segment, key.contentId)}/characters`,
      data: [...groups.values()]
        .map((group) => ({ ...group, languages: [...group.languages].sort() }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  },
});

export default route.handler;
