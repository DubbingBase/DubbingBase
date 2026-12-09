import { resolveMediaImage, readProperty } from "@app/shared-logic";
import type { H3Event } from "h3";

export type DiscordNotificationCategory =
  | "general"
  | "discovery"
  | "check"
  | "extract"
  | "contribution"
  | "reports"
  | "queue";

export interface DiscordWebhookOptions {
  queue?: string;
  url?: string;
  imageUrl?: string;
  color?: number;
  event?: H3Event;
  category?: DiscordNotificationCategory;
  /**
   * Expected progress or a no-change outcome. Only delivered with DISCORD_NOTIFY_ROUTINE=true.
   */
  routine?: boolean;
  /** What the event is about (a media title). Shown first in grouped rows, linked to `url`. */
  subject?: string;
  /** A secondary destination for the source material or review context. */
  link?: { label: string; url: string };
  /** Short context after the subject, for example "movie · FR-FR". */
  tag?: string;
  /** One human sentence for grouped rows. Falls back to the first line of the message. */
  summary?: string;
  /** Labelled details, rendered as embed fields instead of a block of text. */
  fields?: DiscordField[];
}

export interface DiscordField {
  name: string;
  value: string;
  inline?: boolean;
}

/** Cuts text to `max` characters on one line, with an ellipsis. */
export function shortText(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

/** Fields for a failure: where it happened, what went wrong, and optional extra context. */
export function errorFields(
  operation: string,
  error: string,
  extra: DiscordField[] = [],
): DiscordField[] {
  return [
    { name: "Step", value: shortText(operation, 200), inline: true },
    ...extra,
    { name: "Error", value: `\`\`\`${error.replace(/`/g, "'").slice(0, 900)}\`\`\`` },
  ];
}

function normalizeFields(fields?: DiscordField[]): DiscordField[] | undefined {
  const usable = (fields ?? [])
    .filter((field) => field.name.trim() && field.value.trim())
    .slice(0, 25)
    .map((field) => ({
      name: field.name.slice(0, 256),
      value: field.value.slice(0, 1024),
      ...(field.inline ? { inline: true } : {}),
    }));
  return usable.length > 0 ? usable : undefined;
}

/** Trims fields to a total character budget so one row can never exceed a message by itself. */
function boundFields(
  fields: DiscordField[] | undefined,
  budget: number,
): DiscordField[] | undefined {
  if (!fields) return undefined;
  const kept: DiscordField[] = [];
  let used = 0;
  for (const field of fields) {
    const room = budget - used - field.name.length;
    if (room <= 0) break;
    const value = field.value.slice(0, room);
    kept.push({ ...field, value });
    used += field.name.length + value.length;
  }
  return kept.length > 0 ? kept : undefined;
}

export function shouldSkipRoutine(options?: DiscordWebhookOptions): boolean {
  if (options?.routine !== true) return false;

  let config: unknown;
  try {
    config = options.event ? useRuntimeConfig(options.event) : useRuntimeConfig();
  } catch {
    config = undefined;
  }
  const configuredValue = readProperty(config, "discordNotifyRoutine");
  const cloudflareValue = options.event?.context.cloudflare?.env?.DISCORD_NOTIFY_ROUTINE;

  return (
    configuredValue !== true &&
    configuredValue !== "true" &&
    cloudflareValue !== "true" &&
    process.env.DISCORD_NOTIFY_ROUTINE !== "true"
  );
}

function getDiscordWebhookUrls(queue?: string, event?: H3Event): string[] {
  let config: unknown;
  try {
    config = event ? useRuntimeConfig(event) : useRuntimeConfig();
  } catch {
    config = useRuntimeConfig();
  }
  const configValue = (key: string): unknown => readProperty(config, key);
  const cfEnv = event?.context?.cloudflare?.env;
  const targetUrls = new Set<string>();

  const addUrls = (raw: unknown) => {
    if (!raw || typeof raw !== "string") return;
    const split = raw
      .split(/[,;\n]+/)
      .map((u) => u.trim())
      .filter(Boolean);
    for (const u of split) {
      if (u.startsWith("http://") || u.startsWith("https://")) {
        targetUrls.add(u);
      }
    }
  };

  // 1. Check queue-specific webhook variables
  if (queue === "wiki_discovery" || queue === "discovery") {
    addUrls(configValue("discordWebhookDiscoveryUrl"));
    addUrls(cfEnv?.NUXT_DISCORD_WEBHOOK_DISCOVERY_URL);
    addUrls(cfEnv?.DISCORD_WEBHOOK_DISCOVERY_URL);
    addUrls(cfEnv?.DISCORD_DISCOVERY_WEBHOOK_URL);
    addUrls(process.env.NUXT_DISCORD_WEBHOOK_DISCOVERY_URL);
    addUrls(process.env.DISCORD_WEBHOOK_DISCOVERY_URL);
    addUrls(process.env.DISCORD_DISCOVERY_WEBHOOK_URL);
  } else if (isWikiCheckQueue(queue)) {
    addUrls(configValue("discordWebhookCheckUrl"));
    addUrls(cfEnv?.NUXT_DISCORD_WEBHOOK_CHECK_URL);
    addUrls(cfEnv?.DISCORD_WEBHOOK_CHECK_URL);
    addUrls(cfEnv?.DISCORD_CHECK_WEBHOOK_URL);
    addUrls(process.env.NUXT_DISCORD_WEBHOOK_CHECK_URL);
    addUrls(process.env.DISCORD_WEBHOOK_CHECK_URL);
    addUrls(process.env.DISCORD_CHECK_WEBHOOK_URL);
  } else if (queue === "wiki_extract" || queue === "extract") {
    addUrls(configValue("discordWebhookExtractUrl"));
    addUrls(cfEnv?.NUXT_DISCORD_WEBHOOK_EXTRACT_URL);
    addUrls(cfEnv?.DISCORD_WEBHOOK_EXTRACT_URL);
    addUrls(cfEnv?.DISCORD_EXTRACT_WEBHOOK_URL);
    addUrls(process.env.NUXT_DISCORD_WEBHOOK_EXTRACT_URL);
    addUrls(process.env.DISCORD_WEBHOOK_EXTRACT_URL);
    addUrls(process.env.DISCORD_EXTRACT_WEBHOOK_URL);
  }

  // 2. Fallback to general admin webhooks if no queue-specific URL was configured
  if (targetUrls.size === 0) {
    addUrls(configValue("discordWebhookUrl"));
    addUrls(configValue("discordWebhookUrl2"));
    addUrls(configValue("discordWebhookUrl3"));
    addUrls(cfEnv?.NUXT_DISCORD_WEBHOOK_URL);
    addUrls(cfEnv?.DISCORD_WEBHOOK_URL);
    addUrls(cfEnv?.DISCORD_ADMIN_WEBHOOK_LOG_URL);
    addUrls(process.env.NUXT_DISCORD_WEBHOOK_URL);
    addUrls(process.env.DISCORD_WEBHOOK_URL);
    addUrls(process.env.DISCORD_ADMIN_WEBHOOK_LOG_URL);
    addUrls(process.env.NUXT_DISCORD_WEBHOOK_URL_1);
    addUrls(process.env.DISCORD_WEBHOOK_URL_1);
    addUrls(process.env.NUXT_DISCORD_WEBHOOK_URL_2);
    addUrls(process.env.DISCORD_WEBHOOK_URL_2);
    addUrls(process.env.NUXT_DISCORD_WEBHOOK_URL_3);
    addUrls(process.env.DISCORD_WEBHOOK_URL_3);
  }

  return Array.from(targetUrls);
}

export function normalizeDiscordUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const path = url.startsWith("/") ? url : `/${url}`;
  const localizedPath = /^\/en(?=[/?#]|$)/.test(path)
    ? path.slice(3) || "/"
    : /^\/(?:fr|es|ja)(?=[/?#]|$)/.test(path)
      ? path
      : `/fr${path}`;
  return `https://dubbingbase.com${localizedPath}`;
}

function categoryFor(options?: DiscordWebhookOptions): DiscordNotificationCategory {
  if (options?.category) return options.category;
  if (options?.queue === "wiki_discovery" || options?.queue === "discovery") {
    return "discovery";
  }
  if (isWikiCheckQueue(options?.queue)) {
    return "check";
  }
  if (options?.queue === "wiki_extract" || options?.queue === "extract") {
    return "extract";
  }
  return "general";
}

const CATEGORY_LABELS: Record<DiscordNotificationCategory, string> = {
  general: "Operations",
  discovery: "Wikipedia discovery",
  check: "Wikipedia review",
  extract: "Credit imports",
  contribution: "Contributions",
  reports: "Reports",
  queue: "Media queue",
};

export function buildDiscordEmbed(
  title: string,
  message: string,
  options?: DiscordWebhookOptions,
): Record<string, unknown> {
  const category = categoryFor(options);
  const label = CATEGORY_LABELS[category];
  const description =
    message.length > MAX_DESCRIPTION_CHARS
      ? `${message.slice(0, MAX_DESCRIPTION_CHARS - 1)}…`
      : message;
  const link = options?.link ? `\n\n${discordLink(options.link.label, options.link.url)}` : "";
  const embed: Record<string, unknown> = {
    title: title.slice(0, 250),
    description:
      description.length + link.length <= MAX_DESCRIPTION_CHARS ? description + link : description,
    color: options?.color ?? 0x2a2a2a,
    timestamp: new Date().toISOString(),
    author: { name: `DubbingBase · ${label}` },
  };
  if (options?.url) embed.url = normalizeDiscordUrl(options.url);
  const fields = boundFields(normalizeFields(options?.fields), 6000 - embedChars(embed));
  if (fields) embed.fields = fields;
  const imageUrl = resolveMediaImage(options?.imageUrl, { tmdbSize: "w500" });
  if (imageUrl) embed.thumbnail = { url: imageUrl };
  return embed;
}

function isWikiCheckQueue(queue?: string): boolean {
  return queue === "wiki_scan" || queue === "wiki_check" || queue === "check";
}

function resolveDeliveryUrls(options?: DiscordWebhookOptions): string[] {
  const webhookUrls = getDiscordWebhookUrls(options?.queue, options?.event);
  return isWikiCheckQueue(options?.queue) ? webhookUrls.slice(0, 1) : webhookUrls;
}

async function postEmbeds(
  deliveryUrls: string[],
  embeds: Record<string, unknown>[],
  options?: DiscordWebhookOptions,
): Promise<void> {
  const payload = JSON.stringify({ embeds, allowed_mentions: { parse: [] } });
  const wikiCheck = isWikiCheckQueue(options?.queue);

  await Promise.allSettled(
    deliveryUrls.map(async (webhookUrl) => {
      try {
        const res = await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
        });

        if (!res.ok) {
          const errText = await res.text();
          console.error(
            wikiCheck
              ? `[Discord] wiki_check notification POST failed (status ${res.status}):`
              : `[Discord] Webhook API error (${webhookUrl.slice(0, 35)}... status ${res.status}):`,
            errText,
          );
        }
      } catch (err) {
        console.error(
          wikiCheck
            ? "[Discord] wiki_check notification POST failed:"
            : `[Discord] Webhook fetch error (${webhookUrl.slice(0, 35)}...):`,
          err,
        );
      }
    }),
  );
}

function logMissingWebhook(options?: DiscordWebhookOptions) {
  console.error(
    isWikiCheckQueue(options?.queue)
      ? "[Discord] wiki_check notification not attempted: no valid queue-specific or fallback webhook URL configured"
      : "[Discord] Webhook URL missing, skipping notification",
  );
}

interface DigestEntry {
  title: string;
  message: string;
  options?: DiscordWebhookOptions;
}

/** Notifications buffered per request, flushed as grouped messages. */
const openDigests = new WeakMap<object, DigestEntry[]>();

/** Start grouping notifications for one manual request or scheduled queue run. */
export function beginDiscordDigest(scope: object): void {
  if (!openDigests.has(scope)) openDigests.set(scope, []);
}

export type DiscordSeverity = "success" | "info" | "warning" | "error";

const SEVERITY_RANK: Record<DiscordSeverity, number> = {
  info: 0,
  success: 1,
  warning: 2,
  error: 3,
};
const SEVERITY_COLOR: Record<DiscordSeverity, number> = {
  info: 0x5865f2,
  success: 0x57f287,
  warning: 0xfee75c,
  error: 0xed4245,
};
const SEVERITY_ICON: Record<DiscordSeverity, string> = {
  info: "ℹ️",
  success: "✅",
  warning: "⚠️",
  error: "❌",
};

export function severityOf(title: string, options?: DiscordWebhookOptions): DiscordSeverity {
  if (options?.color === SEVERITY_COLOR.error) return "error";
  if (options?.color === SEVERITY_COLOR.warning) return "warning";
  if (options?.color === SEVERITY_COLOR.success) return "success";
  if (/fail|error/i.test(title)) return "error";
  if (/processed|completed|enqueued/i.test(title)) return "success";
  return "info";
}

/** Escapes Discord markdown so plain text (reason codes, titles) renders literally. */
export function escapeDiscordMarkdown(text: string): string {
  return text.replace(/[\\*_`~|>[\]]/g, "\\$&");
}

/** Makes a URL safe inside a markdown link: parentheses would otherwise end the link early. */
export function escapeDiscordLinkUrl(url: string): string {
  return url.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

export function discordLink(label: string, url: string): string {
  return `[${escapeDiscordMarkdown(label)}](${escapeDiscordLinkUrl(new URL(normalizeDiscordUrl(url)).href)})`;
}

/** Folds a multi-line bullet message into one short line for a digest row. */
export function condenseMessage(message: string, max: number): string {
  const folded = message
    .split("\n")
    .map((line) => line.replace(/^[•\-*]\s*/, "").trim())
    .filter(Boolean)
    .join(" · ");
  return folded.length > max ? `${folded.slice(0, max - 1)}…` : folded;
}

const MAX_DESCRIPTION_CHARS = 4096;
const MAX_ROW_CHARS = 220;
const MAX_SUBJECT_CHARS = 120;

/** Characters Discord counts toward the 6000 limit for one embed. */
export function embedChars(embed: Record<string, unknown>): number {
  const text = (value: unknown) => (typeof value === "string" ? value.length : 0);
  const nested = (value: unknown, key: string) => text(readProperty(value, key));
  const fields = Array.isArray(embed.fields) ? embed.fields : [];
  const fieldChars = fields.reduce<number>(
    (sum, field) => sum + nested(field, "name") + nested(field, "value"),
    0,
  );
  return text(embed.title) + text(embed.description) + nested(embed.author, "name") + fieldChars;
}

export function buildDigestEmbed(entries: DigestEntry[]): Record<string, unknown> | undefined {
  const [first] = entries;
  if (!first) return undefined;
  if (entries.length === 1) {
    const { options } = first;
    if (!options?.summary) return buildDiscordEmbed(first.title, first.message, options);
    const description = [
      `**${escapeDiscordMarkdown(shortText(options.summary, 300))}**`,
      options.tag ? escapeDiscordMarkdown(options.tag) : "",
    ]
      .filter(Boolean)
      .join("\n");
    return buildDiscordEmbed(options.subject ?? first.title, description, {
      ...options,
      color: options.color ?? SEVERITY_COLOR[severityOf(first.title, options)],
    });
  }

  const sorted = entries
    .map((entry) => ({ ...entry, severity: severityOf(entry.title, entry.options) }))
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
  const subjects = new Map<string, { heading: string; rows: Map<string, number> }>();
  for (const { title, message, options, severity } of sorted) {
    const subject = shortText(options?.subject ?? title, MAX_SUBJECT_CHARS);
    const url = options?.url ? normalizeDiscordUrl(options.url) : undefined;
    const projectPath = url?.includes("?dub=") ? url : undefined;
    const subjectUrl = projectPath?.split("?")[0] ?? url;
    const heading = subjectUrl
      ? discordLink(subject, subjectUrl)
      : `**${escapeDiscordMarkdown(subject)}**`;
    const key = options?.url?.startsWith("/admin/") ? heading : (subjectUrl ?? heading);
    const group = subjects.get(key) ?? { heading, rows: new Map<string, number>() };
    if (!subject.startsWith("Media #")) group.heading = heading;
    const summary = escapeDiscordMarkdown(
      shortText(
        options?.summary ?? condenseMessage(message, MAX_ROW_CHARS).replace(/\*\*/g, ""),
        MAX_ROW_CHARS,
      ),
    );
    const context = options?.tag ? ` · ${escapeDiscordMarkdown(shortText(options.tag, 100))}` : "";
    const project = projectPath ? ` · ${discordLink("Cast", projectPath)}` : "";
    const source = options?.link ? ` · ${discordLink(options.link.label, options.link.url)}` : "";
    const row = `${SEVERITY_ICON[severity]} **${summary}**${context}${project}${source}`;
    group.rows.set(row, (group.rows.get(row) ?? 0) + 1);
    subjects.set(key, group);
  }

  let description = "";
  let shown = 0;
  // Keep the summary within one Discord message, and reserve room for the overflow count.
  for (const { heading, rows } of subjects.values()) {
    let nextHeading = description ? `\n\n${heading}` : heading;
    for (const [row, count] of rows) {
      const line = `${nextHeading}\n${row}${count > 1 ? ` ×${count}` : ""}`;
      if (description.length + line.length > MAX_DESCRIPTION_CHARS - 80) break;
      description += line;
      nextHeading = "";
      shown += count;
    }
  }
  if (shown < entries.length) {
    description += `\n\n… ${entries.length - shown} more outcomes in the admin queue.`;
  }

  const worst = sorted[0]?.severity ?? "info";
  const issueCount = sorted.filter(
    (entry) => entry.severity === "warning" || entry.severity === "error",
  ).length;
  const title = issueCount
    ? `${issueCount} of ${entries.length} outcomes need attention`
    : `${entries.length} queue updates`;
  return buildDiscordEmbed(title, description.trim(), {
    url: "/admin/queue?status=all",
    category: sorted.every((entry) => categoryFor(entry.options) === categoryFor(first.options))
      ? categoryFor(first.options)
      : "queue",
    color: SEVERITY_COLOR[worst],
  });
}

/** Post one digest per webhook, even when several categories share the same destination. */
export async function flushDiscordDigest(scope: object): Promise<void> {
  const entries = openDigests.get(scope);
  openDigests.delete(scope);
  if (!entries || entries.length === 0) return;

  try {
    const byDestination = new Map<string, DigestEntry[]>();
    for (const entry of entries) {
      const urls = resolveDeliveryUrls(entry.options);
      if (urls.length === 0) logMissingWebhook(entry.options);
      for (const url of urls) {
        const group = byDestination.get(url) ?? [];
        group.push(entry);
        byDestination.set(url, group);
      }
    }

    await Promise.all(
      [...byDestination].map(async ([url, group]) => {
        const embed = buildDigestEmbed(group);
        if (embed) await postEmbeds([url], [embed], group[0]?.options);
      }),
    );
  } catch (err) {
    console.error("[Discord] Digest flush exception:", err);
  }
}

export async function sendDiscordAdminNotification(
  title: string,
  message: string,
  options?: DiscordWebhookOptions,
) {
  if (shouldSkipRoutine(options)) {
    console.info(`[Discord] routine notification suppressed: ${title}`);
    return;
  }

  const event = options?.event;
  const buffered = event ? openDigests.get(event.context.discordDigestScope ?? event) : undefined;
  if (buffered) {
    buffered.push({ title, message, options });
    return;
  }

  const deliveryUrls = resolveDeliveryUrls(options);
  if (deliveryUrls.length === 0) {
    logMissingWebhook(options);
    return;
  }

  try {
    await postEmbeds(deliveryUrls, [buildDiscordEmbed(title, message, options)], options);
  } catch (err) {
    console.error("[Discord] Notification exception:", err);
  }
}
