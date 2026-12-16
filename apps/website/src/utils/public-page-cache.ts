import type { H3Event } from "h3";
import type { PublicDetailData } from "../../shared/public-detail-data";

/** Keep an SSR error or partial result from replenishing the shared HTML cache. */
export function disablePublicPageCache(event?: H3Event): void {
  if (import.meta.server) {
    const request = event ?? useRequestEvent();
    if (request) request.context.disablePublicPageCache = true;
  }
}

/** Share the loaded projection with the response policy after SSR. */
export function setPublicDetailData(data: PublicDetailData, event?: H3Event): void {
  if (import.meta.server) {
    const request = event ?? useRequestEvent();
    if (request) Object.assign((request.context.publicDetailData ??= {}), data);
  }
}
