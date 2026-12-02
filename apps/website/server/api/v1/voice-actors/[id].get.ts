import * as v from "valibot";
import { setHeader } from "h3";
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
  description:
    "An ID retired by a merge resolves to the current surviving record and returns its path in Content-Location.",
  tags: ["Voice actors"],
  scope: "voice-actors:read",
  params: v.object({ id: positiveId }),
  query: v.object({}),
  response: VoiceActor,
  handler: async ({ event, params }) => {
    const supabase = useSupabaseAdmin(event);
    const getActor = (id: number) =>
      supabase.from("voice_actors").select(VOICE_ACTOR_COLUMNS).eq("id", id).maybeSingle();
    const { data, error } = await getActor(params.id);
    if (error) throw error;
    if (data) return withPictureCredit(supabase, v.parse(VoiceActorRecord, data));

    const { data: survivorId, error: aliasError } = await supabase.rpc(
      "find_voice_actor_merge_survivor",
      { p_id: params.id },
    );
    if (aliasError) throw aliasError;
    if (survivorId === null) throw new ApiError(404, "not_found", "Voice actor not found.");
    const { data: survivor, error: survivorError } = await getActor(survivorId);
    if (survivorError) throw survivorError;
    if (!survivor) throw new ApiError(404, "not_found", "Voice actor not found.");
    setHeader(event, "Content-Location", `/api/v1/voice-actors/${survivorId}`);
    return withPictureCredit(supabase, v.parse(VoiceActorRecord, survivor));
  },
});

export default route.handler;
