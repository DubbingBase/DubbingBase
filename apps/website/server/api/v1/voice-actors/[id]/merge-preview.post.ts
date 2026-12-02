import * as v from "valibot";
import { MergePreviewInput, VoiceActorMergePreview } from "../../../../../shared/voice-actor-merge";
import { defineApiRoute } from "../../../../utils/api-v1/define";
import { positiveId } from "../../../../utils/api-v1/voice-actors";
import { previewVoiceActorMerge } from "../../../../utils/voice-actor-merge";

export const route = defineApiRoute({
  summary: "Preview a voice actor merge",
  description:
    "The path identifies the survivor. For each field, options contain non-empty values and their source actor IDs. A field without a conflict uses the first option automatically. A field with a conflict requires a source choice. Review the effects and blockers before applying. This operation makes no changes.",
  tags: ["Voice actors"],
  scope: "voice-actors:read",
  params: v.object({ id: positiveId }),
  query: v.object({}),
  body: MergePreviewInput,
  notFound: "One or more voice actors in the preview do not exist.",
  response: VoiceActorMergePreview,
  handler: ({ event, params, body }) => previewVoiceActorMerge(event, params.id, body.duplicateIds),
});

export default route.handler;
