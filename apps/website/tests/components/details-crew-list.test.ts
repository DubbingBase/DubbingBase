import { mountSuspended } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import DetailsCrewList from "../../src/components/layout/details/DetailsCrewList.vue";
import { MEDIA_CAST_PAGE_SIZE } from "../../src/utils/media-cast";

enableAutoUnmount(afterEach);

function crew(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    job: { id: 1, name: "Direction Artistique" },
    person: {
      id: 1000 + index,
      firstname: "Person",
      lastname: String(index).padStart(3, "0"),
      profile_picture: null,
      has_credits: index % 2 === 0,
    },
  }));
}

describe("DetailsCrewList", () => {
  it("renders one bounded page of crew cards, however large the crew", async () => {
    const size = MEDIA_CAST_PAGE_SIZE * 3 + 5;
    const list = await mountSuspended(DetailsCrewList, { props: { crew: crew(size) } });

    expect(list.findAll("a[aria-label^='Person']").length).toBeLessThanOrEqual(
      MEDIA_CAST_PAGE_SIZE,
    );
    expect(list.text()).toContain("Person 000");
    expect(list.text()).not.toContain(`Person ${String(size - 1).padStart(3, "0")}`);
  });

  it("links a person to their voice-actor page only when they have voiced credits", async () => {
    const list = await mountSuspended(DetailsCrewList, { props: { crew: crew(2) } });

    expect(list.find('a[href="/voice-actor/1000"]').exists()).toBe(true);
    expect(list.find('a[href="/voice-actor/1001"]').exists()).toBe(false);
  });
});
