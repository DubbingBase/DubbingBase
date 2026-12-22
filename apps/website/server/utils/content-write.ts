/** Mutating routes that never add an id themselves, or already invalidate when they do. */
const IGNORED_PATHS = new Set(["/api/media-queue", "/api/process-media-queue"]);
const MUTATIONS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface ContentWriteRequest {
  method: string;
  pathname: string;
  status: number;
  /** Whether the request carried no credentials; anonymous requests cannot write content. */
  anonymous: boolean;
}

/** True when a response may mean that a new media or actor now has data. */
export function mayAddContent({
  method,
  pathname,
  status,
  anonymous,
}: ContentWriteRequest): boolean {
  return (
    !anonymous &&
    status < 300 &&
    MUTATIONS.has(method) &&
    pathname.startsWith("/api/") &&
    !IGNORED_PATHS.has(pathname)
  );
}
