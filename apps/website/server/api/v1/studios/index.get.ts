import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { Studio, STUDIO_COLUMNS, StudioRecord } from "../../../utils/api-v1/studios";
import { positiveId } from "../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../utils/db/client";

const MAX_LIMIT = 100;

export const route = defineApiRoute({
  summary: "List dubbing studios",
  description:
    "Studios by ascending id. Use `q` to search by name (every word of it, case-insensitively) and send the studio's `id` as `studio_id` to `PATCH /projects/{projectId}`.",
  tags: ["Projects"],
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
      "25",
    ),
    after: v.optional(positiveId),
    q: v.optional(v.pipe(v.string(), v.trim(), v.minLength(2), v.maxLength(100))),
  }),
  response: v.object({
    data: v.array(Studio),
    /** Pass as `after` to get the next page; null on the last page. */
    next_cursor: v.nullable(v.string()),
  }),
  handler: async ({ event, query }) => {
    let builder = useSupabaseAdmin(event)
      .from("companies")
      .select(STUDIO_COLUMNS)
      .contains("roles", ["studio"])
      .order("id", { ascending: true })
      .limit(query.limit + 1);
    if (query.after !== undefined) builder = builder.gt("id", query.after);
    // Only letters, digits, spaces, hyphens and apostrophes reach the filter, so the text
    // cannot add its own conditions to the `ilike` expression.
    const words = (query.q ?? "")
      .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
      .split(/\s+/)
      .filter(Boolean);
    for (const word of words) builder = builder.ilike("name", `%${word}%`);
    const { data, error } = await builder;
    if (error) throw error;
    const rows = v.parse(v.array(StudioRecord), data);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      data: page,
      next_cursor: rows.length > query.limit && last ? String(last.id) : null,
    };
  },
});

export default route.handler;
