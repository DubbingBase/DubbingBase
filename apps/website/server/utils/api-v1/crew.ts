import * as v from "valibot";

export const Job = v.object({ id: v.number(), name: v.string() });

const catalogId = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

export const Assignment = v.strictObject({ job_id: catalogId, person_id: catalogId });

export const CrewCredit = v.object({
  id: v.number(),
  ...Assignment.entries,
  job: Job,
  person: v.object({ id: v.number(), firstname: v.string(), lastname: v.string() }),
});
