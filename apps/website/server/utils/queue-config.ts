import { asString } from "./narrow";
import { hasGoogleApiKey } from "./llm";

export type ConfiguredQueueName = "wiki_scan" | "wiki_extract";

/**
 * Names of the secrets a queue cannot run without. A missing one is a deployment problem that
 * fails every request the same way, so the worker must not read (and burn attempts on) requests
 * until it is fixed.
 */
export function missingQueueConfig(queue: ConfiguredQueueName): string[] {
  if (queue === "wiki_scan") {
    const config = useRuntimeConfig();
    return asString(config.tmdbApiKey) ? [] : ["NUXT_TMDB_API_KEY"];
  }
  return hasGoogleApiKey() ? [] : ["NUXT_GOOGLE_AI_KEY"];
}

export function missingConfigByQueue(): Record<ConfiguredQueueName, string[]> {
  return {
    wiki_scan: missingQueueConfig("wiki_scan"),
    wiki_extract: missingQueueConfig("wiki_extract"),
  };
}
