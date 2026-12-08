import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { notifyCreditChange } from "../../../utils/api-v1/credits";
import {
  DuplicateCreditsMergeInput,
  DuplicateCreditsMergeReceipt,
} from "../../../utils/api-v1/duplicate-credits";
import { mergeDuplicateWorks } from "../../../utils/work-duplicates";

export const route = defineApiRoute({
  summary: "Merge a group of duplicate credits into one",
  description:
    "Send the survivor as `canonical_id` and every credit of the group from `GET /duplicate-credits` as `credit_ids`. " +
    "The other credits are deleted. Their votes move to the survivor (one per user, the latest). " +
    "`updates` sets the survivor's `performance`, `status`, `reviewed_status`, `note` or `character_name`; omitted fields keep the survivor's value. " +
    "A linked credit keeps its character, and an unlinked credit's role name may change spelling but not identity. " +
    "The merge is atomic. Merging cannot be undone through the API: the audit log keeps the deleted credits.",
  tags: ["Credits"],
  scope: "credits:merge",
  conflict:
    "The group changed since it was listed (a credit was added, edited into another role, or already merged): list it again.",
  unprocessable:
    "An update value is invalid or would change the role the credits are identified by.",
  params: v.object({}),
  query: v.object({}),
  body: DuplicateCreditsMergeInput,
  response: DuplicateCreditsMergeReceipt,
  handler: async ({ event, auth, body }) => {
    const result = await mergeDuplicateWorks(
      event,
      auth.userId,
      body.canonical_id,
      body.credit_ids,
      body.updates,
    );
    notifyCreditChange(event, auth.userId, {
      entity: "credit",
      entityId: result.canonicalId,
      path: "/admin/duplicates-work",
      detail: "Duplicate credits merged",
      context: `${result.mergedIds.length} merged into credit #${result.canonicalId} · ${result.preservedVotes} votes preserved`,
    });
    return {
      canonical_id: result.canonicalId,
      merged_ids: result.mergedIds,
      preserved_votes: result.preservedVotes,
      collapsed_votes: result.collapsedVotes,
    };
  },
});

export default route.handler;
