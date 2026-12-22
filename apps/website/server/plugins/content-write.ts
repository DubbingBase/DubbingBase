import { getRequestHeader, getRequestURL, getResponseStatus } from "h3";
import { readPath } from "@app/shared-logic";
import { isAnonymousCacheRequest } from "../utils/cache/public-pages";
import { mayAddContent } from "../utils/content-write";
import { noteContentWrite } from "../utils/db/known-content-ids";
import { asString } from "../utils/narrow";

// One place for every write route, so a new one cannot forget to refresh the known-id snapshot.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("beforeResponse", async (event) => {
    const anonymous = isAnonymousCacheRequest({
      cookieHeader: getRequestHeader(event, "cookie"),
      authorizationHeader: getRequestHeader(event, "authorization"),
      supabaseCookiePrefix: asString(
        readPath(useRuntimeConfig(event), "public", "supabase", "cookiePrefix"),
      ),
    });
    const request = {
      method: event.method,
      pathname: getRequestURL(event).pathname,
      status: getResponseStatus(event),
      anonymous,
    };
    if (mayAddContent(request)) await noteContentWrite();
  });
});
