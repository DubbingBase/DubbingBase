import type { User } from "@supabase/supabase-js";
import type { H3Event } from "h3";
import { scheduleBackgroundTask } from "../background";
import {
  discordLink,
  escapeDiscordMarkdown,
  sendDiscordAdminNotification,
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
  /** Labelled details, one per change, rendered as embed fields. */
  fields?: DiscordField[];
  /** A setup operation that is normally followed by a more useful credit notification. */
  routine?: boolean;
};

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
  const subject = edit.subject ?? `${edit.entity} #${edit.entityId}`;
  scheduleBackgroundTask(
    event,
    () =>
      sendDiscordAdminNotification(subject, escapeDiscordMarkdown(shortText(edit.detail, 400)), {
        event,
        url: edit.path,
        subject,
        routine: edit.routine,
        fields: [
          {
            name: edit.via === "api" ? "API contributor" : "Community contributor",
            value: discordLink(user.id, `/admin/users?user=${encodeURIComponent(user.id)}`),
          },
          ...(edit.fields ?? []),
        ],
      }),
    "contribution-edit-notification",
  );
}
