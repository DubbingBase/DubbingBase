import { APP_LOCALES, DEFAULT_LOCALE } from "@app/shared-logic";
import type { OgSubject } from "./card";

export interface OgStrings {
  tagline: string;
  homeSubtitle: string;
  /** Per kind of card: the label in its chip and the caption above its language chips. */
  subjects: Record<OgSubject, { label: string; languages: string }>;
  role: (count: number) => string;
  noDubbing: string;
  more: (count: number) => string;
}

const EN: OgStrings = {
  tagline: "The collaborative dubbing database",
  homeSubtitle: "Find who voiced any character, in any language",
  subjects: {
    movie: { label: "Movie", languages: "Dubbed in" },
    series: { label: "Series", languages: "Dubbed in" },
    season: { label: "Season", languages: "Dubbed in" },
    episode: { label: "Episode", languages: "Dubbed in" },
    game: { label: "Video game", languages: "Dubbed in" },
    "voice-actor": { label: "Voice actor", languages: "Dubs in" },
    actor: { label: "Actor", languages: "Roles dubbed in" },
  },
  role: (count) => (count === 1 ? "1 role" : `${count} roles`),
  noDubbing: "Dubbing cast not added yet",
  more: (count) => `+${count} more`,
};

const STRINGS: Record<string, OgStrings> = {
  en: EN,
  fr: {
    tagline: "La base de données collaborative du doublage",
    homeSubtitle: "Découvrez qui a doublé chaque personnage, dans toutes les langues",
    subjects: {
      movie: { label: "Film", languages: "Doublage en" },
      series: { label: "Série", languages: "Doublage en" },
      season: { label: "Saison", languages: "Doublage en" },
      episode: { label: "Épisode", languages: "Doublage en" },
      game: { label: "Jeu vidéo", languages: "Doublage en" },
      "voice-actor": { label: "Comédien de doublage", languages: "Double en" },
      actor: { label: "Acteur", languages: "Rôles doublés en" },
    },
    role: (count) => (count > 1 ? `${count} rôles` : `${count} rôle`),
    noDubbing: "Distribution du doublage à compléter",
    more: (count) => `+${count} autres`,
  },
  es: {
    tagline: "La base de datos colaborativa del doblaje",
    homeSubtitle: "Descubre quién dobló a cada personaje, en cualquier idioma",
    subjects: {
      movie: { label: "Película", languages: "Doblaje en" },
      series: { label: "Serie", languages: "Doblaje en" },
      season: { label: "Temporada", languages: "Doblaje en" },
      episode: { label: "Episodio", languages: "Doblaje en" },
      game: { label: "Videojuego", languages: "Doblaje en" },
      "voice-actor": { label: "Actor de doblaje", languages: "Dobla en" },
      actor: { label: "Actor", languages: "Papeles doblados al" },
    },
    role: (count) => (count === 1 ? "1 papel" : `${count} papeles`),
    noDubbing: "Reparto del doblaje por añadir",
    more: (count) => `+${count} más`,
  },
  ja: {
    tagline: "みんなで作る吹き替えデータベース",
    homeSubtitle: "あらゆる言語で、誰がそのキャラクターを演じたかがわかる",
    subjects: {
      movie: { label: "映画", languages: "吹き替え言語" },
      series: { label: "シリーズ", languages: "吹き替え言語" },
      season: { label: "シーズン", languages: "吹き替え言語" },
      episode: { label: "エピソード", languages: "吹き替え言語" },
      game: { label: "ゲーム", languages: "吹き替え言語" },
      "voice-actor": { label: "声優", languages: "吹き替え言語" },
      actor: { label: "俳優", languages: "吹き替えされた言語" },
    },
    role: (count) => `${count}役`,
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
