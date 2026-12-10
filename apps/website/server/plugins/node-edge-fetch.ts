import { createEdgeCachingFetch } from "../utils/cache/edge-fetch";
import { getSqliteCache } from "../utils/cache/sqlite-store";

// Only a production server has a SQLite cache; development and tests fetch uncached.
export default defineNitroPlugin(() => {
  const store = getSqliteCache()?.http;
  if (store) globalThis.fetch = createEdgeCachingFetch(globalThis.fetch, store);
});
