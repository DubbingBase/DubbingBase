import { asString } from "../narrow";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { H3Event } from "h3";
import type { Database } from "@app/shared-logic";
import { resilientSupabaseFetch } from "./resilient-fetch";

let adminClient: SupabaseClient<Database> | null = null;

export function useSupabaseAdmin(event?: H3Event): SupabaseClient<Database> {
  if (!adminClient) {
    // Scheduled tasks pass a task event with no `context.nitro`, which makes the
    // event-scoped lookup throw; fall back to the shared runtime config there.
    const hasNitroContext =
      typeof event?.context === "object" && event.context !== null && "nitro" in event.context;
    const config = event && hasNitroContext ? useRuntimeConfig(event) : useRuntimeConfig();
    const url =
      asString(config.supabaseUrl) ||
      process.env.SUPABASE_URL ||
      process.env.NUXT_SUPABASE_URL ||
      "";
    const key =
      asString(config.supabaseSecretKey) ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.NUXT_SUPABASE_SECRET_KEY ||
      "";
    if (!url) {
      throw new Error(
        "Supabase URL is not configured. Set NUXT_SUPABASE_URL or supabaseUrl in runtimeConfig.",
      );
    }
    adminClient = createClient<Database>(url, key, { global: { fetch: resilientSupabaseFetch } });
  }
  return adminClient;
}
