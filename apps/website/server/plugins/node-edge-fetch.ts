import { createEdgeCachingFetch } from "../utils/cache/edge-fetch";
import { getSqliteCache } from "../utils/cache/sqlite-store";
import { createProviderBackoffFetch } from "../utils/provider-backoff";

// The pause for rate-limited providers wraps the network call. The HTTP cache (production only,
// it needs the SQLite store) sits above it, so cached answers are served during a pause.
export default defineNitroPlugin(() => {
  let wrapped = createProviderBackoffFetch(globalThis.fetch);
  const store = getSqliteCache()?.http;
  if (store) wrapped = createEdgeCachingFetch(wrapped, store);
  globalThis.fetch = wrapped;
});
