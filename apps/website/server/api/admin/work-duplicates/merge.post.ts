import { z } from "zod";
import { defineAdminHandler } from "../../../utils/auth-handlers";
import { mergeDuplicateWorks, toAdminError } from "../../../utils/work-duplicates";

const editableValuesSchema = z
  .object({
    performance: z.string().nullable(),
    status: z.string().nullable(),
    reviewed_status: z.enum(["waiting", "accepted", "rejected"]).nullable(),
    note: z.string().nullable(),
    character_name: z.string().nullable(),
  })
  .strict();

const bodySchema = z
  .object({
    canonicalId: z.number().int().positive(),
    workIds: z.array(z.number().int().positive()).min(2).max(100),
    updates: editableValuesSchema,
  })
  .strict();

export default defineAdminHandler(async (event, admin) => {
  const parsedBody = bodySchema.safeParse(await readBody(event));
  if (!parsedBody.success) {
    throw createError({
      statusCode: 400,
      message: "Invalid duplicate merge input",
    });
  }

  const { canonicalId, workIds, updates } = parsedBody.data;
  try {
    return await mergeDuplicateWorks(event, admin.id, canonicalId, workIds, updates);
  } catch (error) {
    throw toAdminError(error);
  }
});
