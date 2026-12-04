import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "../../shared/og-image";
import type { OgCard, OgHomeCard, OgMediaCard, OgMediaKind, OgPersonCard } from "./card";
import { box, image, text, type OgChild, type OgElement } from "./element";
import { getOgStrings } from "./strings";

export const OG_WIDTH = OG_IMAGE_WIDTH;
export const OG_HEIGHT = OG_IMAGE_HEIGHT;

// The website's dark theme tokens (src/assets/main.css), so a shared link looks like the site.
const COLOR = {
  background: "#10131a",
  text: "#f5f7fa",
  textSecondary: "#d0d5dd",
  textMuted: "#aab4c2",
  primary: "#67e8f9",
  chipBorder: "rgba(255, 255, 255, 0.16)",
  chipBackground: "rgba(255, 255, 255, 0.08)",
} as const;

const KIND_COLOR: Record<OgMediaKind | "voice-actor" | "actor", string> = {
  movie: "#7dd3fc",
  series: "#c4b5fd",
  season: "#c4b5fd",
  episode: "#c4b5fd",
  game: "#fdba74",
  "voice-actor": "#6ee7b7",
  actor: "#fcd34d",
};

const FONT = "Inter";
const PAD_X = 64;
const COLUMN_HEIGHT = 500;
const MAX_LANGUAGE_CHIPS = 4;
const MEDIA_GAP = 56;
const PERSON_GAP = 64;

/** The microphone-on-a-database mark, redrawn in the theme's accent so it reads on a dark card. */
const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" stroke="${COLOR.primary}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><rect x="21" y="6" width="22" height="34" rx="11"/><path d="M21 17h22M21 28h22"/><path d="M12 30c0 11 9 18 20 18s20-7 20-18"/><path d="M32 48v9M24 57h16"/></svg>`;
const LOGO_DATA_URI = `data:image/svg+xml;base64,${Buffer.from(LOGO_SVG).toString("base64")}`;

function logo(size: number): OgElement {
  return image(LOGO_DATA_URI, size, size, {});
}

/** Title sizes shrink with length so long titles stay on three lines at most. */
export function titleFontSize(title: string, base: number): number {
  const length = Array.from(title).length;
  if (length <= 16) return base;
  if (length <= 28) return Math.round(base * 0.85);
  if (length <= 46) return Math.round(base * 0.7);
  return Math.round(base * 0.58);
}

function chip(label: string, style: Record<string, string | number> = {}): OgElement {
  return text(
    {
      alignItems: "center",
      padding: "8px 20px",
      borderRadius: 999,
      border: `2px solid ${COLOR.chipBorder}`,
      backgroundColor: COLOR.chipBackground,
      color: COLOR.textSecondary,
      fontSize: 24,
      fontWeight: 600,
      ...style,
    },
    label,
  );
}

function kindChip(label: string, color: string): OgElement {
  return text(
    {
      alignItems: "center",
      padding: "6px 18px",
      borderRadius: 999,
      border: `2px solid ${color}`,
      color,
      fontSize: 22,
      fontWeight: 700,
      letterSpacing: 3,
      textTransform: "uppercase",
    },
    label,
  );
}

function brandRow(): OgElement {
  return box({ alignItems: "center", gap: 14 }, [
    logo(40),
    text({ fontSize: 28, fontWeight: 700, color: COLOR.text }, "DubbingBase"),
    text({ fontSize: 24, color: COLOR.textMuted, marginLeft: 8 }, "dubbingbase.com"),
  ]);
}

function languageChips(languages: readonly string[], locale: string): OgElement[] {
  const strings = getOgStrings(locale);
  const shown = languages.slice(0, MAX_LANGUAGE_CHIPS).map((language) => chip(language));
  const hidden = languages.length - MAX_LANGUAGE_CHIPS;
  if (hidden > 0) shown.push(chip(strings.more(hidden), { color: COLOR.textMuted }));
  return shown;
}

/** Full-bleed frame: an optional dimmed backdrop, a scrim for legibility and an accent bar. */
function frame(backdrop: string | null, content: OgChild): OgElement {
  return box(
    {
      position: "relative",
      width: OG_WIDTH,
      height: OG_HEIGHT,
      backgroundColor: COLOR.background,
      backgroundImage:
        "radial-gradient(circle at 12% 0%, rgba(103, 232, 249, 0.16), rgba(16, 19, 26, 0) 55%)",
      color: COLOR.text,
      fontFamily: FONT,
      overflow: "hidden",
    },
    [
      backdrop
        ? image(backdrop, OG_WIDTH, OG_HEIGHT, {
            position: "absolute",
            top: 0,
            left: 0,
            objectFit: "cover",
            opacity: 0.55,
          })
        : null,
      box({
        position: "absolute",
        top: 0,
        left: 0,
        width: OG_WIDTH,
        height: OG_HEIGHT,
        backgroundImage: backdrop
          ? "linear-gradient(90deg, rgba(16, 19, 26, 0.97) 0%, rgba(16, 19, 26, 0.84) 55%, rgba(16, 19, 26, 0.6) 100%)"
          : "linear-gradient(90deg, rgba(16, 19, 26, 0) 0%, rgba(16, 19, 26, 0) 100%)",
      }),
      content,
      box({
        position: "absolute",
        left: 0,
        bottom: 0,
        width: OG_WIDTH,
        height: 8,
        backgroundImage: "linear-gradient(90deg, #67e8f9 0%, #a78bfa 100%)",
      }),
    ],
  );
}

function homeTemplate(card: OgHomeCard): OgElement {
  const strings = getOgStrings(card.locale);
  return frame(
    null,
    box(
      {
        position: "absolute",
        top: 0,
        left: 0,
        width: OG_WIDTH,
        height: OG_HEIGHT,
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        padding: "0 96px",
      },
      [
        logo(150),
        text({ fontSize: 108, fontWeight: 700, marginTop: 20, letterSpacing: -2 }, "DubbingBase"),
        text(
          { fontSize: 44, color: COLOR.primary, fontWeight: 600, marginTop: 8 },
          strings.tagline,
        ),
        text(
          { fontSize: 30, color: COLOR.textMuted, marginTop: 24, justifyContent: "center" },
          strings.homeSubtitle,
        ),
      ],
    ),
  );
}

function mediaKindLabel(kind: OgMediaKind, locale: string): string {
  const strings = getOgStrings(locale);
  const labels: Record<OgMediaKind, string> = {
    movie: strings.movie,
    series: strings.series,
    season: strings.season,
    episode: strings.episode,
    game: strings.game,
  };
  return labels[kind];
}

function mediaTemplate(card: OgMediaCard): OgElement {
  const strings = getOgStrings(card.locale);
  const color = KIND_COLOR[card.mediaKind];
  // Game covers are 3:4, film and show posters 2:3.
  const posterWidth = card.mediaKind === "game" ? 372 : 330;
  const poster = card.poster
    ? image(card.poster, posterWidth, COLUMN_HEIGHT, {
        borderRadius: 20,
        objectFit: "cover",
        boxShadow: "0 24px 48px rgba(0, 0, 0, 0.6)",
        border: "2px solid rgba(255, 255, 255, 0.14)",
      })
    : box(
        {
          width: posterWidth,
          height: COLUMN_HEIGHT,
          borderRadius: 20,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#202632",
          border: "2px solid rgba(255, 255, 255, 0.14)",
        },
        logo(120),
      );

  const languages =
    card.languages.length > 0
      ? box({ flexDirection: "column", gap: 12 }, [
          text({ fontSize: 22, color: COLOR.textMuted, fontWeight: 600 }, strings.dubbedIn),
          box({ flexWrap: "wrap", gap: 12 }, languageChips(card.languages, card.locale)),
        ])
      : text({ fontSize: 26, color: COLOR.textMuted }, strings.noDubbing);

  return frame(
    card.backdrop,
    box(
      {
        position: "absolute",
        top: 0,
        left: 0,
        width: OG_WIDTH,
        height: OG_HEIGHT,
        alignItems: "center",
        padding: `0 ${PAD_X}px`,
        gap: MEDIA_GAP,
      },
      [
        poster,
        box(
          {
            flexDirection: "column",
            // Satori sizes a flex child to its content, so the text column states its width.
            width: OG_WIDTH - 2 * PAD_X - posterWidth - MEDIA_GAP,
            height: COLUMN_HEIGHT,
            justifyContent: "space-between",
          },
          [
            box({ flexDirection: "column", gap: 20 }, [
              box({}, kindChip(mediaKindLabel(card.mediaKind, card.locale), color)),
              text(
                {
                  fontSize: titleFontSize(card.title, 76),
                  fontWeight: 700,
                  lineHeight: 1.1,
                  lineClamp: 3,
                  letterSpacing: -1,
                },
                card.title,
              ),
              card.subtitle
                ? text({ fontSize: 32, color: COLOR.textMuted, fontWeight: 600 }, card.subtitle)
                : null,
            ]),
            languages,
            brandRow(),
          ],
        ),
      ],
    ),
  );
}

function personTemplate(card: OgPersonCard): OgElement {
  const strings = getOgStrings(card.locale);
  const color = KIND_COLOR[card.personKind];
  const portraitSize = 320;
  const portrait = card.portrait
    ? image(card.portrait, portraitSize, portraitSize, {
        borderRadius: portraitSize / 2,
        objectFit: "cover",
        border: `6px solid ${color}`,
        boxShadow: "0 24px 48px rgba(0, 0, 0, 0.6)",
      })
    : text(
        {
          width: portraitSize,
          height: portraitSize,
          borderRadius: portraitSize / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#202632",
          border: `6px solid ${color}`,
          color,
          fontSize: 140,
          fontWeight: 700,
        },
        Array.from(card.name)[0]?.toUpperCase() ?? "?",
      );

  const label = card.personKind === "voice-actor" ? strings.voiceActor : strings.actor;
  const heading = card.nationality ? `${label} · ${card.nationality}` : label;

  const stats: OgElement[] = [];
  if (card.roleCount !== null && card.roleCount > 0) {
    stats.push(
      chip(strings.role(card.roleCount), {
        color,
        border: `2px solid ${color}`,
        backgroundColor: "rgba(255, 255, 255, 0.04)",
      }),
    );
  }
  stats.push(...languageChips(card.languages, card.locale));

  const posters = card.posters.slice(0, 4).map((poster) =>
    image(poster, 84, 126, {
      borderRadius: 10,
      objectFit: "cover",
      border: "2px solid rgba(255, 255, 255, 0.16)",
    }),
  );

  return frame(
    null,
    box(
      {
        position: "absolute",
        top: 0,
        left: 0,
        width: OG_WIDTH,
        height: OG_HEIGHT,
        alignItems: "center",
        padding: `0 ${PAD_X}px`,
        gap: PERSON_GAP,
      },
      [
        portrait,
        box(
          {
            flexDirection: "column",
            width: OG_WIDTH - 2 * PAD_X - portraitSize - PERSON_GAP,
            height: COLUMN_HEIGHT,
            justifyContent: "space-between",
          },
          [
            box({ flexDirection: "column", gap: 24 }, [
              box({}, kindChip(heading, color)),
              text(
                {
                  fontSize: titleFontSize(card.name, 84),
                  fontWeight: 700,
                  lineHeight: 1.08,
                  lineClamp: 2,
                  letterSpacing: -1,
                },
                card.name,
              ),
              stats.length > 0 ? box({ flexWrap: "wrap", gap: 12 }, stats) : null,
            ]),
            posters.length > 0 ? box({ gap: 14 }, posters) : null,
            brandRow(),
          ],
        ),
      ],
    ),
  );
}

export function buildOgTemplate(card: OgCard): OgElement {
  switch (card.kind) {
    case "home":
      return homeTemplate(card);
    case "media":
      return mediaTemplate(card);
    case "person":
      return personTemplate(card);
  }
}
