import { createEdgeCachingFetch } from "../utils/cache/edge-fetch";
import { getSqliteCache } from "../utils/cache/sqlite-store";

// Only a production Node server has a SQLite cache; Workers use Cloudflare's own edge cache.
export default defineNitroPlugin(() => {
  const store = getSqliteCache()?.http;
  if (store) globalThis.fetch = createEdgeCachingFetch(globalThis.fetch, store);
});
