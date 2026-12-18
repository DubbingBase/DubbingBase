import { InFlightLimiter, isLimitedRequest, maxInFlightFromEnv } from "../utils/load-shed";

const limiter = new InFlightLimiter(maxInFlightFromEnv(process.env));

export default defineEventHandler((event) => {
  if (import.meta.dev || process.env.E2E_TEST === "true") return;
  if (!isLimitedRequest(event, getRequestURL(event).pathname)) return;

  const release = limiter.tryAcquire();
  if (!release) {
    setResponseStatus(event, 503);
    setResponseHeader(event, "Retry-After", "5");
    setResponseHeader(event, "Cache-Control", "no-store");
    return "Service temporarily busy, please retry shortly.";
  }
  event.node.res.once("close", release);
});
