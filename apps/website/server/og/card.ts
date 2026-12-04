/**
 * What an Open Graph image shows, reduced to display values. Loaders build these from the database
 * and the media providers; the template only draws them (presentation layer types). Images are data
 * URIs because the renderer cannot fetch anything itself.
 *
 * Every page kind except the home page is the same card, an `OgEntityCard`. What differs between a
 * movie, a game and a voice actor lives in one table (`OG_SUBJECTS` in subjects.ts), so a new kind
 * cannot be added with its own layout or its own labels.
 */
export const OG_SUBJECTS = [
  "movie",
  "series",
  "season",
  "episode",
  "game",
  "voice-actor",
  "actor",
] as const;
export type OgSubject = (typeof OG_SUBJECTS)[number];

export interface OgHomeCard {
  kind: "home";
  locale: string;
}

export interface OgEntityCard {
  kind: "entity";
  locale: string;
  subject: OgSubject;
  /** The title of a production, or the name of a person. */
  title: string;
  /** Year, "Season 2 · 2008", a nationality: one short line under the title. */
  subtitle: string | null;
  /** Poster, cover or portrait. */
  image: string | null;
  backdrop: string | null;
  /** Credits on DubbingBase; null when the subject has no such count. */
  roleCount: number | null;
  /** Dubbing languages as display names, most credited first. */
  languages: string[];
  /** Posters of some of the productions behind `roleCount`, at most four. */
  strip: string[];
  /** False when an image or provider call failed, so the card is retried soon instead of kept. */
  complete: boolean;
}

export type OgCard = OgHomeCard | OgEntityCard;

/** Fills every optional field, so loaders state only what they know. */
export function entityCard(
  fields: Pick<OgEntityCard, "locale" | "subject" | "title"> & Partial<OgEntityCard>,
): OgEntityCard {
  return {
    kind: "entity",
    subtitle: null,
    image: null,
    backdrop: null,
    roleCount: null,
    languages: [],
    strip: [],
    complete: true,
    ...fields,
  };
}
