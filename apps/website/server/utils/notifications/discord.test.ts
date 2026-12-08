import { afterEach, describe, expect, it, vi } from "vitest";
import { useRuntimeConfig } from "#app/nuxt";
import { createEvent, type H3Event } from "h3";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { readProperty } from "@app/shared-logic";
import {
  beginDiscordDigest,
  buildDigestEmbed,
  embedChars,
  errorFields,
  buildDiscordEmbed,
  condenseMessage,
  flushDiscordDigest,
  normalizeDiscordUrl,
  sendDiscordAdminNotification,
} from "./discord";

import { notifyContributionEdit } from "./contribution";

const { fetchMediaSummary, profileLookup, profileFrom } = vi.hoisted(() => {
  const profileLookup = vi.fn();
  const profileFrom = vi.fn(() => ({
    select: () => ({ eq: () => ({ maybeSingle: profileLookup }) }),
  }));
  return { fetchMediaSummary: vi.fn(), profileLookup, profileFrom };
});
vi.mock("..", () => ({ useTmdbClient: () => ({ fetchMediaSummary }) }));
vi.mock("../db/client", () => ({ useSupabaseAdmin: () => ({ from: profileFrom }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Discord admin notifications", () => {
  it("allows routine notifications with a parsed boolean runtime override", async () => {
    const config = useRuntimeConfig();
    const previousValue: unknown = Reflect.get(config, "discordNotifyRoutine");
    Reflect.set(config, "discordNotifyRoutine", true);
    vi.stubEnv("DISCORD_NOTIFY_ROUTINE", "false");
    vi.stubEnv("DISCORD_WEBHOOK_URL", "https://discord.example/general");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await sendDiscordAdminNotification("Enqueued", "Details", { routine: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.set(config, "discordNotifyRoutine", previousValue);
    }
  });

  it("normalizes internal URLs once and preserves external URLs", () => {
    expect(normalizeDiscordUrl("/movie/42")).toBe("https://dubbingbase.com/fr/movie/42");
    expect(normalizeDiscordUrl("/fr/show/42")).toBe("https://dubbingbase.com/fr/show/42");
    expect(normalizeDiscordUrl("/es/show/42?dub=9")).toBe(
      "https://dubbingbase.com/es/show/42?dub=9",
    );
    expect(normalizeDiscordUrl("/en/show/42?dub=9")).toBe("https://dubbingbase.com/show/42?dub=9");
    expect(normalizeDiscordUrl("https://en.wikipedia.org/wiki/Example")).toBe(
      "https://en.wikipedia.org/wiki/Example",
    );
  });

  it.each([
    ["wiki_discovery", "Wikipedia discovery"],
    ["wiki_check", "Wikipedia review"],
    ["wiki_extract", "Credit imports"],
  ] as const)("identifies %s notifications", (queue, label) => {
    const embed = buildDiscordEmbed("Queue event", "Details", { queue });
    expect(embed.title).toBe("Queue event");
    expect(embed.author).toEqual({ name: `DubbingBase · ${label}` });
    expect(embed.footer).toBeUndefined();
  });

  it("uses a consistent neutral default and truncates descriptions", () => {
    const embed = buildDiscordEmbed("Event", "x".repeat(4500));
    expect(embed.color).toBe(0x2a2a2a);
    expect(String(embed.description)).toHaveLength(4096);
    expect(String(embed.description)).toMatch(/…$/);
  });

  it.each([
    ["/poster.jpg", "https://image.tmdb.org/t/p/w500/poster.jpg"],
    ["igdb:co42", "https://images.igdb.com/igdb/image/upload/t_cover_big/co42.jpg"],
  ])("resolves %s for external embeds", (imageUrl, url) => {
    expect(buildDiscordEmbed("Event", "Details", { imageUrl }).thumbnail).toEqual({ url });
  });

  it("sends wiki_check outcomes to only the first valid configured webhook", async () => {
    vi.stubEnv(
      "NUXT_DISCORD_WEBHOOK_CHECK_URL",
      "bad-url,https://discord.example/check-primary,https://discord.example/check-secondary",
    );
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await sendDiscordAdminNotification("Outcome", "Details", {
      queue: "wiki_scan",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://discord.example/check-primary");
  });

  it("uses only the first fallback webhook when wiki_check has no dedicated URL", async () => {
    for (const key of [
      "NUXT_DISCORD_WEBHOOK_CHECK_URL",
      "DISCORD_WEBHOOK_CHECK_URL",
      "DISCORD_CHECK_WEBHOOK_URL",
    ]) {
      vi.stubEnv(key, "");
    }
    vi.stubEnv(
      "NUXT_DISCORD_WEBHOOK_URL",
      "https://discord.example/fallback-primary,https://discord.example/fallback-secondary",
    );
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await sendDiscordAdminNotification("Outcome", "Details", {
      queue: "wiki_check",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://discord.example/fallback-primary");
  });

  it("logs when the wiki_check webhook POST fails", async () => {
    vi.stubEnv("NUXT_DISCORD_WEBHOOK_CHECK_URL", "https://discord.example/check");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Unavailable", { status: 503 })),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await sendDiscordAdminNotification("Outcome", "Details", {
      queue: "wiki_check",
    });

    expect(error).toHaveBeenCalledWith(
      "[Discord] wiki_check notification POST failed (status 503):",
      "Unavailable",
    );
  });

  it("logs when no wiki_check webhook is configured", async () => {
    for (const key of [
      "NUXT_DISCORD_WEBHOOK_DISCOVERY_URL",
      "DISCORD_WEBHOOK_DISCOVERY_URL",
      "DISCORD_DISCOVERY_WEBHOOK_URL",
      "NUXT_DISCORD_WEBHOOK_EXTRACT_URL",
      "DISCORD_WEBHOOK_EXTRACT_URL",
      "DISCORD_EXTRACT_WEBHOOK_URL",
      "NUXT_DISCORD_WEBHOOK_CHECK_URL",
      "DISCORD_WEBHOOK_CHECK_URL",
      "DISCORD_CHECK_WEBHOOK_URL",
      "NUXT_DISCORD_WEBHOOK_URL",
      "DISCORD_WEBHOOK_URL",
      "DISCORD_ADMIN_WEBHOOK_LOG_URL",
      "NUXT_DISCORD_WEBHOOK_URL_1",
      "DISCORD_WEBHOOK_URL_1",
      "NUXT_DISCORD_WEBHOOK_URL_2",
      "DISCORD_WEBHOOK_URL_2",
      "NUXT_DISCORD_WEBHOOK_URL_3",
      "DISCORD_WEBHOOK_URL_3",
    ]) {
      vi.stubEnv(key, "");
    }
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await sendDiscordAdminNotification("Outcome", "Details", {
      queue: "wiki_check",
    });

    expect(error).toHaveBeenCalledWith(
      "[Discord] wiki_check notification not attempted: no valid queue-specific or fallback webhook URL configured",
    );
  });

  it("suppresses routine notifications unless DISCORD_NOTIFY_ROUTINE=true", async () => {
    vi.stubEnv("DISCORD_WEBHOOK_URL", "https://discord.example/general");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "info").mockImplementation(() => {});

    await sendDiscordAdminNotification("Enqueued", "Details", { routine: true });
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubEnv("DISCORD_NOTIFY_ROUTINE", "true");
    await sendDiscordAdminNotification("Enqueued", "Details", { routine: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("Discord digest grouping", () => {
  const fakeEvent = (): H3Event => {
    const request = new IncomingMessage(new Socket());
    return createEvent(request, new ServerResponse(request));
  };

  it("posts one grouped message for several notifications of one request", async () => {
    vi.stubEnv("NUXT_DISCORD_WEBHOOK_EXTRACT_URL", "https://discord.example/extract");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const event = fakeEvent();

    beginDiscordDigest(event);
    await sendDiscordAdminNotification("Queue Item Processed", "Added **3** roles", {
      event,
      queue: "wiki_extract",
    });
    await sendDiscordAdminNotification("Wikipedia Queue Error", "Boom", {
      event,
      queue: "wiki_extract",
      color: 0xed4245,
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await flushDiscordDigest(event);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body: unknown = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    const embeds = readProperty(body, "embeds");
    if (!Array.isArray(embeds)) throw new Error("expected an embeds array");
    expect(readProperty(embeds[0], "title")).toBe("1 of 2 outcomes need attention");
    expect(readProperty(embeds[0], "color")).toBe(0xed4245);
    expect(embeds).toHaveLength(1);
    expect(readProperty(readProperty(body, "allowed_mentions"), "parse")).toEqual([]);
  });

  it("gives a single import a media title and a prominent outcome", () => {
    const embed = buildDigestEmbed([
      {
        title: "Queue Item Processed [fr-CA]",
        message: "Long processing diagnostics",
        options: {
          queue: "wiki_extract",
          subject: "Alien",
          summary: "2 credits added",
          tag: "Film · fr-CA",
          url: "/movie/348?dub=42",
          link: { label: "Wikipedia", url: "https://fr.wikipedia.org/wiki/Alien" },
        },
      },
    ]);
    expect(embed).toMatchObject({
      title: "Alien",
      url: "https://dubbingbase.com/fr/movie/348?dub=42",
      description:
        "**2 credits added**\nFilm · fr-CA\n\n[Wikipedia](https://fr.wikipedia.org/wiki/Alien)",
      author: { name: "DubbingBase · Credit imports" },
    });
  });

  it("sends a lone buffered notification in the regular single-embed format", () => {
    const embed = buildDigestEmbed([
      { title: "Queue event", message: "Details", options: { queue: "wiki_check" } },
    ]);
    expect(embed?.title).toBe("Queue event");
  });

  it("collapses identical notifications into one counted row", () => {
    const entry = { title: "Wikipedia Queue Error", message: "Same", options: { color: 0xed4245 } };
    const summary = buildDigestEmbed([entry, entry, entry]);
    expect(String(summary?.description)).toContain("×3");
    // A card heading followed by a single counted outcome.
    expect(String(summary?.description).split("\n")).toHaveLength(2);
  });

  it("keeps a busy run to one valid Discord message with an overflow count", () => {
    const entries = Array.from({ length: 200 }, (_, i) => ({
      title: `Error ${i}`,
      message: `Problem ${i} ${"x".repeat(900)}`,
      options: { color: 0xed4245 },
    }));
    const embed = buildDigestEmbed(entries);
    expect(String(embed?.description).length).toBeLessThanOrEqual(4096);
    expect(embed && embedChars(embed)).toBeLessThanOrEqual(6000);
    expect(String(embed?.description)).toMatch(/\d+ more outcomes in the admin queue/);
    expect(embed?.url).toBe("https://dubbingbase.com/fr/admin/queue?status=all");
  });

  it("groups shared destinations across separate dispatcher requests and skips routine work", async () => {
    const shared = "https://discord.example/shared";
    const general = "https://discord.example/general";
    vi.stubEnv("NUXT_DISCORD_WEBHOOK_DISCOVERY_URL", `${shared},${general}`);
    vi.stubEnv("NUXT_DISCORD_WEBHOOK_CHECK_URL", shared);
    vi.stubEnv("NUXT_DISCORD_WEBHOOK_EXTRACT_URL", shared);
    vi.stubEnv("DISCORD_NOTIFY_ROUTINE", "false");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const scope = {};
    const eventA = fakeEvent();
    const eventB = fakeEvent();
    eventA.context.discordDigestScope = scope;
    eventB.context.discordDigestScope = scope;
    beginDiscordDigest(scope);

    await sendDiscordAdminNotification("Archived", "No dubbing evidence", {
      event: eventA,
      queue: "wiki_scan",
      routine: true,
    });
    await sendDiscordAdminNotification("Discovery failed", "Discovery failed to fetch Wikidata", {
      event: eventA,
      queue: "wiki_discovery",
      subject: "Alien",
      url: "/movie/348",
    });
    await sendDiscordAdminNotification("Imported", "Credits added", {
      event: eventB,
      queue: "wiki_extract",
      subject: "Alien",
      url: "/movie/348?dub=41",
      tag: "fr-CA",
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await flushDiscordDigest(scope);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const sharedPayload = String(fetchMock.mock.calls.find(([url]) => url === shared)?.[1]?.body);
    expect(sharedPayload).toContain("Credits added");
    expect(sharedPayload).toContain("Discovery failed to fetch Wikidata");
    expect(sharedPayload).not.toContain("No dubbing evidence");
    expect(sharedPayload.match(/\[Alien\]/g)).toHaveLength(1);
    expect(sharedPayload).toContain("[Cast](https://dubbingbase.com/fr/movie/348?dub=41)");
  });

  it("shows a removed credit with artwork, readable context and compact review links", async () => {
    vi.stubEnv("DISCORD_WEBHOOK_URL", "https://discord.example/general");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    fetchMediaSummary.mockResolvedValue({ title: "Test Film", poster_path: "/poster.jpg" });
    const event = fakeEvent();
    const tasks: Promise<unknown>[] = [];
    event.context.cloudflare = {
      ctx: {
        waitUntil: (task) => {
          tasks.push(task);
        },
      },
    };
    const id = "8947df06-8d81-47a2-8591-0e484fd6ede9";

    notifyContributionEdit(
      event,
      { id, app_metadata: {} },
      {
        via: "api",
        entity: "credit",
        entityId: 55,
        subject: "Film #42",
        media: { contentType: "movie", contentId: 42 },
        detail: "Credit removed",
        context: "Jane Doe → Kratos · fr-FR",
        path: "/movie/42?dub=3",
        tone: "removal",
      },
    );
    await Promise.all(tasks);

    const body: unknown = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    const embeds = readProperty(body, "embeds");
    expect(fetchMediaSummary).toHaveBeenCalledWith(42, "movie");
    expect(embeds).toMatchObject([
      {
        title: "Test Film",
        url: "https://dubbingbase.com/fr/movie/42?dub=3",
        description: `**Credit removed**\nJane Doe → Kratos · fr-FR\n\n[API contributor](https://dubbingbase.com/fr/admin/users?user=${id})`,
        author: { name: "DubbingBase · Contributions" },
        thumbnail: { url: "https://image.tmdb.org/t/p/w500/poster.jpg" },
        color: 0xf0b14a,
      },
    ]);
    expect(Array.isArray(embeds) && readProperty(embeds[0], "footer")).toBeUndefined();
  });

  it("still sends the readable fallback if the media provider is unavailable", async () => {
    vi.stubEnv("DISCORD_WEBHOOK_URL", "https://discord.example/general");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fetchMediaSummary.mockRejectedValue(new Error("Provider unavailable"));
    const event = fakeEvent();
    const tasks: Promise<unknown>[] = [];
    event.context.cloudflare = {
      ctx: {
        waitUntil: (task) => {
          tasks.push(task);
        },
      },
    };

    notifyContributionEdit(
      event,
      { id: "editor", app_metadata: {} },
      {
        entity: "credit",
        entityId: 55,
        subject: "Film #42",
        media: { contentType: "movie", contentId: 42 },
        detail: "Credit updated",
        path: "/movie/42",
      },
    );
    await Promise.all(tasks);

    expect(String(fetchMock.mock.calls[0]?.[1]?.body)).toContain('"title":"Film #42"');
    expect(String(fetchMock.mock.calls[0]?.[1]?.body)).toContain("[Community contributor]");
  });

  it("uses the voice actor's name in photo notifications", async () => {
    vi.stubEnv("DISCORD_WEBHOOK_URL", "https://discord.example/general");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    profileLookup.mockResolvedValue({
      data: { firstname: "Jane", lastname: "Doe", profile_picture: null },
      error: null,
    });
    const event = fakeEvent();
    const tasks: Promise<unknown>[] = [];
    event.context.cloudflare = {
      ctx: {
        waitUntil: (task) => {
          tasks.push(task);
        },
      },
    };
    notifyContributionEdit(
      event,
      { id: "editor", app_metadata: {} },
      {
        entity: "voice actor",
        entityId: 7,
        detail: "Profile photo uploaded",
        path: "/voice-actor/7",
      },
    );
    await Promise.all(tasks);

    expect(profileFrom).toHaveBeenCalledWith("voice_actors");
    const body: unknown = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(readProperty(body, "embeds")).toMatchObject([
      {
        title: "Jane Doe",
        url: "https://dubbingbase.com/fr/voice-actor/7",
        description:
          "**Profile photo uploaded**\n\n[Community contributor](https://dubbingbase.com/fr/admin/users?user=editor)",
      },
    ]);
  });

  it("sends immediately when no digest is open for the event", async () => {
    vi.stubEnv("DISCORD_WEBHOOK_URL", "https://discord.example/general");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendDiscordAdminNotification("Now", "Details", { event: fakeEvent() });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("folds bullet lines into one compact row", () => {
    expect(condenseMessage("Done\n• Added **3** roles\n• LLM: x", 100)).toBe(
      "Done · Added **3** roles · LLM: x",
    );
    expect(condenseMessage("a".repeat(50), 10)).toHaveLength(10);
  });

  it("groups readable rows by media and puts failures first", () => {
    const summary = buildDigestEmbed([
      {
        title: "Wikipedia Queue Error",
        message: "Media: **Alien** (movie, TMDB 348)\nQueue: wiki_scan\nError: 503",
        options: {
          color: 0xed4245,
          subject: "Alien",
          tag: "movie · FR",
          url: "https://fr.wikipedia.org/wiki/Alien",
          summary: "resolve page failed: 503",
          fields: errorFields("resolve page", "503"),
        },
      },
      {
        title: "Queue Item Processed [EN]",
        message: "long",
        options: { subject: "Dune", tag: "movie · EN", summary: "+42 roles · +9 actors" },
      },
    ]);
    expect(String(summary?.description)).toBe(
      "[Alien](https://fr.wikipedia.org/wiki/Alien)\n❌ **resolve page failed: 503** · movie · FR\n\n" +
        "**Dune**\n✅ **+42 roles · +9 actors** · movie · EN",
    );
  });

  it("does not repeat the raw text for a warning that already has a summary", () => {
    const embed = buildDigestEmbed([
      {
        title: "Archived",
        message: "x".repeat(600),
        options: { color: 0xfee75c, subject: "Oppenheimer", summary: "No candidate sections" },
      },
      { title: "Other", message: "ok", options: { subject: "Dune", summary: "fine" } },
    ]);
    expect(String(embed?.description)).not.toContain("x".repeat(10));
  });

  it("escapes markdown in digest rows and keeps parenthesized wiki URLs inside the link", () => {
    const summary = buildDigestEmbed([
      {
        title: "Wikipedia Check Archived — No Dubbing",
        message: "x",
        options: {
          subject: "Avengers: Doomsday",
          tag: "movie · DE",
          summary: "no_dubbing_evidence",
          url: "https://ru.wikipedia.org/wiki/Doomsday_(film)",
          color: 0xfee75c,
        },
      },
      { title: "Other", message: "y", options: { subject: "B", summary: "ok" } },
    ]);
    const description = String(summary?.description);
    expect(description).toContain("no\\_dubbing\\_evidence");
    expect(description).toContain("(https://ru.wikipedia.org/wiki/Doomsday_%28film%29)");
  });
});
