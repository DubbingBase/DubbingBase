import { readProperty, resolveMediaImage } from "@app/shared-logic";
import type { User } from "@supabase/supabase-js";
import type { H3Event } from "h3";
import { useCache, useIgdbClient, useTmdbClient } from "..";
import { scheduleBackgroundTask } from "../background";
import { useSupabaseAdmin } from "../db/client";
import { asString } from "../narrow";
import {
  escapeDiscordMarkdown,
  sendDiscordAdminNotification,
  shouldSkipRoutine,
  shortText,
  type DiscordField,
} from "./discord";

export type ContributionEdit = {
  /** Human-readable entity kind, for example "voice actor". */
  entity: string;
  entityId: string | number;
  /** Short summary of what changed, for example the edited field names. */
  detail: string;
  /** Site path of the edited page, linked from the notification. */
  path: string;
  /** Set for edits made through the public API, which are always reported, admin tokens included. */
  via?: "api";
  /** What was edited, shown first and linked to `path` (for example "Larian Studios · game"). */
  subject?: string;
  /** A film, show, or game whose title and artwork can identify the change. */
  media?: { contentType: string; contentId: number };
  /** One line identifying the affected credit or project. */
  context?: string;
  tone?: "removal";
  /** Labelled details, one per change, rendered as embed fields. */
  fields?: DiscordField[];
  /** A setup operation that is normally followed by a more useful credit notification. */
  routine?: boolean;
};

async function contributionMedia(
  event: H3Event,
  media: ContributionEdit["media"],
): Promise<{ title?: string; imageUrl?: string } | undefined> {
  if (!media) return undefined;
  try {
    const { contentType, contentId } = media;
    if (contentType === "movie" || contentType === "tv") {
      const summary = await useTmdbClient().fetchMediaSummary(contentId, contentType);
      const title = readProperty(summary, contentType === "movie" ? "title" : "name");
      const poster = readProperty(summary, "poster_path");
      return {
        title: typeof title === "string" ? title : undefined,
        imageUrl: typeof poster === "string" ? poster : undefined,
      };
    }
    if (contentType === "video_game") {
      const game = await useIgdbClient(useCache(event)).getGame(contentId);
      return {
        title: game?.name,
        imageUrl: game?.cover?.image_id ? `igdb:${game.cover.image_id}` : undefined,
      };
    }
  } catch (error) {
    console.warn("[Discord] Contribution media lookup failed:", error);
  }
  return undefined;
}

async function contributionProfile(
  event: H3Event,
  { entity, entityId }: ContributionEdit,
): Promise<{ title?: string; imageUrl?: string | null } | undefined> {
  if (typeof entityId !== "number" || (entity !== "voice actor" && entity !== "studio")) return;
  try {
    const client = useSupabaseAdmin(event);
    const config: unknown = readProperty(event.context, "nitro")
      ? useRuntimeConfig(event)
      : useRuntimeConfig();
    const storageBase = asString(readProperty(config, "supabaseUrl"));
    if (entity === "voice actor") {
      const { data, error } = await client
        .from("voice_actors")
        .select("firstname,lastname,profile_picture")
        .eq("id", entityId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return;
      return {
        title: [data.firstname, data.lastname].filter(Boolean).join(" "),
        imageUrl: storageBase
          ? resolveMediaImage(data.profile_picture, {
              storageBase,
              storageBucket: "voice_actor_profile_pictures",
            })
          : undefined,
      };
    }
    const { data, error } = await client
      .from("studios")
      .select("name,logo_url")
      .eq("id", entityId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return;
    return {
      title: data.name,
      imageUrl: storageBase
        ? resolveMediaImage(data.logo_url, { storageBase, storageBucket: "studio_logos" })
        : undefined,
    };
  } catch (error) {
    console.warn("[Discord] Contribution profile lookup failed:", error);
  }
  return undefined;
}

/**
 * Open editing has no approval queue, so each contributor edit is posted to the admin
 * Discord channel for after-the-fact review. Website admin edits are skipped, and delivery runs in
 * the background so a webhook failure never affects the edit itself.
 */
export function notifyContributionEdit(
  event: H3Event,
  user: Pick<User, "id" | "app_metadata">,
  edit: ContributionEdit,
): void {
  if (edit.via !== "api" && user.app_metadata?.role === "admin") return;
  if (shouldSkipRoutine({ event, routine: edit.routine })) return;
  scheduleBackgroundTask(
    event,
    async () => {
      const identity = edit.media
        ? await contributionMedia(event, edit.media)
        : await contributionProfile(event, edit);
      const kind = edit.entity.charAt(0).toUpperCase() + edit.entity.slice(1);
      const subject = identity?.title || edit.subject || `${kind} #${edit.entityId}`;
      const action = escapeDiscordMarkdown(shortText(edit.detail, 240));
      const context = edit.context
        ? `\n${escapeDiscordMarkdown(shortText(edit.context, 300))}`
        : "";
      await sendDiscordAdminNotification(shortText(subject, 250), `**${action}**${context}`, {
        event,
        url: edit.path,
        imageUrl: identity?.imageUrl ?? undefined,
        category: "contribution",
        color: edit.tone === "removal" ? 0xf0b14a : 0x5865f2,
        routine: edit.routine,
        link: {
          label: edit.via === "api" ? "API contributor" : "Community contributor",
          url: `/admin/users?user=${encodeURIComponent(user.id)}`,
        },
        fields: edit.fields,
      });
    },
    "contribution-edit-notification",
  );
}
