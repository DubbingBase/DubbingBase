/** Only issuer-controlled app_metadata, never editable profile/user_metadata. */
export function canEditCatalog(metadata: Record<string, unknown> | undefined | null): boolean {
  return metadata?.role === "admin" || (metadata?.trusted === true && metadata.blocked !== true);
}
