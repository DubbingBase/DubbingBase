import { isRecord } from "@app/shared-logic";

const storageKey = "dubbingbase:skipped-contribution-tasks";
const skipDurationMs = 6 * 60 * 60 * 1000;
// Same bound as the claim API accepts.
const maxSkippedTasks = 200;

// Skipped profiles are only remembered in this browser, as "<category>:<id>" with
// the time the skip stops counting. A skip never affects other contributors.
const readExpirations = (now: number): Record<string, number> => {
  const active: Record<string, number> = {};
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    if (!isRecord(stored)) return active;
    for (const [task, expiresAt] of Object.entries(stored)) {
      if (typeof expiresAt === "number" && expiresAt > now) active[task] = expiresAt;
    }
  } catch {
    // Unavailable or corrupted storage only means nothing is hidden.
  }
  return active;
};

export const readSkippedTasks = (now: number = Date.now()): string[] =>
  Object.entries(readExpirations(now))
    .sort(([, first], [, second]) => second - first)
    .slice(0, maxSkippedTasks)
    .map(([task]) => task);

export const rememberSkippedTask = (
  category: string,
  id: string | number,
  now: number = Date.now(),
): void => {
  const expirations = readExpirations(now);
  expirations[`${category}:${id}`] = now + skipDurationMs;
  try {
    localStorage.setItem(storageKey, JSON.stringify(expirations));
  } catch {
    // The skip still happens for this session even when it cannot be persisted.
  }
};
