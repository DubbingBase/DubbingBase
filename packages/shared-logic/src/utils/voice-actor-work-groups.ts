export type VoiceActorWorkLike = {
  work?: { actor_id?: number | null } | null;
  data?: {
    actor?: {
      id?: number | null;
      name?: string | null;
      profile_picture?: string | null;
    } | null;
  } | null;
};

export type VoiceActorWorkGroup<T extends VoiceActorWorkLike> = {
  key: string;
  actorId: number | null;
  actor: {
    id: number | null;
    name: string | null;
    profile_picture: string | null;
  };
  works: T[];
  worksCount: number;
};

export type VoiceActorWorksPageItem<T extends VoiceActorWorkLike> = T | VoiceActorWorkGroup<T>;

function positiveActorId(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function groupVoiceActorWorks<T extends VoiceActorWorkLike>(
  works: readonly T[],
): VoiceActorWorkGroup<T>[] {
  const groups = new Map<string, VoiceActorWorkGroup<T>>();

  for (const work of works) {
    const actorId = positiveActorId(work.work?.actor_id) ?? positiveActorId(work.data?.actor?.id);
    const key = actorId === null ? "actor:unknown" : `actor:${actorId}`;
    const actorName = work.data?.actor?.name?.trim() || null;
    const profilePicture = work.data?.actor?.profile_picture || null;
    const group = groups.get(key);

    if (group) {
      group.works.push(work);
      group.worksCount += 1;
      if (actorId !== null) {
        if (!group.actor.name && actorName) group.actor.name = actorName;
        if (!group.actor.profile_picture && profilePicture) {
          group.actor.profile_picture = profilePicture;
        }
      }
      continue;
    }

    groups.set(key, {
      key,
      actorId,
      actor: {
        id: actorId,
        name: actorId === null ? null : actorName,
        profile_picture: actorId === null ? null : profilePicture,
      },
      works: [work],
      worksCount: 1,
    });
  }

  return Array.from(groups.values()).sort((left, right) => {
    // Keep identified actors ahead of unresolved/unknown credits regardless of count.
    if (left.actorId === null && right.actorId !== null) return 1;
    if (left.actorId !== null && right.actorId === null) return -1;

    const countOrder = right.worksCount - left.worksCount;
    if (countOrder !== 0) return countOrder;

    const nameOrder = (left.actor.name || "").localeCompare(right.actor.name || "", "en");
    if (nameOrder !== 0) return nameOrder;

    return (left.actorId || 0) - (right.actorId || 0);
  });
}

/**
 * Selects whole ordered actor groups until the visible work count reaches at
 * least `limit`, never splitting a group across batches.
 */
export function sliceVoiceActorWorkGroups<T extends VoiceActorWorkLike>(
  groups: readonly VoiceActorWorkGroup<T>[],
  limit: number,
): VoiceActorWorkGroup<T>[] {
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  if (safeLimit === 0) return [];

  const visibleGroups: VoiceActorWorkGroup<T>[] = [];
  let loadedWorks = 0;

  for (const group of groups) {
    if (loadedWorks >= safeLimit) break;
    visibleGroups.push(group);
    loadedWorks += group.works.length;
  }

  return visibleGroups;
}

export function paginateVoiceActorWorks<T extends VoiceActorWorkLike>(
  works: readonly T[],
  view: "grouped" | "list",
  page: number,
  pageSize: number,
): {
  data: VoiceActorWorksPageItem<T>[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
} {
  const items = view === "grouped" ? groupVoiceActorWorks(works) : works;
  return paginateVoiceActorWorkItems<VoiceActorWorksPageItem<T>>(items, page, pageSize);
}

/** Paginate an already prepared collection without rebuilding actor groups. */
export function paginateVoiceActorWorkItems<T>(
  items: readonly T[],
  page: number,
  pageSize: number,
) {
  const safePageSize = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 12;
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const currentPage = Math.min(safePage, totalPages);
  const start = (currentPage - 1) * safePageSize;

  return {
    data: items.slice(start, start + safePageSize),
    pagination: {
      page: currentPage,
      pageSize: safePageSize,
      totalItems,
      totalPages,
    },
  };
}
