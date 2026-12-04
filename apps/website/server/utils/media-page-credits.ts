import { isRecord } from "@app/shared-logic";

function pickFields(value: Record<string, unknown>, fields: readonly string[]) {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    if (field in value) result[field] = value[field];
  }
  return result;
}

export function mediaPageMovieCredits(credits: unknown) {
  const cast = isRecord(credits) && Array.isArray(credits.cast) ? credits.cast : [];
  return {
    cast: cast
      .filter(isRecord)
      .map((member) => pickFields(member, ["id", "name", "profile_path", "character", "cast_id"])),
  };
}

// The show page needs credit IDs to look up saved TVDB role references.
export function mediaPageAggregateCredits(credits: unknown, includeCreditIds = false) {
  const cast = isRecord(credits) && Array.isArray(credits.cast) ? credits.cast : [];
  const roleFields = includeCreditIds
    ? ["character", "episode_count", "credit_id"]
    : ["character", "episode_count"];
  return {
    cast: cast.filter(isRecord).map((member) => ({
      ...pickFields(member, ["id", "name", "profile_path", "character"]),
      ...(Array.isArray(member.roles)
        ? {
            roles: member.roles.filter(isRecord).map((role) => pickFields(role, roleFields)),
          }
        : {}),
    })),
  };
}
