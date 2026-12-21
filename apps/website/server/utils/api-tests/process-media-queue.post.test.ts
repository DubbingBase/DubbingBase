import {
  createApp,
  createError,
  defineEventHandler,
  getHeader,
  getQuery,
  readBody,
  toWebHandler,
} from "h3";
import * as dubbingRegionDetection from "../dubbing-region-detection";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readProperty } from "@app/shared-logic";

const requester = "11111111-1111-4111-8111-111111111111";

const routeMocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  sendDiscordAdminNotification: vi.fn(),
  checkMediaDubbingSections: vi.fn(),
  extractMediaDubbingCredits: vi.fn(),
  useWikipediaCache: vi.fn(),
  getPageSectionAsWikitext: vi.fn(),
  getPageSections: vi.fn(),
  cacheGetOrFetch: vi.fn(),
  enqueueMediaExtractError: "",
  archiveWikiCheckError: "",
  readCt: 1,
  missingConfig: ((): Record<"wiki_scan" | "wiki_extract", string[]> => ({
    wiki_scan: [],
    wiki_extract: [],
  }))(),
  delayMediaQueueError: "",
  queuePopError: "",
  archiveQueueResult: vi.fn(
    (): {
      data: boolean | null;
      error: { message: string } | null;
    } => ({
      data: true,
      error: null,
    }),
  ),
  archiveWikiCheckResult: vi.fn(
    (): { data: boolean | null; error: { message: string } | null } => ({
      data: true,
      error: null,
    }),
  ),
}));

vi.mock("../notifications/discord", () => ({
  beginDiscordDigest: vi.fn(),
  errorFields: vi.fn(() => []),
  shortText: vi.fn((text: string) => text),
  flushDiscordDigest: vi.fn(async () => undefined),
  sendDiscordAdminNotification: routeMocks.sendDiscordAdminNotification,
}));
vi.mock("../services/media-preparation", () => ({
  checkMediaDubbingSections: routeMocks.checkMediaDubbingSections,
  extractMediaDubbingCredits: routeMocks.extractMediaDubbingCredits,
}));
vi.mock("../retryable-request", () => ({
  createMediaResponseError: vi.fn(),
  fetchMediaRequest: vi.fn(),
  isRetryableMediaRequestError: vi.fn(() => false),
}));
vi.mock("../db/client", () => ({
  useSupabaseAdmin: () => ({
    rpc: routeMocks.rpc,
    from: () => {
      const query = {
        eq: () => query,
        maybeSingle: async () => ({ data: { id: 900 }, error: null }),
      };
      return { select: () => query };
    },
  }),
}));
vi.mock("../auth", () => ({ requireAdmin: vi.fn() }));
vi.mock("..", () => ({
  useWikipediaCache: routeMocks.useWikipediaCache,
  useCache: vi.fn(() => ({ getOrFetch: routeMocks.cacheGetOrFetch })),
}));
vi.mock("../queue-config", () => ({ missingConfigByQueue: () => routeMocks.missingConfig }));
vi.mock("../llm", () => ({ areAllLlmQuotasExhausted: vi.fn(() => false) }));
let handler: typeof import("../../api/process-media-queue.post").default;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getHeader", getHeader);
  vi.stubGlobal("getQuery", getQuery);
  vi.stubGlobal("readBody", readBody);
  vi.stubGlobal("useRuntimeConfig", () => ({
    supabaseSecretKey: "queue-secret",
  }));
  handler = (await import("../../api/process-media-queue.post")).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.enqueueMediaExtractError = "";
  routeMocks.archiveWikiCheckError = "";
  routeMocks.readCt = 1;
  routeMocks.missingConfig = { wiki_scan: [], wiki_extract: [] };
  routeMocks.delayMediaQueueError = "";
  routeMocks.queuePopError = "";
  routeMocks.archiveQueueResult.mockReturnValue({ data: true, error: null });
  routeMocks.archiveWikiCheckResult.mockReturnValue({
    data: true,
    error: null,
  });
  routeMocks.sendDiscordAdminNotification.mockResolvedValue(undefined);
  routeMocks.getPageSectionAsWikitext.mockResolvedValue({
    parse: { wikitext: "Original cast: actor names." },
  });
  routeMocks.getPageSections.mockResolvedValue({
    parse: { sections: [{ index: 2, line: "Cast" }] },
  });
  routeMocks.checkMediaDubbingSections.mockResolvedValue({
    ok: true,
    title: "Test movie",
    sectionIndexes: [2],
    pageId: 55,
    wikipediaUrl: "https://en.wikipedia.org/wiki/Test_movie",
  });
  routeMocks.extractMediaDubbingCredits.mockResolvedValue({
    ok: true,
    changes: 1,
    creditsAdded: 1,
    creditsOverlapped: 2,
    creditsMismatched: 1,
  });
  routeMocks.useWikipediaCache.mockReturnValue({
    getPageSectionAsWikitext: routeMocks.getPageSectionAsWikitext,
    getPageSections: routeMocks.getPageSections,
    searchWikidataEntities: vi.fn(async () => ({ search: [{ id: "Q42" }] })),
    getAllSitelinksEntity: vi.fn(async (wikiId: string) => ({
      entities: {
        [wikiId]: {
          sitelinks: {
            enwiki: { title: "Example" },
            frwiki: { title: "Exemple" },
          },
        },
      },
    })),
  });
  routeMocks.rpc.mockImplementation(async (name: string) => {
    if (name === "enqueue_media_extract" && routeMocks.enqueueMediaExtractError) {
      return {
        data: null,
        error: { message: routeMocks.enqueueMediaExtractError },
      };
    }
    if (name === "archive_wiki_scan_with_outcome") {
      if (routeMocks.archiveWikiCheckError) {
        return {
          data: null,
          error: { message: routeMocks.archiveWikiCheckError },
        };
      }
      return routeMocks.archiveWikiCheckResult();
    }
    if (name === "delay_media_queue_message" && routeMocks.delayMediaQueueError) {
      return {
        data: null,
        error: { message: routeMocks.delayMediaQueueError },
      };
    }
    if (
      (name === "pop_media_queue_batch" || name === "pop_media_queue_message") &&
      routeMocks.queuePopError
    ) {
      return {
        data: null,
        error: { message: routeMocks.queuePopError },
      };
    }
    if (name === "archive_media_queue_message_with_error") return routeMocks.archiveQueueResult();
    if (name === "pop_media_queue_batch") {
      return {
        data: [
          {
            msg_id: 17,
            read_ct: 1,
            message: {
              tmdb_id: 42,
              media_type: "movie",
              wiki_id: "Q42",
              ...(queue === "discovery" ? {} : { wikipedia_language: "en" }),
              dubbing_language: "en-US",
              is_manual: true,
            },
          },
        ],
        error: null,
      };
    }
    return { data: null, error: null };
  });
});

afterAll(() => vi.unstubAllGlobals());

async function processQueue(
  queue: "discovery" | "check" | "extract",
  payloadChanges: Record<string, unknown> = {},
) {
  routeMocks.rpc.mockImplementation(async (name: string) => {
    if (name === "enqueue_media_extract" && routeMocks.enqueueMediaExtractError) {
      return {
        data: null,
        error: { message: routeMocks.enqueueMediaExtractError },
      };
    }
    if (name === "archive_wiki_scan_with_outcome") {
      if (routeMocks.archiveWikiCheckError) {
        return {
          data: null,
          error: { message: routeMocks.archiveWikiCheckError },
        };
      }
      return routeMocks.archiveWikiCheckResult();
    }
    if (name === "delay_media_queue_message" && routeMocks.delayMediaQueueError) {
      return {
        data: null,
        error: { message: routeMocks.delayMediaQueueError },
      };
    }
    if (
      (name === "pop_media_queue_batch" || name === "pop_media_queue_message") &&
      routeMocks.queuePopError
    ) {
      return {
        data: null,
        error: { message: routeMocks.queuePopError },
      };
    }
    if (name === "archive_media_queue_message_with_error") return routeMocks.archiveQueueResult();
    if (name === "pop_media_queue_batch" || name === "pop_media_queue_message") {
      return {
        data: [
          {
            msg_id: 17,
            read_ct: routeMocks.readCt,
            message: {
              tmdb_id: 42,
              media_type: "movie",
              wiki_id: "Q42",
              ...(queue === "discovery" ? {} : { wikipedia_language: "en" }),
              dubbing_language: "en-US",
              is_manual: true,
              ...(queue === "check" || queue === "extract"
                ? { page_id: 55, section_indexes: [2] }
                : {}),
              ...payloadChanges,
            },
          },
        ],
        error: null,
      };
    }
    return { data: null, error: null };
  });

  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => handler(event)),
  );
  return toWebHandler(app)(
    new Request(`http://localhost/?queue=${queue}`, {
      method: "POST",
      headers: {
        "x-internal-secret": "queue-secret",
        "content-type": "application/json",
      },
      body: "{}",
    }),
  );
}

describe("POST /api/process-media-queue requester propagation", () => {
  it("does not invoke cache-backed work for an empty queue cycle", async () => {
    routeMocks.rpc.mockResolvedValue({ data: [], error: null });
    const app = createApp();
    app.use(
      "/",
      defineEventHandler((event) => handler(event)),
    );

    const response = await toWebHandler(app)(
      new Request("http://localhost/?queue=check", {
        method: "POST",
        headers: {
          "x-internal-secret": "queue-secret",
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );

    expect(await response.json()).toEqual(
      expect.objectContaining({ processed: 0, reason: "no_pending_items" }),
    );
    expect(routeMocks.cacheGetOrFetch).not.toHaveBeenCalled();
    expect(routeMocks.checkMediaDubbingSections).not.toHaveBeenCalled();
  });

  it("uses the standard stable Wikidata metadata lookup in queue discovery", async () => {
    await processQueue("discovery");

    const wikipediaCache = routeMocks.useWikipediaCache.mock.results[0]?.value;
    expect(wikipediaCache.getAllSitelinksEntity).toHaveBeenCalledWith("Q42");
  });

  it("closes a queued video game request as malformed without calling any provider", async () => {
    await processQueue("discovery", {
      media_type: "video_game",
      wiki_id: undefined,
    });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.objectContaining({
        p_msg_id: 17,
        p_error: "Malformed message payload: missing tmdb_id or invalid media_type",
      }),
    );
    expect(routeMocks.checkMediaDubbingSections).not.toHaveBeenCalled();
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_fetch", expect.anything());
  });

  it("preserves requested_by through discovery fan-out into every wiki_scan", async () => {
    await processQueue("discovery", { requested_by: requester });

    const childEnqueues = routeMocks.rpc.mock.calls.filter(
      ([name]) => name === "enqueue_media_fetch",
    );
    expect(childEnqueues.length).toBeGreaterThan(0);
    for (const [name, args] of childEnqueues) {
      expect(name).toBe("enqueue_media_fetch");
      expect(args).toEqual(expect.objectContaining({ p_requested_by: requester }));
      expect(args).toEqual(
        expect.objectContaining({
          p_wiki_id: "Q42",
          p_title: expect.any(String),
          p_page_title: expect.any(String),
        }),
      );
    }
  });

  it("preserves requested_by from wiki_scan into wiki_extract", async () => {
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "VF : Jean Dupont as Hero." },
    });
    await processQueue("check", {
      requested_by: requester,
      dubbing_language: undefined,
    });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({ p_requested_by: requester }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
  });

  it("reuses resolved page metadata and revision when enqueuing extraction", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Resolved title",
      wikiId: "Q42",
      pageTitle: "Resolved page",
      revisionId: 123,
      sectionIndexes: [2],
      sectionCandidates: [
        {
          index: 2,
          heading: "Version française",
          headingKind: "explicit_dubbing",
        },
      ],
      pageId: 55,
      wikipediaUrl: "https://en.wikipedia.org/wiki/Resolved_page",
    });
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { revid: 123, wikitext: "VF : Jean Dupont as Hero." },
    });

    await processQueue("check", {
      wiki_id: "Q42",
      title: "Resolved title",
      page_title: "Resolved page",
      poster_path: "/poster.jpg",
      dubbing_language: undefined,
    });

    expect(routeMocks.checkMediaDubbingSections).toHaveBeenCalledWith(
      expect.objectContaining({
        resolvedMetadata: {
          title: "Resolved title",
          wikiId: "Q42",
          pageTitle: "Resolved page",
        },
      }),
    );
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({
        p_scan_metadata: expect.objectContaining({
          title: "Resolved title",
          wiki_id: "Q42",
          page_title: "Resolved page",
          revision_id: 123,
          section_headings: ["Version française"],
          poster_path: "/poster.jpg",
        }),
      }),
    );
  });

  it("leaves out scan metadata the message does not have instead of sending null", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Untitled poster",
      sectionIndexes: [2],
      sectionCandidates: [
        { index: 2, heading: "Version française", headingKind: "explicit_dubbing" },
      ],
      pageId: 55,
      wikipediaUrl: "https://en.wikipedia.org/wiki/Untitled_poster",
    });
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "VF : Jean Dupont as Hero." },
    });

    await processQueue("check", {
      wiki_id: undefined,
      page_title: undefined,
      poster_path: undefined,
      dubbing_language: undefined,
    });

    const call = routeMocks.rpc.mock.calls.find(([name]) => name === "enqueue_media_extract");
    const metadata: unknown = readProperty(call?.[1], "p_scan_metadata");
    expect(metadata).toEqual({
      title: expect.any(String),
      section_headings: ["Version française"],
    });
    expect(Object.values(metadata ?? {})).not.toContain(null);
  });

  it("reports malformed Wikipedia section metadata as one operational queue error", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: false,
      title: "Test movie",
      error: "Wikipedia returned an invalid section list response",
      retryable: false,
    });

    await processQueue("check");

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.objectContaining({
        p_queue_name: "wiki_scan",
        p_error: "Wikipedia returned an invalid section list response",
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({ p_archive_reason: "no_candidate_sections" }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Queue Error",
      expect.stringContaining("invalid section list response"),
      expect.objectContaining({ queue: "wiki_scan", color: 0xed4245 }),
    );
  });

  it("refreshes and retries a section response without wikitext", async () => {
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({ parse: {} });

    const response = await processQueue("check");

    expect(routeMocks.getPageSections).toHaveBeenCalledWith(55, "en");
    expect(routeMocks.rpc).toHaveBeenCalledWith("delay_media_queue_message", expect.anything());
    expect(await response.json()).toEqual(expect.objectContaining({ ok: false }));
    expect(routeMocks.rpc).not.toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.anything(),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.anything(),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    const notification = routeMocks.sendDiscordAdminNotification.mock.calls[0]?.[1];
    expect(notification).toContain("Operation: fetch candidate section wikitext");
    expect(notification).toContain("retrying the check");
  });

  it("archives a malformed wiki_scan payload once and reports the successful archive", async () => {
    await processQueue("check", { media_type: "invalid" });

    expect(routeMocks.rpc).toHaveBeenCalledTimes(2);
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.objectContaining({
        p_queue_name: "wiki_scan",
        p_msg_id: 17,
        p_error: "Malformed message payload: missing tmdb_id or invalid media_type",
      }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Queue Error",
      expect.stringContaining(
        "Error: Malformed message payload: missing tmdb_id or invalid media_type\nAction: item archived as a non-retryable error.",
      ),
      expect.objectContaining({ queue: "wiki_scan", color: 0xed4245 }),
    );
  });

  it("reports a wiki_scan queue-pop RPC failure once with the underlying database error", async () => {
    routeMocks.queuePopError = "queue database unavailable";

    const response = await processQueue("check");
    const responseBody = await response.json();

    expect(response.status).toBe(500);
    expect(responseBody).toEqual(
      expect.objectContaining({
        statusMessage: "Queue processing failed",
        data: {
          error:
            'RPC pop_media_queue_batch failed for wiki_scan: {"message":"queue database unavailable"}',
        },
      }),
    );
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "pop_media_queue_batch",
      expect.objectContaining({ p_queue_name: "wiki_scan" }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Queue Processor FAILED",
      expect.stringContaining(
        'RPC pop_media_queue_batch failed for wiki_scan: {"message":"queue database unavailable"}',
      ),
      expect.objectContaining({ event: expect.anything() }),
    );
  });

  it("sends exactly one terminal notification for successful extraction", async () => {
    await processQueue("extract");

    expect(routeMocks.extractMediaDubbingCredits).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Queue Item Processed [en-US]",
      expect.stringContaining("Existing overlaps: **2**; mismatched: **1** (existing values kept)"),
      expect.objectContaining({
        queue: "wiki_extract",
        color: 0xfee75c,
        routine: false,
        url: "/movie/42?dub=900",
        link: { label: "Wikipedia", url: "https://en.wikipedia.org/?curid=55" },
      }),
    );
  });

  it("keeps unchanged extractions quiet and links season zero and episode zero", async () => {
    routeMocks.extractMediaDubbingCredits.mockResolvedValue({
      ok: true,
      changes: 0,
      creditsAdded: 0,
      creditsOverlapped: 3,
      creditsMismatched: 0,
    });
    await processQueue("extract", { media_type: "episode", season_number: 0, episode_number: 0 });

    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledExactlyOnceWith(
      "Queue Item Processed [en-US]",
      expect.any(String),
      expect.objectContaining({
        routine: true,
        url: "/show/42/season/0/episode/0",
        tag: "Show S0 E0 · en-US",
      }),
    );
  });

  it("archives ordinary cast candidates with metadata and one terminal notification", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Test movie",
      sectionIndexes: [2],
      sectionCandidates: [{ index: 2, heading: "Distribution", headingKind: "generic_cast" }],
      pageId: 55,
    });
    await processQueue("check", { dubbing_language: undefined });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({
        p_msg_id: 17,
        p_archive_reason: "no_dubbing_evidence",
        p_candidate_sections: [expect.objectContaining({ index: 2 })],
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("delay_media_queue_message", expect.anything());
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Check Archived — No Dubbing",
      expect.stringContaining("no_dubbing_evidence"),
      expect.anything(),
    );
  });

  it.each([
    ["The Uprising French Distribution", "Distribution", "fr"],
    ["The Uprising English Cast", "Cast", "en"],
  ])("archives %s ordinary cast as no dubbing", async (_caseName, heading, wikipediaLanguage) => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "The Uprising",
      sectionIndexes: [2],
      sectionCandidates: [{ index: 2, heading, headingKind: "generic_cast" }],
      pageId: 55,
    });
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: {
        wikitext: "* Character One — Actor One\n* Character Two — Actor Two",
      },
    });

    await processQueue("check", {
      wikipedia_language: wikipediaLanguage,
      dubbing_language: undefined,
    });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({
        p_archive_reason: "no_dubbing_evidence",
        p_candidate_sections: [expect.objectContaining({ index: 2, heading })],
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
  });

  it("keeps bare Reparto as a candidate without extracting ordinary credits", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Test movie",
      sectionIndexes: [9],
      sectionCandidates: [{ index: 9, heading: "Reparto", headingKind: "generic_cast" }],
      pageId: 55,
    });
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "* Actor One\n* Actor Two" },
    });

    await processQueue("check", { dubbing_language: undefined });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({
        p_archive_reason: "no_dubbing_evidence",
        p_candidate_sections: [expect.objectContaining({ heading: "Reparto" })],
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
  });

  it("retries a retryable Wikipedia API failure and sends one red error notification", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: false,
      title: "Test movie",
      error: "Wikipedia API error: 503 Service Unavailable",
      retryable: true,
    });

    await processQueue("check");

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "delay_media_queue_message",
      expect.objectContaining({ p_queue_name: "wiki_scan", p_msg_id: 17 }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.anything(),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Queue Error",
      expect.stringContaining("retry scheduled in 60 seconds"),
      expect.objectContaining({ color: 0xed4245, queue: "wiki_scan" }),
    );
  });

  it("gives up on a request that keeps failing instead of retrying forever", async () => {
    routeMocks.readCt = 10;
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: false,
      title: "Test movie",
      error: "Wikipedia API error: 503 Service Unavailable",
      retryable: true,
    });

    await processQueue("check");

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.objectContaining({
        p_queue_name: "wiki_scan",
        p_msg_id: 17,
        p_error: expect.stringContaining("Gave up after 10 attempts"),
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("delay_media_queue_message", expect.anything());
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Queue Item Failed",
      expect.stringContaining("archived as failed after 10 attempts"),
      expect.objectContaining({ color: 0xed4245 }),
    );
  });

  it("leaves the queue untouched and says why when a required secret is missing", async () => {
    routeMocks.missingConfig = { wiki_scan: ["NUXT_TMDB_API_KEY"], wiki_extract: [] };

    const response = await processQueue("check");

    expect(await response.json()).toEqual(
      expect.objectContaining({
        ok: false,
        processed: 0,
        reason: "missing_config",
        missing: ["NUXT_TMDB_API_KEY"],
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("pop_media_queue_batch", expect.anything());
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("pop_media_queue_message", expect.anything());
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("delay_media_queue_message", expect.anything());
    expect(routeMocks.rpc).not.toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.anything(),
    );
  });

  it("keeps retrying below the attempt cap", async () => {
    routeMocks.readCt = 9;
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: false,
      title: "Test movie",
      error: "Wikipedia API error: 503 Service Unavailable",
      retryable: true,
    });

    await processQueue("check");

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "delay_media_queue_message",
      expect.objectContaining({ p_msg_id: 17 }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.anything(),
    );
  });

  it("defers when terminal outcome archiving fails without a generic archive", async () => {
    routeMocks.archiveWikiCheckError = "terminal archive unavailable";
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Test movie",
      sectionIndexes: [2],
      sectionCandidates: [{ index: 2, heading: "Cast", headingKind: "generic_cast" }],
      pageId: 55,
    });

    const response = await processQueue("check", {
      dubbing_language: undefined,
    });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({
        p_msg_id: 17,
        p_archive_reason: "no_dubbing_evidence",
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.anything(),
    );
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "delay_media_queue_message",
      expect.objectContaining({ p_msg_id: 17 }),
    );
    expect(await response.json()).toEqual(expect.objectContaining({ ok: false }));
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Queue Error",
      expect.stringContaining("retry scheduled in 60 seconds"),
      expect.objectContaining({ queue: "wiki_scan", color: 0xed4245 }),
    );
  });

  it("reports when retry scheduling fails instead of claiming a retry was scheduled", async () => {
    routeMocks.delayMediaQueueError = "queue database unavailable";
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: false,
      title: "Test movie",
      error: "Wikipedia API error: 503 Service Unavailable",
      retryable: true,
    });

    await processQueue("check");

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "delay_media_queue_message",
      expect.objectContaining({
        p_queue_name: "wiki_scan",
        p_msg_id: 17,
        p_delay_seconds: 60,
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.anything(),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Queue Error",
      expect.stringContaining(
        "Retry scheduling error: queue database unavailable\nAction: retry scheduling failed.",
      ),
      expect.objectContaining({ queue: "wiki_scan", color: 0xed4245 }),
    );
    expect(routeMocks.sendDiscordAdminNotification).not.toHaveBeenCalledWith(
      "Wikipedia Queue Error",
      expect.stringContaining("Action: retry scheduled in 60 seconds."),
      expect.anything(),
    );
  });

  it("archives adult content without fetching sections or creating extraction work", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Adult test movie",
      isAdult: true,
      sectionIndexes: [2],
      pageId: 55,
    });

    await processQueue("check");

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({
        p_msg_id: 17,
        p_archive_reason: "adult_content_excluded",
        p_detected_regions: [],
        p_candidate_sections: [],
      }),
    );
    expect(routeMocks.getPageSectionAsWikitext).not.toHaveBeenCalled();
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Check Archived — Adult Content",
      expect.stringContaining("Action: archived — no extraction created."),
      expect.objectContaining({ queue: "wiki_scan" }),
    );
  });

  it.each([
    ["ambiguous", "Japanese dub: Actor Name.", "ambiguous_region"],
    ["unsupported", "Argentine Spanish dubbing cast: Ana Pérez.", "unsupported_region"],
  ] as const)(
    "archives an explicit target with %s-only evidence without extraction",
    async (_caseName, wikitext, reason) => {
      routeMocks.getPageSectionAsWikitext.mockResolvedValue({
        parse: { wikitext },
      });

      await processQueue("check", { dubbing_language: "fr-FR" });

      expect(routeMocks.rpc).toHaveBeenCalledWith(
        "archive_wiki_scan_with_outcome",
        expect.objectContaining({ p_archive_reason: reason }),
      );
      expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
      expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    },
  );

  it("archives and reports an unexpected classifier exception", async () => {
    vi.spyOn(dubbingRegionDetection, "detectDubbingRegionFromWikitext").mockImplementationOnce(
      () => {
        throw new Error("classifier crashed");
      },
    );
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "VF: Jean Dupont" },
    });

    await processQueue("check", { dubbing_language: undefined });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.objectContaining({ p_error: "classifier crashed" }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Queue Error",
      expect.stringContaining("Error: classifier crashed"),
      expect.objectContaining({ color: 0xed4245 }),
    );
  });

  it("keeps an explicit regional heading with a credit-shaped table", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Test movie",
      sectionIndexes: [5],
      sectionCandidates: [
        {
          index: 5,
          heading: "Version française",
          headingKind: "explicit_dubbing",
        },
      ],
      pageId: 55,
    });
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: {
        wikitext: '{| class="wikitable"\n| Character || Actor\n| Hero || Jean Dupont\n|}',
      },
    });

    await processQueue("check", { dubbing_language: undefined });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({
        p_dubbing_language: "fr-FR",
        p_section_indexes: [5],
      }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
  });

  it("does not treat an original voice cast as dubbing evidence", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Test movie",
      sectionIndexes: [6],
      sectionCandidates: [{ index: 6, heading: "Voice cast", headingKind: "explicit_dubbing" }],
      pageId: 55,
    });
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "The original voice cast includes Ana and Luis." },
    });

    await processQueue("check", { dubbing_language: undefined });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({ p_archive_reason: "no_dubbing_evidence" }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
  });

  it("archives an empty candidate result as no_candidate_sections", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Test movie",
      sectionIndexes: [],
      sectionCandidates: [],
      pageId: 55,
      wikipediaUrl: "https://en.wikipedia.org/wiki/Test_movie",
    });

    await processQueue("check", { dubbing_language: undefined });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({ p_archive_reason: "no_candidate_sections" }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Check Archived — No Candidate Sections",
      expect.any(String),
      expect.anything(),
    );
  });

  it("automatically enqueues Digger-style VF credits for fr-FR", async () => {
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "VF : voix française — Jean Dupont" },
    });

    await processQueue("check", {
      dubbing_language: undefined,
      wikipedia_language: "fr",
    });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({
        p_wikipedia_language: "fr",
        p_dubbing_language: "fr-FR",
        p_section_indexes: [2],
      }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
  });

  it("detects Kill Jackie-style inline VF beside the original cast", async () => {
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: {
        wikitext: "Original cast: Actor One as Hero.\nVF : Jean Dupont as Hero.",
      },
    });

    await processQueue("check", {
      dubbing_language: undefined,
      wikipedia_language: "fr",
    });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({
        p_dubbing_language: "fr-FR",
        p_section_indexes: [2],
      }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
  });

  it("enqueues separable VF and VQ sections as independent regional jobs", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Test movie",
      sectionIndexes: [3, 4],
      sectionCandidates: [
        { index: 3, heading: "Distribution", headingKind: "generic_cast" },
        {
          index: 4,
          heading: "Version québécoise",
          headingKind: "explicit_dubbing",
        },
      ],
      pageId: 55,
    });
    routeMocks.getPageSectionAsWikitext.mockImplementation(
      async (pageId: number, index: string) => {
        expect(pageId).toBe(55);
        return {
          parse: {
            wikitext: index === "3" ? "VF : Jean Dupont as Hero." : "VQ : Marie Roy as Hero.",
          },
        };
      },
    );

    await processQueue("check", { dubbing_language: undefined });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({
        p_dubbing_language: "fr-FR",
        p_section_indexes: [3],
      }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({
        p_dubbing_language: "fr-CA",
        p_section_indexes: [4],
      }),
    );
  });

  it("enqueues resolved sections and archives unresolved sections as a partial result", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Test movie",
      sectionIndexes: [3, 7],
      sectionCandidates: [
        { index: 3, heading: "Distribution", headingKind: "generic_cast" },
        { index: 7, heading: "Japanese dub", headingKind: "explicit_dubbing" },
      ],
      pageId: 55,
    });
    routeMocks.getPageSectionAsWikitext.mockImplementation(
      async (_pageId: number, index: string) => ({
        parse: {
          wikitext: index === "3" ? "VF : Jean Dupont as Hero." : "Japanese dub: Actor Name.",
        },
      }),
    );

    await processQueue("check", { dubbing_language: undefined });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({
        p_dubbing_language: "fr-FR",
        p_section_indexes: [3],
      }),
    );
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({
        p_archive_reason: "extraction_enqueued",
        p_archive_details: expect.stringContaining("ambiguous_region"),
      }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Dubbing Partially Resolved",
      expect.stringContaining("ambiguous_region"),
      expect.anything(),
    );
  });

  it("keeps a requested resolved target while archiving separate unresolved evidence", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Test movie",
      sectionIndexes: [3, 7],
      sectionCandidates: [
        {
          index: 3,
          heading: "Version française",
          headingKind: "explicit_dubbing",
        },
        { index: 7, heading: "Japanese dub", headingKind: "explicit_dubbing" },
      ],
      pageId: 55,
    });
    routeMocks.getPageSectionAsWikitext.mockImplementation(
      async (_pageId: number, index: string) => ({
        parse: {
          wikitext: index === "3" ? "VF : Jean Dupont as Hero." : "Japanese dub: Actor Name.",
        },
      }),
    );

    await processQueue("check", { dubbing_language: "fr-FR" });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({
        p_dubbing_language: "fr-FR",
        p_section_indexes: [3],
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({ p_dubbing_language: "fr-CA" }),
    );
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({
        p_archive_reason: "extraction_enqueued",
        p_archive_details: expect.stringContaining("ambiguous_region"),
      }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
  });

  it("sends an operational error notification when extraction enqueue fails", async () => {
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "VF : Jean Dupont as Hero." },
    });
    routeMocks.enqueueMediaExtractError = "database unavailable";

    await processQueue("check", {
      wikipedia_language: "fr",
      dubbing_language: undefined,
    });

    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Queue Error",
      expect.stringContaining("database unavailable"),
      expect.objectContaining({ color: 0xed4245 }),
    );
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "delay_media_queue_message",
      expect.objectContaining({ p_queue_name: "wiki_scan", p_msg_id: 17 }),
    );
    expect(routeMocks.sendDiscordAdminNotification.mock.calls[0]?.[1]).toContain(
      "fr-FR section(s) 2: failed — database unavailable",
    );
  });

  it("archives an existing dubbing project without creating a duplicate extraction", async () => {
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "VF : Jean Dupont as Hero." },
    });
    routeMocks.enqueueMediaExtractError = "Dubbing project already exists for TMDB 42";

    await processQueue("check", {
      wikipedia_language: "fr",
      dubbing_language: undefined,
    });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({
        p_msg_id: 17,
        p_archive_reason: "extraction_enqueued",
        p_archive_details: expect.stringContaining("already_exists"),
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("delay_media_queue_message", expect.anything());
    expect(routeMocks.rpc).not.toHaveBeenCalledWith(
      "archive_media_queue_message_with_error",
      expect.anything(),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Dubbing Detected — fr-FR",
      expect.stringContaining("Dubbing project already exists"),
      expect.objectContaining({ queue: "wiki_scan", color: 0x57f287 }),
    );
    const notification = routeMocks.sendDiscordAdminNotification.mock.calls[0]?.[1];
    expect(notification).toContain("No duplicate extraction was created");
    expect(notification).not.toContain("extraction enqueued");
  });

  it("reports when malformed wiki_scan payload archiving fails", async () => {
    routeMocks.archiveQueueResult.mockReturnValue({
      data: false,
      error: { message: "archive unavailable" },
    });

    await processQueue("check", { media_type: "invalid" });

    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification.mock.calls[0]?.[1]).toContain(
      "Archive error: archive unavailable",
    );
    expect(routeMocks.sendDiscordAdminNotification.mock.calls[0]?.[1]).toContain(
      "archiving failed",
    );
    expect(routeMocks.sendDiscordAdminNotification.mock.calls[0]?.[1]).not.toContain(
      "item archived as a non-retryable error",
    );
  });

  it("reports when a non-retryable Wikipedia failure was not archived", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: false,
      title: "Test movie",
      error: "invalid Wikipedia response",
      retryable: false,
    });
    routeMocks.archiveQueueResult.mockReturnValue({ data: false, error: null });

    const response = await processQueue("check");
    const body = await response.json();

    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(body).toEqual(expect.objectContaining({ ok: false }));
    expect(routeMocks.sendDiscordAdminNotification.mock.calls[0]?.[1]).toContain(
      "archive RPC reported that the item was not archived",
    );
  });

  it.each([
    ["RPC error", "error"],
    ["already finalized", "false"],
  ] as const)(
    "does not error-archive after wiki_scan outcome archival returns %s",
    async (_label, failure) => {
      routeMocks.getPageSectionAsWikitext.mockResolvedValue({
        parse: { wikitext: "Japanese dub: Actor Name." },
      });
      if (failure === "error") routeMocks.archiveWikiCheckError = "archive unavailable";
      else
        routeMocks.archiveWikiCheckResult.mockReturnValue({
          data: false,
          error: null,
        });

      const response = await processQueue("check", {
        dubbing_language: undefined,
      });
      const body = await response.json();

      expect(routeMocks.rpc).not.toHaveBeenCalledWith(
        "archive_media_queue_message_with_error",
        expect.anything(),
      );
      expect(body).toEqual(expect.objectContaining({ ok: false }));
      if (failure === "error") {
        expect(routeMocks.rpc).toHaveBeenCalledWith(
          "delay_media_queue_message",
          expect.objectContaining({ p_msg_id: 17 }),
        );
      }
    },
  );

  it("refreshes once for a stale candidate in a mixed candidate set and does not enqueue partial evidence", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Test movie",
      sectionCandidates: [
        { index: 2, heading: "French dub", headingKind: "explicit_dubbing" },
        { index: 3, heading: "Japanese dub", headingKind: "explicit_dubbing" },
      ],
      pageId: 55,
    });
    routeMocks.getPageSections.mockResolvedValue({
      parse: {
        sections: [
          { index: 2, line: "French dub" },
          { index: 3, line: "Japanese dub" },
        ],
      },
    });
    routeMocks.getPageSectionAsWikitext.mockImplementation(async (_pageId: number, index: string) =>
      index === "2" ? { parse: { wikitext: "VF : Jean Dupont." } } : {},
    );

    const response = await processQueue("check");
    const body = await response.json();

    expect(routeMocks.getPageSections).toHaveBeenCalledWith(55, "en");
    expect(routeMocks.getPageSectionAsWikitext).toHaveBeenCalledTimes(3);
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "delay_media_queue_message",
      expect.objectContaining({ p_msg_id: 17 }),
    );
    expect(body).toEqual(expect.objectContaining({ ok: false }));
  });

  it("extracts only the explicitly requested region when the page has multiple versions", async () => {
    routeMocks.checkMediaDubbingSections.mockResolvedValue({
      ok: true,
      title: "Test movie",
      sectionIndexes: [3, 4],
      sectionCandidates: [
        { index: 3, heading: "Distribution", headingKind: "generic_cast" },
        {
          index: 4,
          heading: "Version québécoise",
          headingKind: "explicit_dubbing",
        },
      ],
      pageId: 55,
    });
    routeMocks.getPageSectionAsWikitext.mockImplementation(
      async (_pageId: number, index: string) => ({
        parse: {
          wikitext: index === "3" ? "VF : Jean Dupont as Hero." : "VQ : Marie Roy as Hero.",
        },
      }),
    );

    await processQueue("check", { dubbing_language: "fr-FR" });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({
        p_dubbing_language: "fr-FR",
        p_section_indexes: [3],
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith(
      "enqueue_media_extract",
      expect.objectContaining({ p_dubbing_language: "fr-CA" }),
    );
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite an explicit region when evidence points elsewhere", async () => {
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "VQ : voix québécoise — Marie Roy" },
    });

    await processQueue("check", { dubbing_language: "fr-FR" });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({
        p_msg_id: 17,
        p_archive_reason: "target_conflict",
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      expect.stringContaining("Wikipedia Check Archived — Target Conflict"),
      expect.any(String),
      expect.anything(),
    );
    const notification = routeMocks.sendDiscordAdminNotification.mock.calls[0]?.[1];
    expect(notification).toContain("Requested: fr-FR");
    expect(notification).toContain("Detected:\n- fr-CA → section #2");
  });

  it("archives dubbing evidence with an unknown market as ambiguous", async () => {
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "Japanese dub: Actor Name." },
    });

    await processQueue("check", { dubbing_language: undefined });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({
        p_msg_id: 17,
        p_archive_reason: "ambiguous_region",
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      expect.stringContaining("Wikipedia Check Archived — Ambiguous Region"),
      expect.any(String),
      expect.anything(),
    );
  });

  it("archives a known unsupported market with its unsupported reason", async () => {
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "Argentine Spanish dubbing cast: Ana Pérez." },
    });

    await processQueue("check", { dubbing_language: undefined });

    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "archive_wiki_scan_with_outcome",
      expect.objectContaining({
        p_archive_reason: "unsupported_region",
        p_archive_details: expect.stringContaining("Argentine Spanish"),
      }),
    );
    expect(routeMocks.rpc).not.toHaveBeenCalledWith("enqueue_media_extract", expect.anything());
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledWith(
      "Wikipedia Check Archived — Unsupported Region",
      expect.stringContaining("unsupported_region"),
      expect.anything(),
    );
  });

  it.each([
    ["missing", {}],
    ["malformed", { requested_by: "not-a-uuid" }],
  ] as const)("does not invent a requester when the field is %s", async (_caseName, payload) => {
    routeMocks.getPageSectionAsWikitext.mockResolvedValue({
      parse: { wikitext: "VF : Jean Dupont as Hero." },
    });
    await processQueue("check", { ...payload, dubbing_language: undefined });

    const enqueue = routeMocks.rpc.mock.calls.find(([name]) => name === "enqueue_media_extract");
    expect(enqueue).toBeDefined();
    expect(enqueue?.[1]).not.toHaveProperty("p_requested_by");
    expect(routeMocks.sendDiscordAdminNotification).toHaveBeenCalledTimes(1);
  });
});
