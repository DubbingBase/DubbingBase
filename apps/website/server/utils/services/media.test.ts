import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TMDBClient } from "../api/tmdb";
import { TVDBClient } from "../api/tvdb";
import { MediaService } from "./media";

const serviceMocks = vi.hoisted(() => ({
  useSupabaseAdmin: vi.fn(),
}));

vi.mock("../db/client", () => ({
  useSupabaseAdmin: serviceMocks.useSupabaseAdmin,
}));

// Embedded media of a dubbing project, as returned by the `media:media_id(...)` select.
function projectFor(kind: "movie" | "tv", externalId: number) {
  return {
    media: {
      id: externalId,
      kind,
      content_id: externalId,
    },
  };
}

type VoiceActorWorkFixture = {
  id: number;
  actor_id: number | null;
  performance: string;
  character_name: string | null;
  note: string | null;
  dubbing_projects: ReturnType<typeof projectFor>;
};

const duplicateMovieWorks: VoiceActorWorkFixture[] = [
  {
    id: 101,
    actor_id: 42,
    performance: "First role",
    character_name: null,
    note: null,
    dubbing_projects: projectFor("movie", 900),
  },
  {
    id: 102,
    actor_id: 42,
    performance: "Second role",
    character_name: null,
    note: null,
    dubbing_projects: projectFor("movie", 900),
  },
];

function createSupabaseMock(
  work: VoiceActorWorkFixture[] = duplicateMovieWorks,
  overrides: { tmdb_id?: number | null } = {},
) {
  const voiceActor = {
    id: 71,
    firstname: "",
    lastname: "",
    tmdb_id: overrides.tmdb_id ?? null,
    profile_picture: null,
    work,
  };
  const builder = {
    select() {
      return builder;
    },
    eq() {
      return builder;
    },
    single: async () => ({ data: voiceActor, error: null }),
  };

  return { from: vi.fn(() => builder) };
}

describe("MediaService voice actor media indexing", () => {
  beforeEach(() => {
    vi.stubGlobal("useRuntimeConfig", () => ({ tmdbApiKey: "test-key" }));
    serviceMocks.useSupabaseAdmin.mockReturnValue(createSupabaseMock());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns not found only when the voice actor row is absent", async () => {
    const queryResult = (error: { code: string } | null) => ({
      from: () => ({
        select: () => ({
          eq: () => ({ single: async () => ({ data: null, error }) }),
        }),
      }),
    });
    serviceMocks.useSupabaseAdmin.mockReturnValue(queryResult({ code: "PGRST116" }));
    await expect(
      new MediaService(new TMDBClient()).getVoiceActorWithWorkAndMedia(71),
    ).rejects.toMatchObject({ statusCode: 404 });

    serviceMocks.useSupabaseAdmin.mockReturnValue(queryResult({ code: "08006" }));
    await expect(
      new MediaService(new TMDBClient()).getVoiceActorWithWorkAndMedia(71),
    ).rejects.toMatchObject({ statusCode: 500 });
  });

  it("reuses each media cast index and preserves the first matching TMDB credit", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            id: 900,
            credits: {
              cast: [
                {
                  id: 42,
                  name: "First match",
                  character: "One",
                  profile_path: "/first.jpg",
                },
                {
                  id: 42,
                  name: "Duplicate match",
                  character: "Two",
                  profile_path: "/second.jpg",
                },
              ],
            },
          }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const service = new MediaService(new TMDBClient());
    const result = await service.getVoiceActorWithWorkAndMedia(71);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.enhancedWorks.map((work) => work.data.actor)).toEqual([
      {
        id: 42,
        name: "First match",
        character: "One",
        profile_picture: "/first.jpg",
      },
      {
        id: 42,
        name: "First match",
        character: "One",
        profile_picture: "/first.jpg",
      },
    ]);
    // The public payload keeps the provider reference on each work's project and does not expose the media embed.
    expect(result.voiceActor.work.length).toBeGreaterThan(0);
    for (const work of result.voiceActor.work) {
      expect(work.dubbing_projects).toEqual(
        expect.objectContaining({
          content_type: expect.any(String),
          content_id: expect.any(Number),
        }),
      );
      expect(work.dubbing_projects).not.toHaveProperty("media");
    }
  });

  it("omits regular credits when loading show details", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(new URL(String(input)));
        return new Response(JSON.stringify({ id: 88 }));
      }),
    );

    const service = new MediaService(new TMDBClient());
    const result = await service.getMediaWithVoiceActors("tv", 88);

    expect(urls).toHaveLength(1);
    expect(urls[0]?.searchParams.get("append_to_response")).toBe("external_ids");
    expect(result.media.credits).toEqual({});
  });

  it("keeps regular credits for movie cast pages", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(new URL(String(input)));
        return new Response(
          JSON.stringify({
            id: 89,
            credits: {
              cast: [{ id: 1 }],
              crew: [{ id: 3, name: "Crew member" }],
            },
          }),
        );
      }),
    );

    const service = new MediaService(new TMDBClient());
    const result = await service.getMediaWithVoiceActors("movie", 89);

    expect(urls[0]?.searchParams.get("append_to_response")).toBe("credits,external_ids");
    expect(result.media.credits).toHaveProperty("crew", [{ id: 3, name: "Crew member" }]);
  });

  it("omits unused movie crew from compact media page responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              id: 89,
              credits: {
                cast: [{ id: 1, character: "Role" }],
                crew: [{ id: 3, name: "Crew member" }],
              },
            }),
          ),
      ),
    );

    const result = await new MediaService(new TMDBClient()).getMediaWithVoiceActors("movie", 89, {
      includeCreditsCrew: false,
    });

    expect(result.media.credits).toEqual({
      cast: [{ id: 1, character: "Role", profile_path: undefined }],
    });
  });

  it("projects movie media-page cast to fields used by the page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              id: 89,
              credits: {
                cast: [
                  {
                    id: 1,
                    name: "Actor",
                    profile_path: "/actor.jpg",
                    character: "Role",
                    credit_id: "unused-credit",
                    popularity: 12,
                  },
                ],
                crew: [{ id: 3, name: "Unused crew" }],
              },
            }),
          ),
      ),
    );

    const result = await new MediaService(new TMDBClient()).getMediaWithVoiceActors("movie", 89, {
      includeCreditsCrew: false,
      projection: "media-page",
    });

    expect(result.media.credits).toEqual({
      cast: [
        {
          id: 1,
          name: "Actor",
          profile_path: "/actor.jpg",
          character: "Role",
        },
      ],
    });
  });

  it("skips unused appended data for season media pages", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(new URL(String(input)));
        return new Response(JSON.stringify({ id: 90, season_number: 1, episodes: [] }));
      }),
    );

    const service = new MediaService(new TMDBClient());
    const result = await service.getMediaWithVoiceActorsExtended("season", 90, 1, undefined, {
      includeCredits: false,
    });

    expect(urls).toHaveLength(1);
    expect(urls[0]?.searchParams.has("append_to_response")).toBe(false);
    expect(result.media?.credits).toEqual({});
  });

  it("keeps appended season data for the default full response", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(new URL(String(input)));
        return new Response(JSON.stringify({ id: 91, season_number: 1, credits: { cast: [] } }));
      }),
    );

    const service = new MediaService(new TMDBClient());
    await service.getMediaWithVoiceActorsExtended("season", 91, 1);

    expect(urls[0]?.searchParams.get("append_to_response")).toBe("credits,external_ids");
  });

  it("omits unused episode fields before media processing for page projections", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(new URL(String(input)));
        return new Response(
          JSON.stringify({
            id: 92,
            external_ids: { imdb_id: "tt123" },
            guest_stars: [{ id: 7, character: "Guest", profile_path: "/guest.jpg" }],
            credits: {
              cast: [
                {
                  id: 8,
                  name: "Lead actor",
                  character: "Lead",
                  profile_path: "/lead.jpg",
                  credit_id: "unused-credit",
                  popularity: 17,
                  roles: [
                    {
                      character: "Lead",
                      episode_count: 2,
                      credit_id: "unused-role",
                    },
                  ],
                },
              ],
              crew: [{ id: 9, job: "Director" }],
            },
          }),
        );
      }),
    );

    const service = new MediaService(new TMDBClient());
    const result = await service.getMediaWithVoiceActorsExtended("episode", 92, 1, 2, {
      projection: "media-page",
    });

    expect(urls[0]?.searchParams.get("append_to_response")).toBe("credits");
    expect(result.media).not.toHaveProperty("external_ids");
    expect(result.media?.guest_stars).toEqual([]);
    expect(result.media?.credits).not.toHaveProperty("crew");
    expect(result.media?.credits.cast).toEqual([
      {
        id: 8,
        name: "Lead actor",
        character: "Lead",
        profile_path: "/lead.jpg",
        roles: [{ character: "Lead", episode_count: 2 }],
      },
    ]);
  });

  it("preserves unused episode fields in the default full response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              id: 93,
              external_ids: { imdb_id: "tt456" },
              guest_stars: [{ id: 7, character: "Guest", profile_path: "/guest.jpg" }],
              credits: {
                cast: [
                  {
                    id: 8,
                    character: "Lead",
                    profile_path: "/lead.jpg",
                    credit_id: "full-credit",
                  },
                ],
                crew: [{ id: 9, job: "Director" }],
              },
            }),
          ),
      ),
    );

    const service = new MediaService(new TMDBClient());
    const result = await service.getMediaWithVoiceActorsExtended("episode", 93, 1, 2);

    expect(result.media).toHaveProperty("external_ids.imdb_id", "tt456");
    expect(result.media?.guest_stars).toHaveLength(1);
    expect(result.media?.credits.crew).toHaveLength(1);
    expect(result.media?.credits.cast).toMatchObject([{ credit_id: "full-credit" }]);
  });

  it("skips loading and transforming a movie collection for compact media pages", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            id: 89,
            belongs_to_collection: { id: 900 },
            credits: { cast: [] },
          }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const service = new MediaService(new TMDBClient());
    const result = await service.getMediaWithVoiceActors("movie", 89, {
      includeCollection: false,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.collection).toBeNull();
  });

  it("keeps cast indexes separate for movie and TV works with the same TMDB id", async () => {
    const works: VoiceActorWorkFixture[] = [
      {
        id: 201,
        actor_id: 42,
        performance: "Movie role",
        character_name: null,
        note: null,
        dubbing_projects: projectFor("movie", 900),
      },
      {
        id: 202,
        actor_id: 42,
        performance: "TV role",
        character_name: null,
        note: null,
        dubbing_projects: projectFor("tv", 900),
      },
    ];
    serviceMocks.useSupabaseAdmin.mockReturnValue(createSupabaseMock(works));
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        urls.push(url);
        const mediaType = url.pathname.split("/")[2];
        return new Response(
          JSON.stringify({
            id: 900,
            credits: {
              cast: [
                {
                  id: 42,
                  name: mediaType === "movie" ? "Movie actor" : "TV actor",
                  character: "Character",
                  profile_path: null,
                },
              ],
            },
          }),
        );
      }),
    );

    const result = await new MediaService(new TMDBClient()).getVoiceActorWithWorkAndMedia(71);

    expect(urls.map((url) => url.pathname)).toEqual(["/3/movie/900", "/3/tv/900"]);
    expect(result.enhancedWorks.map((work) => work.data.actor.name)).toEqual([
      "Movie actor",
      "TV actor",
    ]);
  });

  it("handles absent or malformed TMDB credits without inventing cast matches", async () => {
    const malformedCredits: unknown[] = [
      {},
      { credits: null },
      { credits: { cast: "not-a-cast-array" } },
      {
        credits: {
          cast: [{ id: "42", name: "String id", profile_path: null }],
        },
      },
    ];

    for (const [index, media] of malformedCredits.entries()) {
      const work: VoiceActorWorkFixture = {
        id: 300 + index,
        actor_id: 42,
        performance: "Role",
        character_name: null,
        note: null,
        dubbing_projects: projectFor("movie", 900 + index),
      };
      serviceMocks.useSupabaseAdmin.mockReturnValue(createSupabaseMock([work]));
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(JSON.stringify(media))),
      );

      const result = await new MediaService(new TMDBClient()).getVoiceActorWithWorkAndMedia(71);

      expect(result.enhancedWorks[0]?.data.actor).toMatchObject({
        id: 42,
        name: "",
        character: "",
      });
    }
  });

  it("picks the backdrop of the most popular dubbed media even when tmdb_id is set", async () => {
    const works: VoiceActorWorkFixture[] = [
      {
        id: 1,
        actor_id: 42,
        performance: "dialogues",
        character_name: "Minor",
        note: null,
        dubbing_projects: projectFor("movie", 100),
      },
      {
        id: 2,
        actor_id: 42,
        performance: "dialogues",
        character_name: "Lead",
        note: null,
        dubbing_projects: projectFor("movie", 200),
      },
    ];
    serviceMocks.useSupabaseAdmin.mockReturnValue(createSupabaseMock(works, { tmdb_id: 99999 }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("/movie/100")) {
          return new Response(
            JSON.stringify({
              id: 100,
              title: "Less Popular",
              popularity: 10,
              vote_count: 120,
              backdrop_path: "/less-popular.jpg",
              credits: { cast: [] },
            }),
          );
        }
        return new Response(
          JSON.stringify({
            id: 200,
            title: "Most Popular",
            popularity: 250,
            vote_count: 15400,
            backdrop_path: "/most-popular.jpg",
            credits: { cast: [] },
          }),
        );
      }),
    );

    const result = await new MediaService(new TMDBClient()).getVoiceActorWithWorkAndMedia(71);

    expect(result.backdropPath).toBe("/most-popular.jpg");
    expect(result.enhancedWorks.map((work) => work.media.vote_count)).toEqual([120, 15400]);
  });
});

describe("MediaService TVDB cast", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps cast roles with missing portraits or performer metadata", async () => {
    vi.stubGlobal("useRuntimeConfig", () => ({ tmdbApiKey: "test-key", tvdbApiKey: "test-key" }));
    vi.spyOn(TVDBClient.prototype, "getSeriesById").mockResolvedValue({
      data: {
        characters: [
          { id: 1, name: "Rick Sanchez", image: "", personName: " Ian Cardoni ", peopleId: 7 },
          { id: 2, name: "Morty Smith", image: null, personName: "Harry Belden" },
          { id: 3, name: "Beth Smith", personName: 123 },
        ],
      },
    });

    const service = new MediaService(new TMDBClient());
    const { characters } = await service.getCharacterProfilePictures("tv", 91060625, async () => ({
      external_ids: { tvdb_id: 275274 },
    }));

    expect(characters.map(({ id, image, performer }) => [id, image, performer])).toEqual([
      [1, "", "Ian Cardoni"],
      [2, "", "Harry Belden"],
      [3, "", undefined],
    ]);
  });
});
