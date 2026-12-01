import { createApp, createError, defineEventHandler, getQuery, toWebHandler } from "h3";
import { effectScope, isReactive, ref } from "vue";
import { prepareActorSsrData } from "../../src/utils/actor-ssr-data";
import {
  useActorData,
  filterDetailCollectionItems,
  formatGameDetailCastCards,
  formatMediaWorkCastCards,
  paginateDetailCollection,
  resolveDetailCollectionProject,
  selectDetailCollectionProject,
  type ActorDataPayload,
  type PaginatedResponse,
} from "@app/shared-logic";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getMediaPageDubbingProjects } from "../utils/db/queries";

vi.mock("../utils/db/queries", () => ({
  getMediaPageDubbingProjects: vi.fn(),
}));

let handler: typeof import("../api/detail-collections.get").default;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getQuery", getQuery);
  handler = (await import("../api/detail-collections.get")).default;
});

afterAll(() => vi.unstubAllGlobals());

async function requestCollection(
  query: URLSearchParams,
  fetchData: (path: string) => Promise<Record<string, unknown>>,
): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => {
      Object.defineProperty(event, "$fetch", { value: fetchData });
      return handler(event);
    }),
  );

  return await toWebHandler(app)(new Request(`http://localhost/?${query.toString()}`));
}

const actorPayload: ActorDataPayload = {
  actor: {
    id: 42,
    name: "Sample Actor",
    biography: "",
    birthday: null,
    deathday: null,
    place_of_birth: null,
    profile_path: null,
    known_for_department: "Acting",
    credits: {
      cast: [
        {
          id: 1,
          title: "Guide",
          character: "Lead",
          poster_path: null,
          media_type: "movie",
        },
        {
          id: 2,
          title: "Other Work",
          name: "Guide Original",
          character: "Jane Doe",
          poster_path: null,
          media_type: "tv",
        },
        {
          id: 3,
          title: "Guide Returns",
          character: "Support",
          poster_path: null,
          media_type: "movie",
        },
      ],
    },
    voice_roles: [
      {
        id: 101,
        performance: "Lead",
        voice_actors: [
          {
            id: 10,
            firstname: "Jane",
            lastname: "Doe",
            profile_picture: null,
          },
        ],
        mediaDetails: {
          id: 1,
          title: "Guide",
          original_title: "Guide",
          poster_path: null,
          release_date: "2000-01-01",
          media_type: "movie",
          overview: "",
        },
        dubbing_projects: { language: "fr-FR" },
      },
      {
        id: 102,
        performance: "Lead",
        voice_actors: [
          {
            id: 10,
            firstname: "Jane",
            lastname: "Doe",
            profile_picture: null,
          },
        ],
        mediaDetails: {
          id: 2,
          title: "Other Work",
          original_title: "Other Work",
          poster_path: null,
          release_date: "2001-01-01",
          media_type: "tv",
          overview: "",
        },
        dubbing_projects: { language: "en-US" },
      },
      {
        id: 103,
        performance: "Support",
        voice_actors: [
          {
            id: 11,
            firstname: "John",
            lastname: "Smith",
            profile_picture: null,
          },
        ],
        mediaDetails: {
          id: 3,
          title: "Guide Returns",
          original_title: "Guide Returns",
          poster_path: null,
          release_date: "2002-01-01",
          media_type: "movie",
          overview: "",
        },
        dubbing_projects: { language: "fr-FR" },
      },
    ],
  },
  voiceRoles: [],
};
actorPayload.voiceRoles = actorPayload.actor?.voice_roles || [];

describe("actor filmography pagination", () => {
  it("keeps SSR snapshots plain without changing serialized data or browser reactivity", () => {
    const payload = structuredClone(actorPayload);
    const serialized = JSON.stringify(payload);
    prepareActorSsrData(payload);
    const scope = effectScope();
    const data = scope.run(() => ({
      server: useActorData(payload),
      client: useActorData(structuredClone(payload)),
    }));
    if (!data) throw new Error("Actor data scope was not created");

    try {
      expect(isReactive(data.server.actor.value)).toBe(false);
      expect(isReactive(data.server.voiceRoles.value)).toBe(false);
      expect(isReactive(data.client.actor.value)).toBe(true);
      expect(isReactive(data.client.voiceRoles.value)).toBe(true);
      expect(payload.voiceRoles[0]?.voice_actors[0]).toBe(payload.voiceRoles[1]?.voice_actors[0]);
      expect(data.server.enhancedFilmography.value).toEqual(data.client.enhancedFilmography.value);
      expect(data.server.filteredUniqueVoiceActorsByLanguage.value).toEqual(
        data.client.filteredUniqueVoiceActorsByLanguage.value,
      );
      expect(JSON.stringify(payload)).toBe(serialized);

      data.client.searchQuery.value = "Support";
      expect(data.client.enhancedFilmography.value.map((credit) => credit.id)).toEqual([3]);
      data.client.searchQuery.value = "";
      data.client.selectedLanguage.value = "en-US";
      expect(
        data.client.filteredUniqueVoiceActorsByLanguage.value.map((actor) => actor.id),
      ).toEqual([10]);
    } finally {
      scope.stop();
    }

    expect(() => prepareActorSsrData(null)).not.toThrow();
    expect(() => prepareActorSsrData(undefined)).not.toThrow();
    expect(() => prepareActorSsrData({ voiceRoles: [] })).not.toThrow();
  });

  it("enriches the selected page after full-collection filtering", () => {
    const scope = effectScope();
    const pagination = ref({ page: 3, pageSize: 1 });
    const data = scope.run(() => ({
      full: useActorData(actorPayload),
      paged: useActorData(actorPayload, { filmographyPagination: pagination }),
    }));
    if (!data) throw new Error("Actor data scope was not created");

    try {
      expect(data.full.enhancedFilmography.value).toHaveLength(3);
      expect(data.paged.filteredCredits.value).toHaveLength(3);
      expect(data.paged.enhancedFilmography.value).toEqual(
        data.full.enhancedFilmography.value.slice(2, 3),
      );
      expect(data.paged.availableLanguages.value).toEqual(data.full.availableLanguages.value);
      expect(data.paged.filteredUniqueVoiceActorsByLanguage.value).toEqual(
        data.full.filteredUniqueVoiceActorsByLanguage.value,
      );

      pagination.value = { page: 2, pageSize: 1 };
      data.full.selectedLanguage.value = "en-US";
      data.paged.selectedLanguage.value = "en-US";
      expect(data.paged.enhancedFilmography.value).toEqual(
        data.full.enhancedFilmography.value.slice(1, 2),
      );
      expect(
        data.paged.enhancedFilmography.value[0]?.voice_actors.map((actor) => actor.id),
      ).toEqual([10]);

      pagination.value = { page: 1, pageSize: 1 };
      data.full.searchQuery.value = " Support ";
      data.paged.searchQuery.value = " Support ";
      expect(data.paged.filteredCredits.value.map((credit) => credit.id)).toEqual([3]);
      expect(data.paged.enhancedFilmography.value).toEqual(data.full.enhancedFilmography.value);
      expect(data.paged.enhancedFilmography.value[0]?.id).toBe(3);

      data.paged.searchQuery.value = "missing title";
      expect(data.paged.filteredCredits.value).toHaveLength(0);
      expect(data.paged.enhancedFilmography.value).toHaveLength(0);
      expect(actorPayload.actor?.credits.cast).toHaveLength(3);
    } finally {
      scope.stop();
    }
  });
});

describe("resolveDetailCollectionProject", () => {
  it("falls back to the displayed project when the query ID is stale", () => {
    const projects = [{ id: 11 }, { id: 12 }];

    expect(resolveDetailCollectionProject(projects, "999")?.id).toBe(11);
  });

  it("falls back to the first eligible project when the query ID was filtered out", () => {
    const projects = [
      { id: 11, works: [{ id: 101, voice_actor: { id: 1, firstname: "A" } }] },
      { id: 12, works: [{ id: 102, voice_actor: null }] },
    ].filter((project) => project.works.some((work) => work.voice_actor));
    const selectedProject = resolveDetailCollectionProject(projects, "12");

    expect(selectedProject?.id).toBe(11);
    expect(formatMediaWorkCastCards(selectedProject)).toMatchObject([
      { work_id: 101, firstname: "A" },
    ]);
  });
});

describe("GET /api/detail-collections", () => {
  it("keeps generic pagination for other collection types", async () => {
    const projects = Array.from({ length: 13 }, (_, index) => ({
      id: index + 1,
      title: `Project ${index + 1}`,
    }));
    const fetchData = async () => ({ dubbedProjects: projects });
    const response = await requestCollection(
      new URLSearchParams({
        collection: "studio-projects",
        id: "studio-1",
        page: "1",
        pageSize: "12",
      }),
      fetchData,
    );
    const body: PaginatedResponse<{ id: number; title: string }> = await response.json();

    expect(body.data).toHaveLength(12);
    expect(body.pagination).toMatchObject({
      page: 1,
      pageSize: 12,
      totalItems: 13,
      totalPages: 2,
    });
  });

  it.each(["audiobook", "podcast", "advertisement", "toy"])(
    "keeps %s cast projections identical for project selection, search, and pagination",
    async (type) => {
      const projects: Awaited<ReturnType<typeof getMediaPageDubbingProjects>> = [
        {
          id: 1,
          language: "fr-FR",
          studio_data: null,
          crew: [],
          works: [
            {
              id: 101,
              actor_id: 10,
              character_name: "Mika",
              performance: null,
              note: null,
              voice_actor: { id: 10, firstname: "Mika", lastname: "Sato" },
            },
          ],
        },
        {
          id: 2,
          language: "fr-FR",
          studio_data: null,
          crew: [],
          works: [
            {
              id: 201,
              actor_id: 11,
              character_name: "Hana",
              performance: null,
              note: null,
              voice_actor: { id: 11, firstname: "Mika", lastname: "Sato" },
            },
            {
              id: 202,
              actor_id: 12,
              character_name: "Mika's Echo",
              performance: null,
              note: null,
              voice_actor: { id: 12, firstname: "Kei", lastname: "Ito" },
            },
            {
              id: 203,
              actor_id: 13,
              character_name: "Other",
              performance: null,
              note: null,
              voice_actor: { id: 13, firstname: "Ren", lastname: "Aki" },
            },
          ],
        },
      ];
      const project = selectDetailCollectionProject(projects, "2");
      const expected = paginateDetailCollection(
        filterDetailCollectionItems(formatMediaWorkCastCards(project), "Mika"),
        2,
        1,
      );
      const paths: string[] = [];
      vi.mocked(getMediaPageDubbingProjects).mockImplementation(async (_id, _type, projectId) =>
        projects.filter((candidate) => candidate.id === projectId),
      );
      const response = await requestCollection(
        new URLSearchParams({
          collection: "media-cast",
          type,
          id: "77",
          projectId: "2",
          query: "Mika",
          page: "2",
          pageSize: "1",
        }),
        async (path) => {
          paths.push(path);
          return { dubbingProjects: projects };
        },
      );
      const body: PaginatedResponse<{ work_id: number }> = await response.json();

      expect(paths).toEqual([]);
      expect(getMediaPageDubbingProjects).toHaveBeenCalledWith(77, type, 2);
      expect(body.pagination).toMatchObject({
        page: 2,
        pageSize: 1,
        totalItems: 2,
        totalPages: 2,
      });
      expect(body.data).toEqual(expected);
      expect(body.data[0]?.work_id).toBe(202);
    },
  );

  it("keeps game cast projections identical across character matching and unmatched works", async () => {
    const characters = [
      { id: 1, name: "Cedar" },
      { id: 2, name: "Orchid" },
    ];
    const projects = [
      {
        id: 7,
        works: [
          {
            id: 301,
            actor_id: 1,
            character_name: "Cedar",
            voice_actor: { id: 10, firstname: "Rin", lastname: "Mori" },
          },
          {
            id: 302,
            actor_id: 2,
            character_name: "Orchid",
            voice_actor: { id: 11, firstname: "Yui", lastname: "Abe" },
          },
          {
            id: 303,
            actor_id: 99,
            character_name: "Rin's Shadow",
            voice_actor: { id: 12, firstname: "Nao", lastname: "Ito" },
          },
        ],
      },
    ];
    const project = selectDetailCollectionProject(projects, 7);
    const expected = paginateDetailCollection(
      filterDetailCollectionItems(formatGameDetailCastCards(characters, project), "Rin"),
      2,
      1,
    );
    const paths: string[] = [];
    const response = await requestCollection(
      new URLSearchParams({
        collection: "media-cast",
        type: "game",
        id: "88",
        projectId: "7",
        query: "Rin",
        page: "2",
        pageSize: "1",
      }),
      async (path) => {
        paths.push(path);
        return { characters, dubbingProjects: projects };
      },
    );
    const body: PaginatedResponse<{ id: string; name: string }> = await response.json();

    expect(paths).toEqual(["/api/game/88"]);
    expect(body.pagination.totalItems).toBe(2);
    expect(body.data).toEqual(expected);
    expect(body.data[0]?.name).toBe("Rin's Shadow");
  });

  it("keeps game cast work order across provider-id and fallback-id matches", () => {
    const name = "Cedar";
    const fallbackCharacterId =
      Math.abs(name.split("").reduce((hash, value) => (hash * 31 + value.charCodeAt(0)) | 0, 0)) +
      8_000_000_000;
    const cards = formatGameDetailCastCards([{ id: 1, name }], {
      works: [
        { id: 301, actor_id: 1 },
        { id: 302, actor_id: 9_000_000_001 },
        { id: 303, actor_id: fallbackCharacterId },
        { id: 304, actor_id: 99, character_name: "Unmatched" },
      ],
    });

    expect(cards.map(({ id, work_id }) => ({ id, work_id }))).toEqual([
      { id: "1-301", work_id: 301 },
      { id: "1-302", work_id: 302 },
      { id: "1-303", work_id: 303 },
      { id: "work-304", work_id: 304 },
    ]);
  });

  it("orders an unranked game cast by voiced, then alphabetically", () => {
    const voiceActor = { id: 5, firstname: "A", lastname: "B" };
    const cards = formatGameDetailCastCards(
      [
        { id: 1, name: "Alice" },
        { id: 2, name: "Bob" },
        { id: 3, name: "Cara" },
        { id: 4, name: "Dan" },
      ],
      {
        works: [
          { id: 1, actor_id: 3, voice_actor: voiceActor },
          { id: 2, actor_id: 4, voice_actor: voiceActor },
          { id: 3, actor_id: 99, character_name: "Zed", voice_actor: voiceActor },
          // A voiced credit that matches no catalog character still sorts by name.
          { id: 4, actor_id: 98, character_name: "Aaron", voice_actor: voiceActor },
        ],
      },
    );

    expect(cards.map(({ name }) => name)).toEqual(["Aaron", "Cara", "Dan", "Zed", "Alice", "Bob"]);
  });

  it("prefers the credit's character name over the linked IGDB name, keeping the IGDB image", () => {
    const childId = "11111111-1111-4111-8111-111111111111";
    const adultId = "22222222-2222-4222-8222-222222222222";
    const peterId = "33333333-3333-4333-8333-333333333333";
    const mugShot = { image_id: "ciri" };
    const cards = formatGameDetailCastCards(
      [
        {
          id: 4889,
          name: "Ciri",
          game_character_id: childId,
          igdb_character_id: 4889,
          local_name: "Ciri (child)",
          mug_shot: mugShot,
        },
        {
          id: 4889,
          name: "Ciri",
          game_character_id: adultId,
          igdb_character_id: 4889,
          local_name: "Ciri",
          mug_shot: mugShot,
        },
        {
          id: 50,
          name: "Spider-Man",
          game_character_id: peterId,
          igdb_character_id: 50,
          local_name: "Spider-Man",
        },
        {
          id: 51,
          name: "Miles Morales",
          game_character_id: null,
          igdb_character_id: 51,
          local_name: null,
        },
      ],
      {
        works: [
          { id: 75407, game_character_id: childId, character_name: "Ciri (child)" },
          { id: 75110, game_character_id: adultId, character_name: "Ciri" },
          { id: 601, game_character_id: peterId, character_name: "Peter Parker" },
          { id: 602, actor_id: 51, character_name: "  " },
        ],
      },
    );

    const byWork = new Map(cards.map((card) => [card.work_id, card]));
    expect(byWork.get(75407)?.name).toBe("Ciri (child)");
    expect(byWork.get(75407)?.mug_shot).toEqual(mugShot);
    expect(byWork.get(75110)?.name).toBe("Ciri");
    expect(byWork.get(601)?.name).toBe("Peter Parker");
    expect(byWork.get(602)?.name).toBe("Miles Morales");
  });

  it("falls back to the local game character name before the IGDB name without a credit", () => {
    const cards = formatGameDetailCastCards(
      [
        {
          id: 4889,
          name: "Ciri",
          game_character_id: "11111111-1111-4111-8111-111111111111",
          igdb_character_id: 4889,
          local_name: "Ciri (child)",
        },
      ],
      { works: [] },
    );

    expect(cards.map(({ name }) => name)).toEqual(["Ciri (child)"]);
  });

  it("lists ranked characters first by rank, then the others in the default order", () => {
    const voiceActor = { id: 5, firstname: "A", lastname: "B" };
    const peter = "11111111-1111-4111-8111-111111111111";
    const cards = formatGameDetailCastCards(
      [
        { id: 1, name: "Aunt May" },
        { id: 2, name: "Martin Li" },
        { id: null, name: "Peter Parker", game_character_id: peter, cast_rank: 1 },
        // Ranked without a credit in this language.
        { id: null, name: "Miles Morales", game_character_id: "m", cast_rank: 2 },
      ],
      {
        works: [
          { id: 1, actor_id: 1, voice_actor: voiceActor },
          { id: 2, actor_id: 2, voice_actor: voiceActor },
          { id: 3, game_character_id: peter, voice_actor: voiceActor },
          // A credit without a catalog character is never ranked.
          { id: 4, character_name: "Yuri", game_character_id: null, voice_actor: voiceActor },
        ],
      },
    );

    expect(cards.map(({ name }) => name)).toEqual([
      "Peter Parker",
      "Miles Morales",
      "Aunt May",
      "Martin Li",
      "Yuri",
    ]);
    expect(cards.map(({ castRank }) => castRank)).toEqual([1, 2, undefined, undefined, undefined]);
  });

  it("matches local game characters by UUID and never by null provider IDs", () => {
    const cards = formatGameDetailCastCards(
      [
        {
          id: null,
          name: "Alex",
          game_character_id: "11111111-1111-4111-8111-111111111111",
          igdb_character_id: null,
        },
        {
          id: null,
          name: "Alex",
          game_character_id: "22222222-2222-4222-8222-222222222222",
          igdb_character_id: null,
        },
      ],
      {
        works: [
          {
            id: 401,
            game_character_id: "11111111-1111-4111-8111-111111111111",
            actor_id: null,
          },
          {
            id: 402,
            game_character_id: "22222222-2222-4222-8222-222222222222",
            actor_id: null,
          },
          {
            id: 403,
            actor_id: null,
            character_name: "Unassigned",
          },
        ],
      },
    );

    expect(cards.map(({ work_id }) => work_id)).toEqual([401, 402, 403]);
    expect(cards.slice(0, 2).map(({ name }) => name)).toEqual(["Alex", "Alex"]);
    expect(cards.map(({ game_character_id }) => game_character_id)).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      undefined,
    ]);
  });

  it("treats a local game character UUID as authoritative over its stale IGDB ID", () => {
    const localCharacterId = "11111111-1111-4111-8111-111111111111";
    const cards = formatGameDetailCastCards(
      [
        {
          id: null,
          name: "Local character",
          game_character_id: localCharacterId,
          igdb_character_id: 8,
        },
        { id: 7, name: "Former IGDB character" },
      ],
      {
        works: [
          {
            id: 501,
            game_character_id: localCharacterId,
            actor_id: 7,
            character_name: "Local character",
          },
        ],
      },
    );

    expect(cards.filter(({ work_id }) => work_id === 501).map(({ name }) => name)).toEqual([
      "Local character",
    ]);
  });

  it("keeps studio project and roster filtering and pagination aligned with page projections", async () => {
    const projects = Array.from({ length: 16 }, (_, index) => ({
      id: index + 1,
      title: `Project ${index + 1}`,
      media: { title: index === 2 || index === 12 ? "Mika Special" : "Other" },
    }));
    const roster = Array.from({ length: 13 }, (_, index) => ({
      id: index + 1,
      firstname: `Voice ${index + 1}`,
    }));
    const filteredProjects = filterDetailCollectionItems(projects, "Mika");
    const expectedProjects = paginateDetailCollection(filteredProjects, 2, 1);
    const projectPaths: string[] = [];
    const projectsResponse = await requestCollection(
      new URLSearchParams({
        collection: "studio-projects",
        id: "studio-1",
        query: "Mika",
        page: "2",
        pageSize: "1",
      }),
      async (path) => {
        projectPaths.push(path);
        return { dubbedProjects: projects };
      },
    );
    const projectsBody: PaginatedResponse<{ id: number }> = await projectsResponse.json();

    const expectedRoster = paginateDetailCollection(roster, 2, 12);
    const rosterPaths: string[] = [];
    const rosterResponse = await requestCollection(
      new URLSearchParams({
        collection: "studio-voice-actors",
        id: "studio-1",
        page: "2",
        pageSize: "12",
      }),
      async (path) => {
        rosterPaths.push(path);
        return { voiceActorsRoster: roster };
      },
    );
    const rosterBody: PaginatedResponse<{ id: number }> = await rosterResponse.json();

    expect(projectPaths).toEqual(["/api/get-studio-details"]);
    expect(projectsBody.pagination.totalItems).toBe(2);
    expect(projectsBody.data).toEqual(expectedProjects);
    expect(rosterPaths).toEqual(["/api/get-studio-details"]);
    expect(rosterBody.pagination.totalItems).toBe(13);
    expect(rosterBody.data).toEqual(expectedRoster);
  });

  it("preserves actor collection filtering and pagination for standalone callers", async () => {
    const scope = effectScope();
    const actorData = scope.run(() => useActorData(actorPayload));
    if (!actorData) throw new Error("Actor data scope was not created");

    try {
      actorData.selectedLanguage.value = "fr-FR";
      actorData.searchQuery.value = " Guide ";
      expect(actorData.enhancedFilmography.value.map((item) => item.id)).toEqual([1, 2, 3]);

      const fetchActor = async (): Promise<Record<string, unknown>> => ({
        actor: actorPayload.actor,
      });
      const filmographyResponse = await requestCollection(
        new URLSearchParams({
          collection: "actor-filmography",
          id: "42",
          language: "fr-FR",
          query: " Guide ",
          page: "3",
          pageSize: "1",
        }),
        fetchActor,
      );
      const filmographyBody: PaginatedResponse<{
        id: number;
        voice_actors: Array<{ id: number }>;
      }> = await filmographyResponse.json();

      expect(filmographyBody.pagination).toMatchObject({
        page: 3,
        pageSize: 1,
        totalItems: 3,
        totalPages: 3,
      });
      expect(filmographyBody.data).toEqual([
        {
          id: 3,
          voice_actors: [
            {
              id: 11,
              firstname: "John",
              lastname: "Smith",
              profile_picture: null,
            },
          ],
          title: "Guide Returns",
          character: "Support",
          poster_path: null,
          media_type: "movie",
        },
      ]);
      expect(actorData.enhancedFilmography.value[2]?.voice_actors).toEqual(
        filmographyBody.data[0]?.voice_actors,
      );

      actorData.searchQuery.value = "Original";
      const originalTitleResponse = await requestCollection(
        new URLSearchParams({
          collection: "actor-filmography",
          id: "42",
          language: "fr-FR",
          query: "Original",
        }),
        fetchActor,
      );
      const originalTitleBody: PaginatedResponse<{ id: number }> =
        await originalTitleResponse.json();
      expect(actorData.enhancedFilmography.value.map((item) => item.id)).toEqual([2]);
      expect(originalTitleBody.data.map((item) => item.id)).toEqual([2]);

      actorData.searchQuery.value = "Doe";
      const voiceActorsResponse = await requestCollection(
        new URLSearchParams({
          collection: "actor-voice-actors",
          id: "42",
          language: "fr-FR",
          query: "Doe",
          page: "1",
          pageSize: "1",
        }),
        fetchActor,
      );
      const voiceActorsBody: PaginatedResponse<{
        id: number;
        firstname: string;
        lastname: string;
        rolesCount: number;
      }> = await voiceActorsResponse.json();

      expect(voiceActorsBody.pagination.totalItems).toBe(1);
      expect(actorData.filteredUniqueVoiceActorsByLanguage.value).toEqual(voiceActorsBody.data);

      actorData.searchQuery.value = "Jane Doe";
      expect(actorData.filteredUniqueVoiceActorsByLanguage.value).toEqual([]);
    } finally {
      scope.stop();
    }
  });
});
