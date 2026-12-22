/** Mutating routes that never add an id themselves, or already invalidate when they do. */
const IGNORED_PATHS = new Set([
  "/api/admin/wikipedia-credit-review",
  "/api/internal-media-create",
  "/api/link-voice-actor",
  "/api/media-queue",
  "/api/process-media-queue",
  "/api/save-dubbing-project",
  "/api/submit-task-answer",
]);
const MUTATIONS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface ContentWriteRequest {
  method: string;
  pathname: string;
  status: number;
  /** Whether a user or an API token was verified; a credential header alone proves nothing. */
  authenticated: boolean;
}

/** True when a response may mean that a new media or actor now has data. */
export function mayAddContent({
  method,
  pathname,
  status,
  authenticated,
}: ContentWriteRequest): boolean {
  return (
    authenticated &&
    status < 300 &&
    MUTATIONS.has(method) &&
    pathname.startsWith("/api/") &&
    !IGNORED_PATHS.has(pathname)
  );
}
