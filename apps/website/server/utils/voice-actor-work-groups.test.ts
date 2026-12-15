import { describe, expect, it } from "vitest";
import {
  groupVoiceActorWorks,
  paginateVoiceActorWorks,
  paginateVoiceActorWorkItems,
  sliceVoiceActorWorkGroups,
  type VoiceActorWorkLike,
} from "@app/shared-logic";

type TestWork = VoiceActorWorkLike & { label: string };

function work(
  label: string,
  actorId?: number | null,
  actorName?: string,
  dataActorId?: number | null,
): TestWork {
  return {
    label,
    work: { actor_id: actorId },
    data: {
      actor: {
        id: dataActorId,
        name: actorName,
        profile_picture: `${label}.jpg`,
      },
    },
  };
}

describe("groupVoiceActorWorks", () => {
  it("keeps all works for one actor in one group, including more than 12", () => {
    const works = Array.from({ length: 13 }, (_, index) =>
      work(`work-${index + 1}`, 42, "Harrison Ford", 42),
    );

    const groups = groupVoiceActorWorks(works);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      key: "actor:42",
      actorId: 42,
      worksCount: 13,
    });
    expect(groups[0]?.works).toEqual(works);
  });

  it("keeps actors with the same name but different IDs separate", () => {
    const groups = groupVoiceActorWorks([
      work("first", 12, "Alex Lee", 12),
      work("second", 34, "Alex Lee", 34),
    ]);

    expect(groups.map((group) => group.key)).toEqual(["actor:12", "actor:34"]);
    expect(groups.map((group) => group.worksCount)).toEqual([1, 1]);
  });

  it("uses actor ID when display names differ and falls back to data actor ID", () => {
    const groups = groupVoiceActorWorks([
      work("first", 12, "Alex Lee", 12),
      work("second", 12, "Alexander Lee", 12),
      work("fallback-null", null, "Alex Lee", 12),
      work("fallback-zero", 0, "Alex Lee", 12),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.worksCount).toBe(4);
    expect(groups[0]?.actorId).toBe(12);
  });

  it("keeps unresolved works together without claiming actor identity", () => {
    const unresolvedWorks = [
      work("missing", null, "Unverified Actor One"),
      work("zero-primary", 0, "Unverified Actor Two", 0),
      work("negative", -1, "Unverified Actor Three", -1),
    ];
    const groups = groupVoiceActorWorks(unresolvedWorks);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      key: "actor:unknown",
      actorId: null,
      actor: {
        id: null,
        name: null,
        profile_picture: null,
      },
      worksCount: 3,
    });
    expect(groups[0]?.works).toEqual(unresolvedWorks);
  });

  it("sorts identified actors by full counts then name, placing unknown last regardless of count", () => {
    const works = [
      work("zulu-one", 20, "Zulu", 20),
      work("unknown-1", null),
      work("unknown-2", null),
      work("unknown-3", null),
      work("beta-one", 30, "Beta", 30),
      work("zulu-two", 20, "Zulu", 20),
      work("alpha-one", 10, "Alpha", 10),
      work("beta-two", 30, "Beta", 30),
    ];

    const groups = groupVoiceActorWorks(works);

    expect(groups.map((group) => group.key)).toEqual([
      "actor:30",
      "actor:20",
      "actor:10",
      "actor:unknown",
    ]);
    expect(groups.map((group) => group.worksCount)).toEqual([2, 2, 1, 3]);
  });

  it("sorts equal-count accented names with a fixed locale", () => {
    const groups = groupVoiceActorWorks([
      work("zoe", 3, "Zoë", 3),
      work("emile", 2, "Émile", 2),
      work("ake", 1, "Åke", 1),
    ]);

    expect(groups.map((group) => group.actor.name)).toEqual(["Åke", "Émile", "Zoë"]);
  });

  it("preserves input ordering inside each group", () => {
    const works = [
      work("later", 42, "Harrison Ford", 42),
      work("other", 9, "Other Actor", 9),
      work("earlier", 42, "Harrison Ford", 42),
    ];

    const groups = groupVoiceActorWorks(works);
    const harrison = groups.find((group) => group.actorId === 42);

    expect(harrison?.works.map((item) => item.label)).toEqual(["later", "earlier"]);
  });

  it("groups before pagination and counts groups in grouped mode", () => {
    const works = [
      ...Array.from({ length: 13 }, (_, index) =>
        work(`harrison-${index + 1}`, 42, "Harrison Ford", 42),
      ),
      ...Array.from({ length: 12 }, (_, index) =>
        work(`actor-${index + 1}`, index + 1, `Actor ${index + 1}`, index + 1),
      ),
    ];

    const result = paginateVoiceActorWorks(works, "grouped", 1, 12);

    expect(result.data).toHaveLength(12);
    expect(result.data[0]).toMatchObject({
      key: "actor:42",
      worksCount: 13,
    });
    expect(result.pagination).toMatchObject({
      page: 1,
      pageSize: 12,
      totalItems: 13,
      totalPages: 2,
    });

    const secondPage = paginateVoiceActorWorks(works, "grouped", 2, 12);
    expect(secondPage.data).toHaveLength(1);
    expect(secondPage.data[0]).toMatchObject({ worksCount: 1 });
    expect(secondPage.data[0]).not.toMatchObject({ key: "actor:42" });
  });

  it("keeps individual work pagination in list mode", () => {
    const works = Array.from({ length: 13 }, (_, index) =>
      work(`harrison-${index + 1}`, 42, "Harrison Ford", 42),
    );

    const result = paginateVoiceActorWorks(works, "list", 1, 12);

    expect(result.data).toHaveLength(12);
    expect(result.data[0]).toBe(works[0]);
    expect(result.pagination.totalItems).toBe(13);
    expect(result.pagination.totalPages).toBe(2);
  });
});

describe("prepared voice actor collections", () => {
  it("paginates existing groups without regrouping or changing their identities", () => {
    const works = Array.from({ length: 30 }, (_, index) =>
      work(`role-${index}`, index + 1, `Actor ${index}`, index + 1),
    );
    const groups = groupVoiceActorWorks(works);
    const first = paginateVoiceActorWorkItems(groups, 1, 12);
    const second = paginateVoiceActorWorkItems(groups, 2, 12);
    expect(first.data).toEqual(groups.slice(0, 12));
    expect(second.data[0]).toBe(groups[12]);
    expect(second.pagination).toEqual({ page: 2, pageSize: 12, totalItems: 30, totalPages: 3 });
  });

  it("bounds a large actor group and keeps all works reachable", () => {
    const works = Array.from({ length: 200 }, (_, index) => work(`role-${index}`, 42, "Actor", 42));
    const group = groupVoiceActorWorks(works)[0];
    expect(group).toBeDefined();
    if (!group) throw new Error("Missing actor group");
    const first = paginateVoiceActorWorkItems(group.works, 1, 8);
    const next = paginateVoiceActorWorkItems(group.works, 2, 8);
    const last = paginateVoiceActorWorkItems(group.works, 25, 8);
    expect(first.data).toHaveLength(8);
    expect(next.data[0]).toBe(works[8]);
    expect(last.data[7]).toBe(works[199]);
    expect(first.pagination.totalItems).toBe(200);
    expect(first.pagination.totalPages).toBe(25);
  });

  it("falls back to the first page and a valid size for unusable page inputs", () => {
    const items = Array.from({ length: 30 }, (_, index) => index);
    for (const page of [Number.NaN, 0, -2, 1.5]) {
      const result = paginateVoiceActorWorkItems(items, page, 12);
      expect(result.pagination.page).toBe(1);
      expect(result.data).toEqual(items.slice(0, 12));
    }
    for (const pageSize of [0, -1, Number.NaN, 2.5]) {
      const result = paginateVoiceActorWorkItems(items, 99, pageSize);
      expect(result.pagination).toEqual({ page: 3, pageSize: 12, totalItems: 30, totalPages: 3 });
      expect(result.data).toEqual(items.slice(24));
    }
  });
});

describe("sliceVoiceActorWorkGroups", () => {
  it("loads whole ordered actor groups without ever splitting a group across batches", () => {
    const works = [
      ...Array.from({ length: 15 }, (_, index) => work(`harrison-${index}`, 3, "Harrison Ford", 3)),
      ...Array.from({ length: 10 }, (_, index) => work(`bill-${index}`, 4, "Bill Murray", 4)),
      ...Array.from({ length: 8 }, (_, index) => work(`bruce-${index}`, 5, "Bruce Willis", 5)),
    ];
    const groups = groupVoiceActorWorks(works);

    const firstBatch = sliceVoiceActorWorkGroups(groups, 20);
    expect(
      firstBatch.map((group) => [group.actor.name, group.works.length, group.worksCount]),
    ).toEqual([
      ["Harrison Ford", 15, 15],
      ["Bill Murray", 10, 10],
    ]);

    const secondBatch = sliceVoiceActorWorkGroups(groups, 25 + 20);
    expect(
      secondBatch.map((group) => [group.actor.name, group.works.length, group.worksCount]),
    ).toEqual([
      ["Harrison Ford", 15, 15],
      ["Bill Murray", 10, 10],
      ["Bruce Willis", 8, 8],
    ]);
  });

  it("loads an oversized group in full and reveals subsequent groups on the next batch", () => {
    const works = [
      ...Array.from({ length: 80 }, (_, index) => work(`harrison-${index}`, 3, "Harrison Ford", 3)),
      ...Array.from({ length: 5 }, (_, index) => work(`bill-${index}`, 4, "Bill Murray", 4)),
    ];
    const groups = groupVoiceActorWorks(works);
    const firstBatch = sliceVoiceActorWorkGroups(groups, 30);

    expect(firstBatch).toHaveLength(1);
    expect(firstBatch[0]?.works).toHaveLength(80);
    expect(firstBatch[0]?.worksCount).toBe(80);

    const secondBatch = sliceVoiceActorWorkGroups(groups, 80 + 30);
    expect(secondBatch).toHaveLength(2);
    expect(secondBatch[1]?.works).toHaveLength(5);
  });
});
