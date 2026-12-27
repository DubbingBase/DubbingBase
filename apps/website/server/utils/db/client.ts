import { asString } from "../narrow";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { H3Event } from "h3";
import type { Database } from "@app/shared-logic";
import { optionalSupabaseFetch, resilientSupabaseFetch } from "./resilient-fetch";

let adminClient: SupabaseClient<Database> | null = null;
let optionalClient: SupabaseClient<Database> | null = null;

export function useSupabaseAdmin(event?: H3Event): SupabaseClient<Database> {
  adminClient ??= createAdminClient(resilientSupabaseFetch, event);
  return adminClient;
}

/** The admin client for reads that may fail without affecting the shared circuit breaker. */
export function useSupabaseOptionalAdmin(): SupabaseClient<Database> {
  optionalClient ??= createAdminClient(optionalSupabaseFetch);
  return optionalClient;
}

function createAdminClient(fetchImpl: typeof fetch, event?: H3Event): SupabaseClient<Database> {
  // Scheduled tasks pass a task event with no `context.nitro`, which makes the
  // event-scoped lookup throw; fall back to the shared runtime config there.
  const hasNitroContext =
    typeof event?.context === "object" && event.context !== null && "nitro" in event.context;
  const config = event && hasNitroContext ? useRuntimeConfig(event) : useRuntimeConfig();
  const url =
    asString(config.supabaseUrl) || process.env.SUPABASE_URL || process.env.NUXT_SUPABASE_URL || "";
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
  return createClient<Database>(url, key, { global: { fetch: fetchImpl } });
}
