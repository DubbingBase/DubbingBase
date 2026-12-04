import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import {
  DuplicateCreditGroup,
  toDuplicateCreditGroups,
} from "../../../utils/api-v1/duplicate-credits";
import { scanDuplicateWorkGroups } from "../../../utils/work-duplicates";

const MAX_LIMIT = 100;

export const route = defineApiRoute({
  summary: "List duplicate credit groups",
  description:
    "Groups of credits that are one role twice: the same dubbing project, voice actor, cast ID and character (a linked character, otherwise the normalised role name). " +
    "Review a group, then merge it with `POST /duplicate-credits/merge`. Groups are ordered by ID, oldest first. Makes no changes.",
  tags: ["Credits"],
  scope: "credits:read",
  params: v.object({}),
  query: v.object({
    limit: v.optional(
      v.pipe(
        v.string(),
        v.regex(/^\d+$/),
        v.transform(Number),
        v.minValue(1),
        v.maxValue(MAX_LIMIT),
      ),
      "20",
    ),
    /** The previous page's `next_cursor`. */
    after: v.optional(v.pipe(v.string(), v.regex(/^\d+$/))),
  }),
  response: v.object({
    data: v.array(DuplicateCreditGroup),
    /** Pass as `after` to get the next page; null on the last page. */
    next_cursor: v.nullable(v.string()),
    /** Duplicate groups left in the whole database. */
    total_groups: v.number(),
  }),
  handler: async ({ event, query }) => {
    const page = await scanDuplicateWorkGroups(event, Number(query.after ?? 0), query.limit);
    return {
      data: toDuplicateCreditGroups(page),
      next_cursor: page.nextCursor === null ? null : String(page.nextCursor),
      total_groups: page.totalGroups,
    };
  },
});

export default route.handler;
