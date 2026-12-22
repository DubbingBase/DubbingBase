import { getRequestURL, getResponseStatus } from "h3";
import { mayAddContent } from "../utils/content-write";
import { noteContentWrite } from "../utils/db/known-content-ids";

// One place for every write route, so a new one cannot forget to refresh the known-id snapshot.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("beforeResponse", async (event) => {
    const request = {
      method: event.method,
      pathname: getRequestURL(event).pathname,
      status: getResponseStatus(event),
      authenticated: Boolean(event.context.user || event.context.apiTokenVerified),
    };
    if (mayAddContent(request)) await noteContentWrite();
  });
});
