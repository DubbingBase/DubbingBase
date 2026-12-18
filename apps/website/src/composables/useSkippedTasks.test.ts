import { beforeEach, describe, expect, it } from "vitest";
import { readSkippedTasks, rememberSkippedTask } from "./useSkippedTasks";

const hour = 60 * 60 * 1000;

beforeEach(() => {
  localStorage.clear();
});

describe("skipped contribution tasks", () => {
  it("hides a skipped profile for six hours, then forgets it", () => {
    const now = Date.UTC(2026, 11, 18, 10);
    rememberSkippedTask("enrich_voice_actor", 12, now);

    expect(readSkippedTasks(now + 5 * hour)).toEqual(["enrich_voice_actor:12"]);
    expect(readSkippedTasks(now + 6 * hour)).toEqual([]);
  });

  it("keeps the most recent skips first and caps the list at 200", () => {
    const now = Date.UTC(2026, 11, 18, 10);
    for (let id = 1; id <= 205; id++) rememberSkippedTask("enrich_studio", id, now + id);

    const skipped = readSkippedTasks(now + 1000);
    expect(skipped).toHaveLength(200);
    expect(skipped[0]).toBe("enrich_studio:205");
  });

  it("ignores corrupted storage", () => {
    localStorage.setItem("dubbingbase:skipped-contribution-tasks", "not json");
    expect(readSkippedTasks()).toEqual([]);

    localStorage.setItem(
      "dubbingbase:skipped-contribution-tasks",
      JSON.stringify({ "enrich_studio:3": "soon", "enrich_studio:4": Date.now() + hour }),
    );
    expect(readSkippedTasks()).toEqual(["enrich_studio:4"]);
  });
});
