import type { OgSubject } from "./card";
import type { OgStrings } from "./strings";

/** How an image is framed: posters and covers are tall rounded rectangles, portraits circles. */
export type OgImageShape = "poster" | "cover" | "portrait";

export interface OgSubjectStyle {
  color: string;
  shape: OgImageShape;
  /** Key into `OgStrings.subjects`. */
  stringKey: OgSubject;
  /** Productions say so when no dubbing cast is on the site yet; people just show nothing. */
  noteWhenUndubbed: boolean;
  /**
   * How long a rendered card may be reused. Cards mix provider data with rows editors change, so
   * the people whose own profile is editable refresh sooner than productions.
   */
  ttlSeconds: number;
}

const HOUR = 60 * 60;

/**
 * Everything that differs between kinds of card. `Record<OgSubject, ...>` makes the compiler
 * reject a subject without an entry, and `OgStrings.subjects` does the same for each locale.
 */
export const OG_SUBJECT_STYLES: Record<OgSubject, OgSubjectStyle> = {
  movie: {
    color: "#7dd3fc",
    shape: "poster",
    stringKey: "movie",
    noteWhenUndubbed: true,
    ttlSeconds: 6 * HOUR,
  },
  series: {
    color: "#c4b5fd",
    shape: "poster",
    stringKey: "series",
    noteWhenUndubbed: true,
    ttlSeconds: 6 * HOUR,
  },
  season: {
    color: "#c4b5fd",
    shape: "poster",
    stringKey: "season",
    noteWhenUndubbed: true,
    ttlSeconds: 6 * HOUR,
  },
  episode: {
    color: "#c4b5fd",
    shape: "poster",
    stringKey: "episode",
    noteWhenUndubbed: true,
    ttlSeconds: 6 * HOUR,
  },
  game: {
    color: "#fdba74",
    shape: "cover",
    stringKey: "game",
    noteWhenUndubbed: true,
    ttlSeconds: 6 * HOUR,
  },
  "voice-actor": {
    color: "#6ee7b7",
    shape: "portrait",
    stringKey: "voice-actor",
    noteWhenUndubbed: false,
    ttlSeconds: HOUR,
  },
  actor: {
    color: "#fcd34d",
    shape: "portrait",
    stringKey: "actor",
    noteWhenUndubbed: false,
    ttlSeconds: HOUR,
  },
};

export function subjectStrings(strings: OgStrings, subject: OgSubject) {
  return strings.subjects[OG_SUBJECT_STYLES[subject].stringKey];
}
