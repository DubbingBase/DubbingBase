import { describe, expect, it } from "vitest";
import { scheduledTasksDisabled } from "./scheduled-tasks";

describe("scheduledTasksDisabled", () => {
  it("runs the tasks when the switch is unset or false", () => {
    expect(scheduledTasksDisabled({})).toBe(false);
    expect(scheduledTasksDisabled({ DISABLE_SCHEDULED_TASKS: "false" })).toBe(false);
    expect(scheduledTasksDisabled({ DISABLE_SCHEDULED_TASKS: "" })).toBe(false);
  });

  it("disables the tasks for true, in any case, with either prefix", () => {
    expect(scheduledTasksDisabled({ DISABLE_SCHEDULED_TASKS: "true" })).toBe(true);
    expect(scheduledTasksDisabled({ DISABLE_SCHEDULED_TASKS: " TRUE " })).toBe(true);
    expect(scheduledTasksDisabled({ NUXT_DISABLE_SCHEDULED_TASKS: "true" })).toBe(true);
  });
});
