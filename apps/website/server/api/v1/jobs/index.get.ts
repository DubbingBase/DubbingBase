import * as v from "valibot";
import { Job } from "../../../utils/api-v1/crew";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { useSupabaseAdmin } from "../../../utils/db/client";

export const route = defineApiRoute({
  summary: "List crew jobs",
  tags: ["Projects"],
  scope: "credits:read",
  params: v.object({}),
  query: v.object({}),
  response: v.object({ data: v.array(Job) }),
  handler: async ({ event }) => {
    const { data, error } = await useSupabaseAdmin(event)
      .from("jobs")
      .select("id, name")
      .order("id");
    if (error) throw error;
    return { data: v.parse(v.array(Job), data) };
  },
});

export default route.handler;
