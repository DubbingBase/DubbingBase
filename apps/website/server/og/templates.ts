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
  chipBorder: "rgba(255, 255, 255, 0.16)",
  chipBackground: "rgba(255, 255, 255, 0.08)",
} as const;

const FONT = "Inter";
const PAD_X = 64;
const GAP = 56;
const COLUMN_HEIGHT = 520;
const IMAGE_WIDTH = { poster: 330, cover: 372, portrait: 330 } as const;
export const MAX_LANGUAGE_CHIPS = 3;
const STRIP_POSTER = { width: 64, height: 96 } as const;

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

/** Full-bleed frame: an optional dimmed backdrop, a scrim for legibility and an accent bar. */
function frame(backdrop: string | null, content: OgChild): OgElement {
  const fill = {
    position: "absolute",
    top: 0,
    left: 0,
    width: OG_WIDTH,
    height: OG_HEIGHT,
  } as const;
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
        ? image(backdrop, OG_WIDTH, OG_HEIGHT, { ...fill, objectFit: "cover", opacity: 0.55 })
        : null,
      backdrop
        ? box({
            ...fill,
            backgroundImage:
              "linear-gradient(90deg, rgba(16, 19, 26, 0.97) 0%, rgba(16, 19, 26, 0.84) 55%, rgba(16, 19, 26, 0.6) 100%)",
          })
        : null,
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

/** The image on the left: a tall rounded poster or cover, or a circular portrait. */
function visual(card: OgEntityCard): OgElement {
  const { color, shape } = OG_SUBJECT_STYLES[card.subject];
  const width = IMAGE_WIDTH[shape];
  const portrait = shape === "portrait";
  const size = portrait ? width : COLUMN_HEIGHT;
  const frameStyle = {
    borderRadius: portrait ? width / 2 : 20,
    border: portrait ? `6px solid ${color}` : "2px solid rgba(255, 255, 255, 0.14)",
  };
  if (card.image) {
    return image(card.image, width, size, {
      ...frameStyle,
      objectFit: "cover",
      boxShadow: "0 24px 48px rgba(0, 0, 0, 0.6)",
    });
  }
  const initial = Array.from(card.title)[0]?.toUpperCase() ?? "?";
  return box(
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
}

/** One line: the role count, then a caption and the dubbing languages. */
function statsRow(card: OgEntityCard): OgElement | null {
  const strings = getOgStrings(card.locale);
  const subject = OG_SUBJECT_STYLES[card.subject];
  const children: OgElement[] = [];
  if (card.roleCount !== null && card.roleCount > 0) {
    children.push(
      chip(strings.role(card.roleCount), {
        color: subject.color,
        border: `2px solid ${subject.color}`,
        backgroundColor: "rgba(255, 255, 255, 0.04)",
      }),
    );
  }
  if (card.languages.length > 0) {
    children.push(
      text(
        { alignItems: "center", fontSize: 22, color: COLOR.textMuted, fontWeight: 600 },
        subjectStrings(strings, card.subject).languages,
      ),
      ...card.languages.slice(0, MAX_LANGUAGE_CHIPS).map((language) => chip(language)),
    );
    const hidden = card.languages.length - MAX_LANGUAGE_CHIPS;
    if (hidden > 0) children.push(chip(strings.more(hidden), { color: COLOR.textMuted }));
  } else if (subject.noteWhenUndubbed) {
    children.push(text({ fontSize: 26, color: COLOR.textMuted }, strings.noDubbing));
  }
  return children.length > 0
    ? box({ flexWrap: "wrap", alignItems: "center", gap: 12 }, children)
    : null;
}

function stripRow(card: OgEntityCard): OgElement | null {
  if (card.strip.length === 0) return null;
  return box(
    { gap: 12 },
    card.strip.slice(0, 4).map((poster) =>
      image(poster, STRIP_POSTER.width, STRIP_POSTER.height, {
        borderRadius: 8,
        objectFit: "cover",
        border: "2px solid rgba(255, 255, 255, 0.16)",
      }),
    ),
  );
}

/**
 * The one card every page kind except the home page uses: an image on the left, and on the right
 * the kind, title and subtitle, the dubbing facts, and the brand. Kind-specific values come from
 * `OG_SUBJECT_STYLES` and the localised strings; nothing here branches on the subject.
 */
function entityTemplate(card: OgEntityCard): OgElement {
  const strings = getOgStrings(card.locale);
  const subject = OG_SUBJECT_STYLES[card.subject];
  const columnWidth = OG_WIDTH - 2 * PAD_X - IMAGE_WIDTH[subject.shape] - GAP;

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
        gap: GAP,
      },
      [
        visual(card),
        box(
          {
            flexDirection: "column",
            // Satori sizes a flex child to its content, so the text column states its width.
            width: columnWidth,
            height: COLUMN_HEIGHT,
            justifyContent: "space-between",
          },
          [
            box({ flexDirection: "column", gap: 20 }, [
              box({}, kindChip(subjectStrings(strings, card.subject).label, subject.color)),
              text(
                {
                  fontSize: titleFontSize(card.title, 76),
                  fontWeight: 700,
                  lineHeight: 1.1,
                  lineClamp: 2,
                  letterSpacing: -1,
                },
                card.title,
              ),
              card.subtitle
                ? text({ fontSize: 32, color: COLOR.textMuted, fontWeight: 600 }, card.subtitle)
                : null,
            ]),
            box({ flexDirection: "column", gap: 18 }, [statsRow(card), stripRow(card)]),
            brandRow(),
          ],
        ),
      ],
    ),
  );
}

export function buildOgTemplate(card: OgCard): OgElement {
  return card.kind === "home" ? homeTemplate(card) : entityTemplate(card);
}
