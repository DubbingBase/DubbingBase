import { eqMediaRef, MEDIA_FILTER_EMBED } from "@app/shared-logic";
import type { Json } from "@app/supabase/types";
import * as v from "valibot";
import { defineApiRoute } from "../../../../../utils/api-v1/define";
import { ApiError } from "../../../../../utils/api-v1/errors";
import {
  creditCharacterName,
  mutateCredits,
  notifyCreditChange,
  requireMedia,
} from "../../../../../utils/api-v1/credits";
import {
  dubbingLanguage,
  mediaKey,
  mediaLabel,
  mediaParams,
  apiMediaPath,
  sitePath,
  performanceSchema,
  castRankSchema,
} from "../../../../../utils/api-v1/media";
import {
  applyCastPlacements,
  castPlacementMessage,
  loadGameCastOrder,
  type CastPlacement,
} from "../../../../../utils/cast-order";
import { useSupabaseAdmin } from "../../../../../utils/db/client";
import { escapeDiscordMarkdown, shortText } from "../../../../../utils/notifications/discord";

const MAX_ITEMS = 50;

type Performance = v.InferOutput<typeof performanceSchema>;

/** The column that links a credit of a film or a show to its TMDB-based character; null for other media. */
type TmdbRoleColumn = "movie_character_id" | "show_character_id";

function tmdbRoleColumn(contentType: string): TmdbRoleColumn | null {
  return contentType === "movie"
    ? "movie_character_id"
    : contentType === "tv"
      ? "show_character_id"
      : null;
}

/** Cast order positions of a credit's game character before and after the request. */
type RankChange = { from: number | null; to: number | null };

/** What differs between a credit that exists and the item that describes it; null when nothing. */
function diffCredit(
  item: {
    performance?: Performance;
    movie_character_id?: string | null;
    show_character_id?: string | null;
  },
  current: {
    performance: string | null;
    roleId: string | null;
  },
  roleColumn: TmdbRoleColumn | null,
  rank: RankChange | null,
) {
  const changes: {
    performance?: { from: string | null; to: Performance };
    movie_character_id?: { from: string | null; to: string };
    show_character_id?: { from: string | null; to: string };
    cast_rank?: RankChange;
  } = {};
  if (rank !== null && rank.from !== rank.to) changes.cast_rank = rank;
  // An omitted film or show character leaves the credit's link alone.
  const itemRole = roleColumn === null ? null : item[roleColumn];
  if (roleColumn !== null && itemRole && itemRole !== current.roleId) {
    changes[roleColumn] = { from: current.roleId, to: itemRole };
  }
  if (item.performance !== undefined && item.performance !== current.performance) {
    changes.performance = { from: current.performance, to: item.performance };
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

const SyncItem = v.strictObject({
  voice_actor_id: v.pipe(v.number(), v.integer(), v.minValue(1)),
  character_name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  language: dubbingLanguage,
  /** Defaults to `dialogues` on a new credit; omit it to leave an existing credit's alone. */
  performance: v.optional(performanceSchema),
  /** TMDB person id (movies, shows) or IGDB character id (games) of the on-screen cast member. */
  actor_id: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))), null),
  /** A character registered for this game (see the characters endpoint). Games only. */
  game_character_id: v.optional(v.nullable(v.pipe(v.string(), v.uuid(), v.toLowerCase())), null),
  /**
   * A movie character registered for this movie (see the characters endpoint). Movies only. On a credit
   * that already exists, a different or missing link is updated; omit it to leave the link alone.
   */
  movie_character_id: v.optional(v.nullable(v.pipe(v.string(), v.uuid(), v.toLowerCase())), null),
  /**
   * A show character registered for this show (see the characters endpoint). Shows only. On a credit
   * that already exists, a different or missing link is updated; omit it to leave the link alone.
   */
  show_character_id: v.optional(v.nullable(v.pipe(v.string(), v.uuid(), v.toLowerCase())), null),
  /**
   * Games only: puts the credit's game character at this position of the game's cast order
   * (1 = first, shared by every language); the others shift. Null takes it out of the order; omit
   * it to leave the order alone. The credit must be linked to a game character (send
   * `game_character_id`, or match a linked credit). Ranks of one request are applied together:
   * each ranked character ends exactly at its rank, and two characters cannot share a rank.
   */
  cast_rank: v.optional(v.nullable(castRankSchema)),
});

export const route = defineApiRoute({
  rateLimited: "The request would exceed this token’s hourly credit write limit.",
  summary: "Sync credits",
  tags: ["Credits"],
  // Creates what is missing and updates what differs, so both scopes are needed.
  scope: ["credits:create", "credits:update"],
  notFound: "The media or a referenced voice actor has no local DubbingBase record.",
  params: mediaParams,
  query: v.object({
    /** `true` validates everything and reports what would happen without writing. */
    dry_run: v.optional(v.picklist(["true", "false"]), "false"),
  }),
  body: v.strictObject({
    credits: v.pipe(v.array(SyncItem), v.minLength(1), v.maxLength(MAX_ITEMS)),
    /**
     * The `cast_order.version` a dry run (or `GET /games/{id}/cast-order`) returned. When given,
     * a request with ranks is refused with 412 if the order changed since, so it applies exactly
     * what was previewed.
     */
    cast_order_version: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  }),
  response: v.object({
    dry_run: v.boolean(),
    data: v.array(
      v.object({
        /**
         * `create` adds a credit; `update` changes `performance` or `cast_rank` of the credit that
         * already holds that role; `unchanged` means it already matches. Credits not listed in the
         * request are never touched or deleted.
         */
        action: v.picklist(["create", "update", "unchanged"]),
        credit: v.nullable(v.string()),
        /**
         * Set when `game_character_id` was omitted and the credit that matched by name is linked to
         * a game character: that character's id. Null otherwise.
         */
        linked_game_character_id: v.nullable(v.string()),
        /** What an `update` item changes (previewed on a dry run, applied otherwise); null otherwise. */
        changes: v.nullable(
          v.object({
            performance: v.optional(
              v.object({ from: v.nullable(v.string()), to: performanceSchema }),
            ),
            movie_character_id: v.optional(
              v.object({ from: v.nullable(v.string()), to: v.string() }),
            ),
            show_character_id: v.optional(
              v.object({ from: v.nullable(v.string()), to: v.string() }),
            ),
            /** The character's position in the cast order before and after; null = unranked. */
            cast_rank: v.optional(
              v.object({ from: v.nullable(v.number()), to: v.nullable(v.number()) }),
            ),
          }),
        ),
        /** Dry run only: the credit a `create` item would add; null otherwise. */
        would_create: v.nullable(
          v.object({
            character_name: v.string(),
            voice_actor: v.object({ id: v.number(), firstname: v.string(), lastname: v.string() }),
            language: v.string(),
            performance: performanceSchema,
            actor_id: v.nullable(v.number()),
            game_character_id: v.nullable(v.string()),
            movie_character_id: v.nullable(v.string()),
            show_character_id: v.nullable(v.string()),
            cast_rank: v.nullable(v.number()),
          }),
        ),
      }),
    ),
    /**
     * Set when the request ranks characters: the game's whole cast order before and after (game
     * character ids, first = position 1), including characters that shifted. On a dry run `version`
     * is the order's current version, to send back as `cast_order_version`; otherwise the new one.
     */
    cast_order: v.nullable(
      v.object({ version: v.number(), from: v.array(v.string()), to: v.array(v.string()) }),
    ),
  }),
  handler: async ({ event, auth, params, query, body }) => {
    const key = mediaKey(params.type, params.id);
    await requireMedia(event, key);
    const supabase = useSupabaseAdmin(event);

    // Everything is checked before the first write, so a bad item rejects the whole request.
    type Match = {
      id: number;
      gameCharacterId: string | null;
      linked: string | null;
      performance: string | null;
      roleId: string | null;
      updatedAt: string;
    };
    const roleColumn = tmdbRoleColumn(key.contentType);
    const existing: (Match | null)[] = [];
    const actors: { id: number; firstname: string; lastname: string }[] = [];
    for (const [index, item] of body.credits.entries()) {
      if (item.cast_rank !== undefined && key.contentType !== "video_game") {
        throw new ApiError(
          400,
          "invalid_request",
          `credits.${index}: only game credits can be ranked.`,
        );
      }
      if (item.game_character_id !== null && key.contentType !== "video_game") {
        throw new ApiError(400, "invalid_request", `credits.${index}: only games have characters.`);
      }
      if (
        item.actor_id !== null &&
        key.contentType !== "movie" &&
        key.contentType !== "tv" &&
        key.contentType !== "video_game"
      ) {
        throw new ApiError(400, "invalid_request", `credits.${index}: this media has no cast ids.`);
      }
      for (const [column, label, kind, table] of [
        ["movie_character_id", "movie", "movie", "movie_characters"],
        ["show_character_id", "show", "tv", "show_characters"],
      ] as const) {
        const roleId = item[column];
        if (roleId === null) continue;
        if (key.contentType !== kind) {
          throw new ApiError(
            400,
            "invalid_request",
            `credits.${index}: only ${label}s have ${label} characters.`,
          );
        }
        // Same rule as the write: the character must be registered for this ${label}.
        const { data: character, error: characterError } = await eqMediaRef(
          supabase.from(table).select(`id, ${MEDIA_FILTER_EMBED}`),
          key.contentType,
          key.contentId,
        )
          .eq("id", roleId)
          .maybeSingle();
        if (characterError) throw characterError;
        if (!character) {
          throw new ApiError(
            422,
            "invalid_reference",
            `credits.${index}: ${label} character not found for this ${label}.`,
          );
        }
      }
      if (item.movie_character_id !== null && item.show_character_id !== null) {
        throw new ApiError(
          400,
          "invalid_request",
          `credits.${index}: use either movie_character_id or show_character_id.`,
        );
      }
      if (item.game_character_id !== null && item.actor_id !== null) {
        throw new ApiError(
          400,
          "invalid_request",
          `credits.${index}: use either actor_id or game_character_id.`,
        );
      }
      if (item.game_character_id !== null) {
        // Same rule as the write: the character must be registered for this game.
        const { data: character, error: characterError } = await eqMediaRef(
          supabase.from("game_characters").select(`id, ${MEDIA_FILTER_EMBED}`),
          key.contentType,
          key.contentId,
        )
          .eq("id", item.game_character_id)
          .maybeSingle();
        if (characterError) throw characterError;
        if (!character) {
          throw new ApiError(
            422,
            "invalid_reference",
            `credits.${index}: game character not found for this game.`,
          );
        }
      }
      const { data: actor, error: actorError } = await supabase
        .from("voice_actors")
        .select("id, firstname, lastname")
        .eq("id", item.voice_actor_id)
        .maybeSingle();
      if (actorError) throw actorError;
      if (!actor) {
        throw new ApiError(404, "not_found", `credits.${index}: voice actor not found.`);
      }
      actors.push({ id: actor.id, firstname: actor.firstname, lastname: actor.lastname });
      // The same role is one credit: same project, voice actor, cast id and character name.
      const { data: project, error: projectError } = await eqMediaRef(
        supabase.from("dubbing_projects").select(`id, ${MEDIA_FILTER_EMBED}`),
        key.contentType,
        key.contentId,
      )
        .eq("language", item.language)
        .maybeSingle();
      if (projectError) throw projectError;
      let match: Match | null = null;
      if (project) {
        const { data: works, error: worksError } = await supabase
          .from("work")
          .select(
            "id, character_name:saved_credit_character_name, actor_id, game_character_id, movie_character_id, show_character_id, performance, updated_at, game_character:game_characters(name), movie_character:movie_characters(name), show_character:show_characters(name)",
          )
          .eq("dubbing_project_id", project.id)
          .eq("voice_actor_id", item.voice_actor_id);
        if (worksError) throw worksError;
        const wanted = item.character_name.toLowerCase();
        const sameRole = (works ?? []).filter(
          (work) =>
            work.actor_id === item.actor_id &&
            creditCharacterName(work)?.trim().toLowerCase() === wanted,
        );
        // A film or show credit is identified by its character when it has one, like a game credit by its
        // game character: the same character is the same credit whatever it is called, and another
        // character with the same name is another credit.
        const itemRole = roleColumn === null ? null : item[roleColumn];
        const roleCredit =
          roleColumn === null
            ? undefined
            : itemRole !== null
              ? ((works ?? []).find((work) => work[roleColumn] === itemRole) ??
                sameRole.find((work) => work[roleColumn] === null))
              : sameRole.find((work) => work[roleColumn] === null);
        const exact =
          roleColumn !== null
            ? roleCredit
            : sameRole.find((work) => work.game_character_id === item.game_character_id);
        if (exact) {
          match = {
            id: exact.id,
            gameCharacterId: exact.game_character_id,
            linked: null,
            performance: exact.performance,
            roleId: roleColumn === null ? null : exact[roleColumn],
            updatedAt: exact.updated_at,
          };
        } else if (roleColumn !== null && itemRole !== null) {
          // Every credit of this name belongs to another character: this one is a new credit.
        } else if (item.game_character_id === null && sameRole.length > 0) {
          // The credit exists but is linked to a character this item left out: a retry that
          // drops the id must not add a second credit for the same role.
          if (sameRole.length > 1) {
            throw new ApiError(
              409,
              "ambiguous_credit",
              roleColumn !== null
                ? `credits.${index}: several credits with this name are linked to different ${roleColumn === "movie_character_id" ? "movie" : "show"} characters; send ${roleColumn}.`
                : `credits.${index}: several credits with this name are linked to different game characters; send game_character_id.`,
            );
          }
          const [only] = sameRole;
          if (only) {
            match = {
              id: only.id,
              gameCharacterId: only.game_character_id,
              linked: only.game_character_id,
              performance: only.performance,
              roleId: roleColumn === null ? null : only[roleColumn],
              updatedAt: only.updated_at,
            };
          }
        }
        if (match === null && item.game_character_id !== null) {
          // A credit with this role name and voice actor that is not linked to a character is the same
          // role. Adding a linked credit next to it would duplicate it, so name it: link it in place
          // with PATCH, which keeps its id, history and review state.
          const unlinked = (works ?? []).filter(
            (work) =>
              work.game_character_id === null &&
              creditCharacterName(work)?.trim().toLowerCase() === wanted,
          );
          if (unlinked.length > 0) {
            throw new ApiError(
              409,
              "unlinked_credit_exists",
              `credits.${index}: this voice actor already has a credit for this role that is not linked to a game character (${unlinked.map((work) => `${apiMediaPath(key.segment, key.contentId)}/credits/${work.id}`).join(", ")}); link it with PATCH and game_character_id (and actor_id: null if it has a cast id) instead of adding a new credit.`,
            );
          }
        }
        if (match === null) {
          // A credit without a character name cannot match by name, so it would end up next to
          // the new one. Complete it in place with PATCH instead of adding a second credit.
          const nameless = (works ?? []).filter(
            (work) =>
              (creditCharacterName(work)?.trim() ?? "") === "" &&
              work.actor_id === item.actor_id &&
              // Like the named-role match: an omitted link is compatible with a linked credit.
              (item.game_character_id === null ||
                work.game_character_id === null ||
                work.game_character_id === item.game_character_id),
          );
          if (nameless.length > 0) {
            throw new ApiError(
              409,
              "nameless_credit_exists",
              `credits.${index}: this voice actor already has a credit without a character name (${nameless.map((work) => `${apiMediaPath(key.segment, key.contentId)}/credits/${work.id}`).join(", ")}); complete it with PATCH instead of adding a new credit.`,
            );
          }
        }
      }
      existing.push(match);
    }

    // Ranks: placed together on the game's cast order, the way the database will place them.
    const placements: (CastPlacement | null)[] = body.credits.map((item, index) => {
      if (item.cast_rank === undefined) return null;
      const gameCharacterId = item.game_character_id ?? existing[index]?.gameCharacterId ?? null;
      if (gameCharacterId === null) {
        throw new ApiError(
          409,
          "unlinked_credit",
          `credits.${index}: the cast order lists game characters; send game_character_id to rank this credit.`,
        );
      }
      return { gameCharacterId, rank: item.cast_rank };
    });
    let castOrder: { version: number; from: string[]; to: string[] } | null = null;
    const requested = placements.filter((placement) => placement !== null);
    if (requested.length > 0) {
      const order = await loadGameCastOrder(event, key.contentId);
      if (!order) throw new ApiError(404, "not_found", "Game not found.");
      if (body.cast_order_version !== undefined && body.cast_order_version !== order.version) {
        throw new ApiError(
          412,
          "precondition_failed",
          `The cast order changed since version ${body.cast_order_version} (now ${order.version}); run the dry run again.`,
        );
      }
      const from = order.characters.map((character) => character.game_character_id);
      const placed = applyCastPlacements(from, requested);
      if (!placed.ok) {
        throw new ApiError(422, "invalid_request", `credits: ${castPlacementMessage(placed)}`);
      }
      castOrder = { version: order.version, from, to: placed.order };
    }
    const rankChange = (index: number): RankChange | null => {
      const placement = placements[index];
      if (!placement || !castOrder) return null;
      const position = (list: string[]) => {
        const at = list.indexOf(placement.gameCharacterId);
        return at === -1 ? null : at + 1;
      };
      return { from: position(castOrder.from), to: position(castOrder.to) };
    };
    // When the order changes, every rank of the request is sent, even ones already in place: the
    // database recomputes the same placement from the same version.
    const orderChanges = castOrder !== null && castOrder.from.join(",") !== castOrder.to.join(",");

    const base = apiMediaPath(key.segment, key.contentId);
    const dryRun = query.dry_run === "true";
    if (dryRun) {
      return {
        dry_run: true,
        data: body.credits.map((item, index) => {
          const match = existing[index] ?? null;
          if (match !== null) {
            const change = diffCredit(item, match, roleColumn, rankChange(index));
            return {
              action: change === null ? ("unchanged" as const) : ("update" as const),
              credit: `${base}/credits/${match.id}`,
              linked_game_character_id: match.linked,
              changes: change,
              would_create: null,
            };
          }
          const actor = actors[index];
          if (!actor) throw new Error("Voice actor missing after validation");
          return {
            action: "create" as const,
            credit: null,
            linked_game_character_id: null,
            changes: null,
            would_create: {
              character_name: item.character_name,
              voice_actor: actor,
              language: item.language,
              performance: item.performance ?? "dialogues",
              actor_id: item.actor_id,
              game_character_id: item.game_character_id,
              movie_character_id: item.movie_character_id,
              show_character_id: item.show_character_id,
              cast_rank: item.cast_rank ?? null,
            },
          };
        }),
        cast_order: castOrder,
      };
    }

    // One call, one transaction: creates and in-place updates are applied together, so a
    // rejected item rolls back the whole request. Matched credits that already agree are not sent.
    const toSend = body.credits.flatMap<{ index: number; payload: Json }>((item, index) => {
      const match = existing[index];
      const rank =
        orderChanges && castOrder && item.cast_rank !== undefined
          ? { cast_rank: item.cast_rank, cast_order_version: castOrder.version }
          : {};
      if (!match) {
        return [
          {
            index,
            payload: {
              voice_actor_id: item.voice_actor_id,
              content_id: key.contentId,
              content_type: key.contentType,
              language: item.language,
              actor_person_id: item.actor_id,
              game_character_id: item.game_character_id,
              movie_character_id: item.movie_character_id,
              show_character_id: item.show_character_id,
              character_name: item.character_name,
              performance: item.performance ?? "dialogues",
              ...rank,
            },
          },
        ];
      }
      const change = diffCredit(item, match, roleColumn, rankChange(index));
      if (!change && !("cast_rank" in rank)) return [];
      return [
        {
          index,
          payload: {
            work_id: match.id,
            expected_updated_at: match.updatedAt,
            ...(change?.performance ? { performance: change.performance.to } : {}),
            ...(change?.movie_character_id
              ? { movie_character_id: change.movie_character_id.to }
              : {}),
            ...(change?.show_character_id
              ? { show_character_id: change.show_character_id.to }
              : {}),
            ...rank,
          },
        },
      ];
    });
    const written = toSend.length
      ? await mutateCredits(
          event,
          auth.userId,
          auth.tokenId,
          "sync",
          toSend.map(({ payload }) => payload),
          (position) => `credits.${toSend[position]?.index ?? position}`,
        )
      : [];
    const writtenByIndex = new Map(toSend.map(({ index }, position) => [index, written[position]]));
    const results = body.credits.map((_, index) => {
      const name = existing[index];
      if (name) {
        const change = diffCredit(body.credits[index] ?? {}, name, roleColumn, rankChange(index));
        return {
          action: change === null ? ("unchanged" as const) : ("update" as const),
          credit: `${base}/credits/${name.id}`,
          linked_game_character_id: name.linked,
          changes: change,
          would_create: null,
        };
      }
      const credit = writtenByIndex.get(index);
      if (!credit) throw new Error("Credit missing after write");
      return {
        action: credit.created ? ("create" as const) : ("unchanged" as const),
        credit: `${base}/credits/${credit.work_id}`,
        linked_game_character_id: null,
        changes: null,
        would_create: null,
      };
    });
    const changed = results.flatMap((result, index) => {
      const item = body.credits[index];
      const actor = actors[index];
      if (!item || !actor || result.action === "unchanged") return [];
      return [{ item, actor, action: result.action }];
    });
    if (changed.length > 0) {
      const added = changed.filter((credit) => credit.action === "create").length;
      const updated = changed.length - added;
      const mediaPath = sitePath(key.segment, key.contentId);
      const projectIds = new Set(
        written.flatMap((credit) => {
          const id = credit.after?.dubbing_project_id;
          return typeof id === "number" ? [id] : [];
        }),
      );
      const [projectId] = projectIds;
      const languages = new Set(changed.map(({ item }) => item.language));
      const fields = [...languages].map((language) => {
        const credits = changed.filter(({ item }) => item.language === language);
        const lines = credits
          .slice(0, 5)
          .map(({ item, actor, action }) =>
            escapeDiscordMarkdown(
              shortText(
                `${actor.firstname} ${actor.lastname} → ${item.character_name}${action === "update" ? " (updated)" : ""}`,
                95,
              ),
            ),
          );
        if (credits.length > lines.length)
          lines.push(`… and ${credits.length - lines.length} more`);
        return { name: language, value: lines.join("\n") };
      });
      notifyCreditChange(event, auth.userId, {
        entityId: `${key.contentType}/${key.contentId}`,
        detail: [
          ...(added ? [`${added} cast credits added`] : []),
          ...(updated ? [`${updated} cast credits updated`] : []),
        ].join(" · "),
        path:
          languages.size === 1 && projectIds.size === 1
            ? `${mediaPath}?dub=${projectId}`
            : mediaPath,
        subject: mediaLabel(key.segment, key.contentId),
        media: key,
        fields,
      });
    }
    const writtenOrder = written.find((credit) => credit.cast_order)?.cast_order;
    return {
      dry_run: false,
      data: results,
      cast_order:
        castOrder === null
          ? null
          : writtenOrder
            ? {
                version: writtenOrder.version,
                from: castOrder.from,
                to: writtenOrder.characters.map((character) => character.game_character_id),
              }
            : castOrder,
    };
  },
});

export default route.handler;
