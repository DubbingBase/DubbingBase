import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import About from "../../src/pages/about.vue";
import ActorDetail from "../../src/pages/actor/[id].vue";
import AdvertisementDetail from "../../src/pages/advertisement/[id].vue";
import AudiobookDetail from "../../src/pages/audiobook/[id].vue";
import CharacterDetail from "../../src/pages/characters/[id].vue";
import Games from "../../src/pages/games.vue";
import GameDetail from "../../src/pages/game/[id].vue";
import Home from "../../src/pages/index.vue";
import MovieDetail from "../../src/pages/movie/[id].vue";
import Movies from "../../src/pages/movies.vue";
import PodcastDetail from "../../src/pages/podcast/[id].vue";
import Series from "../../src/pages/series.vue";
import EpisodeDetail from "../../src/pages/show/[id]/season/[seasonNumber]/episode/[episodeNumber].vue";
import SeasonDetail from "../../src/pages/show/[id]/season/[seasonNumber].vue";
import ShowDetail from "../../src/pages/show/[id].vue";
import Studios from "../../src/pages/studios.vue";
import StudioDetail from "../../src/pages/studio/[id].vue";
import ToyDetail from "../../src/pages/toy/[id].vue";
import VoiceActorDetail from "../../src/pages/voice-actor/[id].vue";
import VoiceActors from "../../src/pages/voice-actors.vue";
import { readJsonLd } from "./read-json-ld";
import { expandWithSchemaOrg } from "./schema-org-expansion";

enableAutoUnmount(afterEach);

const characterId = "a5c789c6-49ea-4f9a-a6bb-41494826e92a";

registerEndpoint("/api/movie/234004", () => ({
  movie: {
    id: 234004,
    title: "Ratchet & Clank",
    overview: "A Lombax and a robot.",
    poster_path: "/poster.jpg",
    release_date: "2016-04-26",
    credits: { cast: [{ id: 19506, name: "James Arnold Taylor", character: "Ratchet" }] },
  },
  dubbingProjects: [],
}));

registerEndpoint("/api/show/615", () => ({
  serie: {
    id: 615,
    name: "Futurama",
    overview: "A delivery boy in the year 3000.",
    poster_path: "/futurama.jpg",
    first_air_date: "1999-03-28",
    seasons: [],
  },
  aggregateCredits: { cast: [{ id: 15831, name: "Billy West", roles: [] }] },
  dubbingProjects: [],
}));

registerEndpoint("/api/season", () => ({
  season: {
    id: 1,
    name: "Season 1",
    overview: "The first season.",
    air_date: "1999-03-28",
    poster_path: "/season.jpg",
    episode_count: 1,
    episodes: [{ episode_number: 1, name: "Space Pilot 3000" }],
  },
  serie: { id: 615, name: "Futurama", backdrop_path: null, poster_path: "/futurama.jpg" },
  dubbingProjects: [],
  votes: {},
}));

registerEndpoint("/api/episode", () => ({
  episode: {
    id: 1,
    name: "Space Pilot 3000",
    overview: "Fry wakes up.",
    episode_number: 1,
    air_date: "1999-03-28",
    still_path: "/still.jpg",
  },
  dubbingProjects: [],
  voiceActors: [],
  activeProjectId: null,
  activeProjectWorks: [],
  votes: {},
}));

registerEndpoint("/api/voice-actor/10", () => ({
  voiceActor: {
    id: 10,
    firstname: "Lucas",
    lastname: "Hauchard",
    voice_actor_name: null,
    bio: "A French voice actor.",
    nationality: "French",
    date_of_birth: "1982-06-14",
    awards: null,
    years_active: null,
    profile_picture: null,
    social_media_links: { twitter: "https://x.com/lucas", instagram: "@lucas" },
    tmdb_id: 1234,
    wikidata_id: "Q42",
    work: [],
  },
  medias: [],
  enhancedWorks: [],
}));

registerEndpoint("/api/actor/19506", () => ({
  actor: {
    id: 19506,
    name: "James Arnold Taylor",
    biography: "An American voice actor.",
    profile_path: "/actor.jpg",
    voice_roles: [],
  },
  filmographyCount: 0,
}));

registerEndpoint("/api/game/257077", () => ({
  game: {
    id: 257077,
    name: "Winterfold",
    summary: "A horror game.",
    first_release_date: 1_700_000_000,
    genres: [{ id: 31, name: "Adventure" }],
    platforms: [{ id: 6, name: "PC" }],
    involved_companies: [
      { id: 1, company: { id: 1, name: "Supermassive Games" }, developer: true, publisher: false },
    ],
  },
  game_data_status: "available",
  characters: [],
  dubbingProjects: [],
}));

// One handler serves the studio page (`studio`) and the directory listing (`studios`).
registerEndpoint("/api/get-studio-details", () => ({
  studios: [{ id: 7, name: "Studio Chinkel", logo_url: null }],
  total: 1,
  studio: {
    id: 7,
    name: "Studio Chinkel",
    description: "A dubbing studio.",
    city: "Paris",
    country: "France",
    logo_url: null,
    website_url: "https://example.com/studio",
  },
  dubbedProjects: [],
  voiceActorsRoster: [],
}));

registerEndpoint("/api/advertisement/5", () => ({
  advertisement: {
    id: 5,
    title: "Hello Fresh Air",
    brand: "Acme",
    year: 1999,
    poster_url: "https://example.com/ad.jpg",
    agency: "Ogilvy",
    description: "A classic commercial.",
    media_type: "advertisement",
  },
  dubbingProjects: [],
  votes: {},
}));

registerEndpoint("/api/toy/9", () => ({
  toy: {
    id: 9,
    name: "Ratchet Figure",
    manufacturer: "Hasbro",
    release_year: 2016,
    cover_url: "https://example.com/toy.jpg",
    description: "A collectible figure.",
    media_type: "toy",
  },
  dubbingProjects: [],
  votes: {},
}));

registerEndpoint("/api/audiobook/3", () => ({
  audiobook: {
    id: 3,
    title: "Dune",
    description: "A desert planet.",
    authors: [{ name: "Frank Herbert" }],
    cover_url: "https://example.com/dune.jpg",
    first_publish_year: 1965,
    isbn: "9780441013593",
    media_type: "audiobook",
  },
  dubbingProjects: [],
  votes: {},
}));

registerEndpoint("/api/podcast/4", () => ({
  podcast: {
    id: 4,
    title: "The Dub Cast",
    author: "Dub Team",
    feed_url: "https://example.com/feed.xml",
    cover_url: "https://example.com/podcast.jpg",
    release_date: "2020-05-01",
    genres: ["Arts"],
    description: "Talking about dubbing.",
    media_type: "podcast",
  },
  dubbingProjects: [],
  votes: {},
}));

registerEndpoint("/api/trending/shows", () => ({
  results: [{ id: 615, name: "Futurama", poster_path: "/futurama.jpg" }],
}));

registerEndpoint("/api/list-voice-actors", () => ({
  voice_actors: [{ id: 10, firstname: "Lucas", lastname: "Hauchard", profile_picture_url: null }],
  total: 1,
}));

registerEndpoint("/api/trending/movies", () => ({
  results: [{ id: 438631, title: "Dune", poster_path: "/dune.jpg" }],
}));

registerEndpoint("/api/media-catalog", () => ({
  data: [{ id: 257077, title: "Winterfold", coverUrl: null, href: "/game/257077" }],
  pagination: { page: 1, pageSize: 12, totalItems: 1, totalPages: 1 },
}));

registerEndpoint(`/api/characters/${characterId}`, () => ({
  id: characterId,
  name: "Ratchet",
  defaultName: "Ratchet",
  localizedNames: {},
  updatedAt: "2026-01-01T00:00:00Z",
  image: null,
  backdrop: null,
  description: "A Lombax mechanic.",
  species: "Lombax",
  appearances: [
    {
      mediaId: 1,
      contentType: "movie",
      contentId: 234004,
      title: "Ratchet & Clank",
      game: null,
      movie: { poster: null, backdrop: null, releaseYear: 2016, releaseDate: "2016-04-26" },
      show: null,
      roles: [],
    },
  ],
}));

/** Waits for the page to emit a node of the type, then expands everything it emitted. */
async function expectSchemaOrgTypes(types: readonly string[]): Promise<Record<string, unknown>[]> {
  await vi.waitFor(
    async () => {
      const emitted = (await readJsonLd()).map((node) => node["@type"]);
      for (const type of types) expect(emitted).toContain(type);
    },
    { timeout: 5000 },
  );
  const nodes = await readJsonLd();
  // Throws, naming the key, for any property or type schema.org does not define.
  await expect(expandWithSchemaOrg(nodes)).resolves.toBeDefined();
  return nodes;
}

describe("JSON-LD emitted by pages uses only schema.org terms", () => {
  it("home: WebSite, Organization, ItemList", async () => {
    await mountSuspended(Home, { route: "/fr" });

    await expectSchemaOrgTypes(["WebSite", "Organization", "ItemList"]);
  });

  it("movie: Movie and BreadcrumbList", async () => {
    await mountSuspended(MovieDetail, { route: "/movie/234004" });

    await expectSchemaOrgTypes(["Movie", "BreadcrumbList"]);
  });

  it("show: TVSeries and BreadcrumbList", async () => {
    const page = await mountSuspended(ShowDetail, { route: "/show/615" });
    await vi.waitFor(() => expect(page.text()).toContain("Futurama"), { timeout: 5000 });

    await expectSchemaOrgTypes(["TVSeries", "BreadcrumbList"]);
  });

  it("season: TVSeason and BreadcrumbList", async () => {
    await mountSuspended(SeasonDetail, { route: "/show/615/season/1" });

    await expectSchemaOrgTypes(["TVSeason", "BreadcrumbList"]);
  });

  it("episode: TVEpisode and BreadcrumbList", async () => {
    await mountSuspended(EpisodeDetail, { route: "/show/615/season/1/episode/1" });

    await expectSchemaOrgTypes(["TVEpisode", "BreadcrumbList"]);
  });

  it("voice actor: ProfilePage and BreadcrumbList", async () => {
    await mountSuspended(VoiceActorDetail, { route: "/voice-actor/10" });

    const nodes = await expectSchemaOrgTypes(["ProfilePage", "BreadcrumbList"]);
    expect(JSON.stringify(nodes)).toContain("https://www.wikidata.org/wiki/Q42");
  });

  it("actor: ProfilePage and BreadcrumbList", async () => {
    await mountSuspended(ActorDetail, { route: "/actor/19506" });

    await expectSchemaOrgTypes(["ProfilePage", "BreadcrumbList"]);
  });

  it("game: VideoGame and BreadcrumbList", async () => {
    await mountSuspended(GameDetail, { route: "/game/257077" });

    await expectSchemaOrgTypes(["VideoGame", "BreadcrumbList"]);
  });

  it("studio: Organization and BreadcrumbList", async () => {
    await mountSuspended(StudioDetail, { route: "/studio/7" });

    await expectSchemaOrgTypes(["Organization", "BreadcrumbList"]);
  });

  it("listing: CollectionPage with an ItemList", async () => {
    const page = await mountSuspended(Movies, { route: "/movies" });
    await vi.waitFor(() => expect(page.text()).toContain("Dune"), { timeout: 5000 });

    const nodes = await expectSchemaOrgTypes(["CollectionPage", "BreadcrumbList"]);
    expect(nodes.find((node) => node["@type"] === "CollectionPage")).toHaveProperty("mainEntity");
  });

  it("series listing: CollectionPage with an ItemList", async () => {
    const page = await mountSuspended(Series, { route: "/series" });
    await vi.waitFor(() => expect(page.text()).toContain("Futurama"), { timeout: 5000 });

    const nodes = await expectSchemaOrgTypes(["CollectionPage", "BreadcrumbList"]);
    expect(nodes.find((node) => node["@type"] === "CollectionPage")).toHaveProperty("mainEntity");
  });

  it("voice actors listing: CollectionPage with an ItemList", async () => {
    const page = await mountSuspended(VoiceActors, { route: "/voice-actors" });
    await vi.waitFor(() => expect(page.text()).toContain("Lucas"), { timeout: 5000 });

    const nodes = await expectSchemaOrgTypes(["CollectionPage", "BreadcrumbList"]);
    expect(nodes.find((node) => node["@type"] === "CollectionPage")).toHaveProperty("mainEntity");
  });

  it("studios listing: CollectionPage with an ItemList", async () => {
    const page = await mountSuspended(Studios, { route: "/studios" });
    await vi.waitFor(() => expect(page.text()).toContain("Studio Chinkel"), { timeout: 5000 });

    await expectSchemaOrgTypes(["CollectionPage", "BreadcrumbList"]);
  });

  it("catalog listing: CollectionPage with an ItemList", async () => {
    const page = await mountSuspended(Games, { route: "/games" });
    await vi.waitFor(() => expect(page.text()).toContain("Winterfold"), { timeout: 5000 });

    await expectSchemaOrgTypes(["CollectionPage", "BreadcrumbList"]);
  });

  it("about: AboutPage", async () => {
    await mountSuspended(About, { route: "/about" });

    await expectSchemaOrgTypes(["AboutPage"]);
  });

  it("advertisement: CreativeWork about a Brand", async () => {
    await mountSuspended(AdvertisementDetail, { route: "/advertisement/5" });

    const nodes = await expectSchemaOrgTypes(["CreativeWork", "BreadcrumbList"]);
    expect(JSON.stringify(nodes)).toContain('"Brand"');
  });

  it("toy: CreativeWork and BreadcrumbList", async () => {
    await mountSuspended(ToyDetail, { route: "/toy/9" });

    await expectSchemaOrgTypes(["CreativeWork", "BreadcrumbList"]);
  });

  it("audiobook: Audiobook and BreadcrumbList", async () => {
    await mountSuspended(AudiobookDetail, { route: "/audiobook/3" });

    await expectSchemaOrgTypes(["Audiobook", "BreadcrumbList"]);
  });

  it("podcast: PodcastSeries and BreadcrumbList", async () => {
    await mountSuspended(PodcastDetail, { route: "/podcast/4" });

    await expectSchemaOrgTypes(["PodcastSeries", "BreadcrumbList"]);
  });

  it("character: ProfilePage about a Thing", async () => {
    const page = await mountSuspended(CharacterDetail, { route: `/characters/${characterId}` });
    await vi.waitFor(() => expect(page.text()).toContain("Ratchet"), { timeout: 5000 });

    await expectSchemaOrgTypes(["ProfilePage", "BreadcrumbList"]);
  });
});
