import * as v from "valibot";
import { defineAdminHandler } from "../../utils/auth-handlers";
import { setNoCacheHeaders } from "../../utils/cache/http";
import { scanDuplicateWorkGroups, toAdminError } from "../../utils/work-duplicates";

const querySchema = v.object({
  after: v.optional(v.pipe(v.string(), v.regex(/^\d+$/), v.transform(Number)), "0"),
  limit: v.optional(
    v.pipe(v.string(), v.regex(/^\d+$/), v.transform(Number), v.minValue(1), v.maxValue(100)),
    "20",
  ),
});

export default defineAdminHandler(async (event) => {
  setNoCacheHeaders(event);
  const query = v.safeParse(querySchema, getQuery(event));
  if (!query.success) {
    throw createError({
      statusCode: 400,
      message: "Invalid duplicate scan cursor",
    });
  }
  try {
    return await scanDuplicateWorkGroups(event, query.output.after, query.output.limit);
  } catch (error) {
    throw toAdminError(error);
  }
});
