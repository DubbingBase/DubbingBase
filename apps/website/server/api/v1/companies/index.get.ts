import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { Company, companyRole } from "../../../utils/api-v1/companies";
import { positiveId } from "../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../utils/db/client";

const MAX_LIMIT = 100;

export const route = defineApiRoute({
  summary: "List companies",
  description:
    "Dubbing studios, toy makers and publishers, by ascending id; filter with `role`. Use `q` to search by name (every word of it, case-insensitively). " +
    "Send a company's `id` in `companies` to `PATCH /projects/{projectId}`, with its role on that project.",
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
    role: v.optional(companyRole),
    q: v.optional(v.pipe(v.string(), v.trim(), v.minLength(2), v.maxLength(100))),
  }),
  response: v.object({
    data: v.array(Company),
    /** Pass as `after` to get the next page; null on the last page. */
    next_cursor: v.nullable(v.string()),
  }),
  handler: async ({ event, query }) => {
    let builder = useSupabaseAdmin(event)
      .from("companies")
      .select("id, name, country, city, website_url, roles")
      .order("id", { ascending: true })
      .limit(query.limit + 1);
    if (query.role !== undefined) builder = builder.contains("roles", [query.role]);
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
    const rows = v.parse(v.array(Company), data);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      data: page,
      next_cursor: rows.length > query.limit && last ? String(last.id) : null,
    };
  },
});

export default route.handler;
