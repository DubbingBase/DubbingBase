import { asString } from "../utils/narrow";

// Liveness probe for uptime checks: no database call and nothing secret.
export default defineEventHandler(() => ({
  status: "ok",
  version: asString(useRuntimeConfig().appVersion),
}));
