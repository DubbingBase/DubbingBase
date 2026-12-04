export function queueMediaPath(
  type: string,
  id: number,
  season?: number,
  episode?: number,
): string | undefined {
  if (type === "movie") return `/movie/${id}`;
  if (type === "video_game") return `/game/${id}`;
  if (type !== "tv" && type !== "season" && type !== "episode") return undefined;

  const show = `/show/${id}`;
  if (season === undefined) return show;
  const seasonPath = `${show}/season/${season}`;
  return episode === undefined ? seasonPath : `${seasonPath}/episode/${episode}`;
}
