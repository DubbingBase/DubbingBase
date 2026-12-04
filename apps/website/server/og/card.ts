/**
 * What an Open Graph image shows, already reduced to display values. Loaders build these from
 * the database and the media providers; templates only draw them (presentation layer types).
 * Images are data URIs because the renderer cannot fetch anything itself.
 */
export type OgMediaKind = "movie" | "series" | "season" | "episode" | "game";

export interface OgHomeCard {
  kind: "home";
  locale: string;
}

export interface OgMediaCard {
  kind: "media";
  locale: string;
  mediaKind: OgMediaKind;
  title: string;
  /** Year, or "S2 · E5" style context under the title. */
  subtitle: string | null;
  poster: string | null;
  backdrop: string | null;
  /** Dubbing languages with a cast on the site, as display names, most credited first. */
  languages: string[];
}

export interface OgPersonCard {
  kind: "person";
  locale: string;
  personKind: "voice-actor" | "actor";
  name: string;
  nationality: string | null;
  portrait: string | null;
  /** Credits on DubbingBase; null when it is not counted. */
  roleCount: number | null;
  languages: string[];
  /** Posters of some of their productions, at most four. */
  posters: string[];
}

export type OgCard = OgHomeCard | OgMediaCard | OgPersonCard;
