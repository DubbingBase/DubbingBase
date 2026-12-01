import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { ApiError } from "../../../utils/api-v1/errors";
import {
  VoiceActor,
  VoiceActorRecord,
  VOICE_ACTOR_COLUMNS,
  positiveId,
  withPictureCredit,
} from "../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../utils/db/client";

export const route = defineApiRoute({
  summary: "Get a voice actor",
  tags: ["Voice actors"],
  scope: "voice-actors:read",
  params: v.object({ id: positiveId }),
  query: v.object({}),
  response: VoiceActor,
  handler: async ({ event, params }) => {
    const supabase = useSupabaseAdmin(event);
    const { data, error } = await supabase
      .from("voice_actors")
      .select(VOICE_ACTOR_COLUMNS)
      .eq("id", params.id)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new ApiError(404, "not_found", "Voice actor not found.");
    return withPictureCredit(supabase, v.parse(VoiceActorRecord, data));
  },
});

export default route.handler;
