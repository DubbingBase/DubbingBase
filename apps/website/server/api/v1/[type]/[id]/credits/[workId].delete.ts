import { getHeader } from "h3";
import * as v from "valibot";
import { defineApiRoute } from "../../../../../utils/api-v1/define";
import { ApiError } from "../../../../../utils/api-v1/errors";
import {
  creditCastRank,
  creditCharacterName,
  creditEtag,
  notifyCreditChange,
  requireCredit,
} from "../../../../../utils/api-v1/credits";
import { mediaKey, mediaLabel, mediaSegment, sitePath } from "../../../../../utils/api-v1/media";
import { positiveId } from "../../../../../utils/api-v1/voice-actors";
import { deleteWorkCredit } from "../../../../../utils/work-duplicates";

export const route = defineApiRoute({
  summary: "Delete a credit",
  description:
    "Deletes the credit and the votes on it. The deleted credit and its votes are kept in the audit log. " +
    "Prefer `PATCH` to correct a credit (it keeps its ID and history) and `POST /duplicate-credits/merge` for duplicates. " +
    "Send the credit's `ETag` as `If-Match` and a credit changed in the meantime is refused with 412. " +
    "A repeated delete returns 404, so a client that lost the response should read the credit to find out.",
  tags: ["Credits"],
  scope: "credits:delete",
  notFound: "No credit with this ID under this media (or it was already deleted).",
  params: v.object({ type: mediaSegment, id: positiveId, workId: positiveId }),
  query: v.object({}),
  response: v.object({
    /** The deleted credit. */
    id: v.number(),
    deleted: v.literal(true),
    /** The audit log entry that keeps the deleted credit and its votes. */
    audit_id: v.string(),
  }),
  handler: async ({ event, auth, params }) => {
    const key = mediaKey(params.type, params.id);
    const row = await requireCredit(event, key, params.workId);
    const etag = creditEtag(row.updated_at, creditCastRank(row));
    const ifMatch = getHeader(event, "if-match");
    if (ifMatch !== undefined && ifMatch !== etag) {
      throw new ApiError(
        412,
        "precondition_failed",
        "The credit changed since you read it; read it again and retry.",
        { ETag: etag },
      );
    }
    const receipt = await deleteWorkCredit(
      event,
      auth.userId,
      crypto.randomUUID(),
      params.workId,
      row.updated_at,
    );
    const mediaPath = sitePath(key.segment, key.contentId);
    const performer = row.voice_actors
      ? `${row.voice_actors.firstname} ${row.voice_actors.lastname}`.trim()
      : null;
    const credit = [performer, creditCharacterName(row)].filter(Boolean).join(" → ");
    notifyCreditChange(event, auth.userId, {
      entityId: params.workId,
      subject: mediaLabel(key.segment, key.contentId),
      media: key,
      detail: "Credit removed",
      context: [credit || `Credit #${params.workId}`, row.dubbing_projects?.language]
        .filter(Boolean)
        .join(" · "),
      path:
        row.dubbing_project_id === undefined
          ? mediaPath
          : `${mediaPath}?dub=${row.dubbing_project_id}`,
      tone: "removal",
    });
    return { id: receipt.workId, deleted: true as const, audit_id: receipt.auditId };
  },
});

export default route.handler;
