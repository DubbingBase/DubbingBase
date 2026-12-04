import { APP_LOCALES, DEFAULT_LOCALE } from "@app/shared-logic";

export interface OgStrings {
  tagline: string;
  homeSubtitle: string;
  voiceActor: string;
  actor: string;
  movie: string;
  series: string;
  season: string;
  episode: string;
  game: string;
  role: (count: number) => string;
  dubbedIn: string;
  noDubbing: string;
  more: (count: number) => string;
}

const EN: OgStrings = {
  tagline: "The collaborative dubbing database",
  homeSubtitle: "Find who voiced any character, in any language",
  voiceActor: "Voice actor",
  actor: "Actor",
  movie: "Movie",
  series: "Series",
  season: "Season",
  episode: "Episode",
  game: "Video game",
  role: (count) => (count === 1 ? "1 role" : `${count} roles`),
  dubbedIn: "Dubbed in",
  noDubbing: "Dubbing cast not added yet",
  more: (count) => `+${count} more`,
};

const STRINGS: Record<string, OgStrings> = {
  en: EN,
  fr: {
    tagline: "La base de données collaborative du doublage",
    homeSubtitle: "Découvrez qui a doublé chaque personnage, dans toutes les langues",
    voiceActor: "Comédien de doublage",
    actor: "Acteur",
    movie: "Film",
    series: "Série",
    season: "Saison",
    episode: "Épisode",
    game: "Jeu vidéo",
    role: (count) => (count > 1 ? `${count} rôles` : `${count} rôle`),
    dubbedIn: "Doublage en",
    noDubbing: "Distribution du doublage à compléter",
    more: (count) => `+${count} autres`,
  },
  es: {
    tagline: "La base de datos colaborativa del doblaje",
    homeSubtitle: "Descubre quién dobló a cada personaje, en cualquier idioma",
    voiceActor: "Actor de doblaje",
    actor: "Actor",
    movie: "Película",
    series: "Serie",
    season: "Temporada",
    episode: "Episodio",
    game: "Videojuego",
    role: (count) => (count === 1 ? "1 papel" : `${count} papeles`),
    dubbedIn: "Doblaje en",
    noDubbing: "Reparto del doblaje por añadir",
    more: (count) => `+${count} más`,
  },
  ja: {
    tagline: "みんなで作る吹き替えデータベース",
    homeSubtitle: "あらゆる言語で、誰がそのキャラクターを演じたかがわかる",
    voiceActor: "声優",
    actor: "俳優",
    movie: "映画",
    series: "シリーズ",
    season: "シーズン",
    episode: "エピソード",
    game: "ゲーム",
    role: (count) => `${count}役`,
    dubbedIn: "吹き替え言語",
    noDubbing: "吹き替えキャスト未登録",
    more: (count) => `他${count}件`,
  },
};

/** Maps a `lang` query value ("fr", "fr-FR") to a supported locale code. */
export function resolveOgLocale(value: string | undefined): string {
  const base = value?.trim().toLowerCase().split("-")[0];
  return APP_LOCALES.find((locale) => locale.code === base)?.code ?? DEFAULT_LOCALE;
}

export function getOgStrings(locale: string): OgStrings {
  return STRINGS[locale] ?? EN;
}
