/** What an `/og/...` URL asks for. */
export type OgTarget =
  | { type: "home" }
  | { type: "voice-actor"; id: number }
  | { type: "actor"; id: number }
  | { type: "movie"; id: number }
  | { type: "show"; id: number }
  | { type: "game"; id: number }
  | { type: "season"; id: number; season: number }
  | { type: "episode"; id: number; season: number; episode: number };

function toInteger(value: string | undefined, minimum: number): number | null {
  if (value === undefined || !/^\d{1,12}$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : null;
}

/**
 * Parses the part of the path after `/og/`: `home.png`, `movie/603.png`, `season/1399/2.png`,
 * `episode/1399/2/5.png`. Anything else, including ids that are not plain positive integers, is
 * rejected before it can reach the database or a provider.
 */
export function parseOgPath(path: string): OgTarget | null {
  const segments = path
    .replace(/\.png$/i, "")
    .split("/")
    .filter((segment) => segment !== "");
  const [type, first, second, third, ...rest] = segments;
  if (rest.length > 0) return null;

  if (type === "home") return segments.length === 1 ? { type: "home" } : null;

  if (
    type === "voice-actor" ||
    type === "actor" ||
    type === "movie" ||
    type === "show" ||
    type === "game"
  ) {
    const id = toInteger(first, 1);
    return id !== null && segments.length === 2 ? { type, id } : null;
  }
  if (type === "season") {
    const id = toInteger(first, 1);
    const season = toInteger(second, 0);
    return id !== null && season !== null && segments.length === 3 ? { type, id, season } : null;
  }
  if (type === "episode") {
    const id = toInteger(first, 1);
    const season = toInteger(second, 0);
    const episode = toInteger(third, 1);
    return id !== null && season !== null && episode !== null && segments.length === 4
      ? { type, id, season, episode }
      : null;
  }
  return null;
}

export function ogTargetKey(target: OgTarget): string {
  switch (target.type) {
    case "home":
      return "home";
    case "season":
      return `season:${target.id}:${target.season}`;
    case "episode":
      return `episode:${target.id}:${target.season}:${target.episode}`;
    default:
      return `${target.type}:${target.id}`;
  }
}
