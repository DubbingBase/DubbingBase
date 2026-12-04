import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "../../shared/og-image";
import type { OgCard, OgEntityCard, OgHomeCard } from "./card";
import { box, image, text, type OgChild, type OgElement } from "./element";
import { getOgStrings } from "./strings";
import { OG_SUBJECT_STYLES, subjectStrings } from "./subjects";

export const OG_WIDTH = OG_IMAGE_WIDTH;
export const OG_HEIGHT = OG_IMAGE_HEIGHT;

// The website's dark theme tokens (src/assets/main.css), so a shared link looks like the site.
const COLOR = {
  background: "#10131a",
  text: "#f5f7fa",
  textSecondary: "#d0d5dd",
  textMuted: "#aab4c2",
  primary: "#67e8f9",
  accent: "#a78bfa",
  hairline: "rgba(255, 255, 255, 0.1)",
  chipBorder: "rgba(255, 255, 255, 0.16)",
  chipBackground: "rgba(255, 255, 255, 0.08)",
} as const;

const FONT = "Inter";
const PAD_X = 64;
const CONTENT_WIDTH = OG_WIDTH - 2 * PAD_X;
const GAP = 56;
/** The area above the footer, in which the text group and the visual are centred together. */
const STAGE_HEIGHT = 556;
const VISUAL_HEIGHT = 468;
const IMAGE_WIDTH = { poster: 312, cover: 352, portrait: 372 } as const;
export const MAX_LANGUAGE_CHIPS = 3;
const STRIP_POSTER = { width: 56, height: 84 } as const;

/** The microphone-on-a-database mark, redrawn in the theme's accent so it reads on a dark card. */
const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" stroke="${COLOR.primary}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><rect x="21" y="6" width="22" height="34" rx="11"/><path d="M21 17h22M21 28h22"/><path d="M12 30c0 11 9 18 20 18s20-7 20-18"/><path d="M32 48v9M24 57h16"/></svg>`;
const LOGO_DATA_URI = `data:image/svg+xml;base64,${Buffer.from(LOGO_SVG).toString("base64")}`;

function logo(size: number): OgElement {
  return image(LOGO_DATA_URI, size, size, {});
}

/** Titles shrink with length so they stay within two lines. */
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
      padding: "8px 22px",
      borderRadius: 999,
      border: `2px solid ${COLOR.chipBorder}`,
      backgroundColor: COLOR.chipBackground,
      color: COLOR.textSecondary,
      fontSize: 26,
      fontWeight: 600,
      ...style,
    },
    label,
  );
}

/** The kind of page, as a pill tinted with the kind's colour. */
function kindChip(label: string, color: string): OgElement {
  return text(
    {
      alignItems: "center",
      padding: "6px 18px",
      borderRadius: 999,
      border: `2px solid ${color}`,
      backgroundColor: `${color}26`,
      color,
      fontSize: 21,
      fontWeight: 700,
      letterSpacing: 3,
      textTransform: "uppercase",
    },
    label,
  );
}

/** Small caps label that names the block under it. */
function sectionLabel(label: string): OgElement {
  return text(
    {
      fontSize: 19,
      fontWeight: 700,
      letterSpacing: 3,
      textTransform: "uppercase",
      color: COLOR.textMuted,
    },
    label,
  );
}

/** Brand on the left and the address on the right, above a hairline. */
function footer(): OgElement {
  return box(
    {
      position: "absolute",
      left: PAD_X,
      top: STAGE_HEIGHT,
      width: CONTENT_WIDTH,
      height: OG_HEIGHT - STAGE_HEIGHT - 8,
      alignItems: "center",
      justifyContent: "space-between",
      borderTop: `2px solid ${COLOR.hairline}`,
    },
    [
      box({ alignItems: "center", gap: 14 }, [
        logo(36),
        text({ fontSize: 28, fontWeight: 700, color: COLOR.text }, "DubbingBase"),
      ]),
      text({ fontSize: 24, color: COLOR.textMuted, fontWeight: 600 }, "dubbingbase.com"),
    ],
  );
}

/**
 * The backdrop only shows on the right: under the text it would be covered by the scrim anyway,
 * and every pixel of a photo costs the rasteriser time on the server.
 */
const BACKDROP = { left: 480, width: OG_WIDTH - 480, fadeHeight: 190 } as const;

const FILL = {
  position: "absolute",
  top: 0,
  left: 0,
  width: OG_WIDTH,
  height: OG_HEIGHT,
} as const;

/** Full-bleed frame: an optional backdrop, scrims for legibility and the accent bar. */
function frame(backdrop: string | null, content: OgChild): OgElement {
  return box(
    {
      position: "relative",
      width: OG_WIDTH,
      height: OG_HEIGHT,
      backgroundColor: COLOR.background,
      color: COLOR.text,
      fontFamily: FONT,
    },
    [
      backdrop
        ? image(backdrop, BACKDROP.width, OG_HEIGHT, {
            position: "absolute",
            top: 0,
            left: BACKDROP.left,
            objectFit: "cover",
            opacity: 0.85,
          })
        : null,
      // The scrim starts opaque, so the backdrop fades in from the background instead of showing
      // an edge where it begins.
      backdrop
        ? box({
            position: "absolute",
            top: 0,
            left: BACKDROP.left,
            width: BACKDROP.width,
            height: OG_HEIGHT,
            backgroundImage:
              "linear-gradient(90deg, rgba(16, 19, 26, 1) 0%, rgba(16, 19, 26, 0.86) 35%, rgba(16, 19, 26, 0.4) 100%)",
          })
        : null,
      backdrop
        ? box({
            position: "absolute",
            top: OG_HEIGHT - BACKDROP.fadeHeight,
            left: BACKDROP.left,
            width: BACKDROP.width,
            height: BACKDROP.fadeHeight,
            backgroundImage:
              "linear-gradient(180deg, rgba(16, 19, 26, 0) 0%, rgba(16, 19, 26, 0.95) 100%)",
          })
        : null,
      // The corner glow sits above the backdrop and its scrim, so it tints both sides of the
      // backdrop's left edge equally and leaves no seam.
      box({
        ...FILL,
        backgroundImage:
          "radial-gradient(circle at 12% 0%, rgba(103, 232, 249, 0.14), rgba(16, 19, 26, 0) 55%)",
      }),
      content,
      box({
        position: "absolute",
        left: 0,
        bottom: 0,
        width: OG_WIDTH,
        height: 8,
        backgroundImage: `linear-gradient(90deg, ${COLOR.primary} 0%, ${COLOR.accent} 100%)`,
      }),
    ],
  );
}

function homeTemplate(card: OgHomeCard): OgElement {
  const strings = getOgStrings(card.locale);
  return box(
    {
      position: "relative",
      width: OG_WIDTH,
      height: OG_HEIGHT,
      backgroundColor: COLOR.background,
      backgroundImage:
        "radial-gradient(circle at 15% 0%, rgba(103, 232, 249, 0.2), rgba(16, 19, 26, 0) 50%)",
      color: COLOR.text,
      fontFamily: FONT,
    },
    [
      // A second, violet glow in the opposite corner echoes the accent bar.
      box({
        ...FILL,
        backgroundImage:
          "radial-gradient(circle at 88% 100%, rgba(167, 139, 250, 0.2), rgba(16, 19, 26, 0) 50%)",
      }),
      // No padding on a sized box: satori adds it outside the width and the content drifts.
      box(
        {
          ...FILL,
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
        },
        [
          box(
            {
              width: 132,
              height: 132,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 36,
              border: `2px solid ${COLOR.chipBorder}`,
              backgroundColor: COLOR.chipBackground,
            },
            logo(84),
          ),
          text({ fontSize: 112, fontWeight: 700, marginTop: 36, letterSpacing: -3 }, "DubbingBase"),
          text(
            { fontSize: 44, color: COLOR.primary, fontWeight: 600, marginTop: 10 },
            strings.tagline,
          ),
          text(
            { fontSize: 30, color: COLOR.textMuted, marginTop: 28, justifyContent: "center" },
            strings.homeSubtitle,
          ),
        ],
      ),
      box({
        position: "absolute",
        left: 0,
        bottom: 0,
        width: OG_WIDTH,
        height: 8,
        backgroundImage: `linear-gradient(90deg, ${COLOR.primary} 0%, ${COLOR.accent} 100%)`,
      }),
    ],
  );
}

/** How far the soft shadow or halo reaches past the image. */
const GLOW = 72;

/**
 * The image on the right: a tall rounded poster or cover, or a circular portrait, over a soft
 * shadow. The shadow is a radial gradient, not a CSS `box-shadow`: satori turns every blurred
 * shadow into an SVG Gaussian-blur filter, and rasterising two of them took resvg about 700 ms of
 * a card's one second.
 */
function visual(card: OgEntityCard): OgElement {
  const { color, shape } = OG_SUBJECT_STYLES[card.subject];
  const width = IMAGE_WIDTH[shape];
  const portrait = shape === "portrait";
  const size = portrait ? width : VISUAL_HEIGHT;
  const frameStyle = {
    // Positioned like the shadow and halo, so that they paint in document order (below the image)
    // instead of above it, as CSS stacking would put absolutely positioned boxes.
    position: "relative",
    borderRadius: portrait ? width / 2 : 22,
    border: portrait ? `6px solid ${color}` : "2px solid rgba(255, 255, 255, 0.18)",
  };
  const initial = Array.from(card.title)[0]?.toUpperCase() ?? "?";
  const main = card.image
    ? image(card.image, width, size, { ...frameStyle, objectFit: "cover" })
    : box(
        {
          ...frameStyle,
          width,
          height: size,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#202632",
        },
        portrait ? text({ color, fontSize: 140, fontWeight: 700 }, initial) : logo(120),
      );
  const shadow = box({
    position: "absolute",
    left: -GLOW,
    top: -GLOW + 28,
    width: width + 2 * GLOW,
    height: size + 2 * GLOW,
    backgroundImage:
      "radial-gradient(closest-side, rgba(0, 0, 0, 0.62) 55%, rgba(0, 0, 0, 0) 100%)",
  });
  return box({ position: "relative", width, height: size }, [
    shadow,
    // A portrait gets a halo in the kind's colour; the element exists for every kind so that all
    // cards draw the same tree.
    box({
      position: "absolute",
      left: -14,
      top: -14,
      width: width + 28,
      height: size + 28,
      borderRadius: portrait ? (width + 28) / 2 : 36,
      backgroundColor: portrait ? `${color}1f` : "rgba(0, 0, 0, 0)",
    }),
    main,
  ]);
}

/** Kind pill, plus how many roles for the kinds that count them. */
function badgeRow(card: OgEntityCard): OgElement {
  const strings = getOgStrings(card.locale);
  const subject = OG_SUBJECT_STYLES[card.subject];
  return box({ alignItems: "center", gap: 12 }, [
    kindChip(subjectStrings(strings, card.subject).label, subject.color),
    card.roleCount !== null && card.roleCount > 0
      ? text(
          {
            alignItems: "center",
            padding: "6px 18px",
            borderRadius: 999,
            backgroundColor: COLOR.chipBackground,
            color: COLOR.textSecondary,
            fontSize: 21,
            fontWeight: 700,
          },
          strings.role(card.roleCount),
        )
      : null,
  ]);
}

/** The dubbing languages, under a small caption that names them. */
function languagesBlock(card: OgEntityCard): OgElement | null {
  const strings = getOgStrings(card.locale);
  const subject = OG_SUBJECT_STYLES[card.subject];
  if (card.languages.length === 0) {
    return subject.noteWhenUndubbed
      ? text({ fontSize: 28, color: COLOR.textMuted, fontWeight: 600 }, strings.noDubbing)
      : null;
  }
  // At most MAX_LANGUAGE_CHIPS chips, so the row never wraps: the last slot says how many more.
  const overflowing = card.languages.length > MAX_LANGUAGE_CHIPS;
  const shown = card.languages.slice(0, overflowing ? MAX_LANGUAGE_CHIPS - 1 : undefined);
  const hidden = card.languages.length - shown.length;
  return box({ flexDirection: "column", gap: 14 }, [
    sectionLabel(subjectStrings(strings, card.subject).languages),
    box({ gap: 12 }, [
      ...shown.map((language) => chip(language)),
      hidden > 0 ? chip(strings.more(hidden), { color: COLOR.textMuted }) : null,
    ]),
  ]);
}

function stripRow(card: OgEntityCard): OgElement | null {
  if (card.strip.length === 0) return null;
  return box(
    { gap: 12 },
    card.strip.slice(0, 5).map((poster) =>
      image(poster, STRIP_POSTER.width, STRIP_POSTER.height, {
        borderRadius: 8,
        objectFit: "cover",
        border: "2px solid rgba(255, 255, 255, 0.18)",
      }),
    ),
  );
}

/**
 * The one card every page kind except the home page uses: on the left a single group (kind, title,
 * subtitle, then the dubbing facts), centred against the image on the right, with the brand in a
 * footer. Kind-specific values come from `OG_SUBJECT_STYLES` and the localised strings; nothing
 * here branches on the subject.
 */
function entityTemplate(card: OgEntityCard): OgElement {
  const subject = OG_SUBJECT_STYLES[card.subject];
  const columnWidth = CONTENT_WIDTH - IMAGE_WIDTH[subject.shape] - GAP;

  return frame(
    card.backdrop,
    box({ ...FILL, flexDirection: "column" }, [
      box(
        {
          position: "absolute",
          left: PAD_X,
          top: 0,
          width: CONTENT_WIDTH,
          height: STAGE_HEIGHT,
          alignItems: "center",
          justifyContent: "space-between",
        },
        [
          box(
            {
              flexDirection: "column",
              // Satori sizes a flex child to its content, so the text column states its width.
              width: columnWidth,
              gap: 28,
            },
            [
              box({ flexDirection: "column", gap: 18 }, [
                badgeRow(card),
                text(
                  {
                    fontSize: titleFontSize(card.title, 80),
                    fontWeight: 700,
                    lineHeight: 1.08,
                    lineClamp: 2,
                    letterSpacing: -1.5,
                  },
                  card.title,
                ),
                card.subtitle
                  ? text({ fontSize: 32, color: COLOR.textMuted, fontWeight: 600 }, card.subtitle)
                  : null,
              ]),
              languagesBlock(card),
              stripRow(card),
            ],
          ),
          visual(card),
        ],
      ),
      footer(),
    ]),
  );
}

export function buildOgTemplate(card: OgCard): OgElement {
  return card.kind === "home" ? homeTemplate(card) : entityTemplate(card);
}
