import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import ProgressiveResponsiveGrid from "./ProgressiveResponsiveGrid.vue";

const mockT = (key: string, params?: Record<string, unknown>) =>
  params?.remaining !== undefined ? `${key}:${params.remaining}` : key;

describe("ProgressiveResponsiveGrid", () => {
  it("renders bounded batches internally and hides the button once everything is visible", async () => {
    const items = Array.from({ length: 5 }, (_, index) => ({ id: index + 1 }));
    const wrapper = mount(ProgressiveResponsiveGrid, {
      props: { items, batchSize: 2 },
      slots: { default: ({ item }) => `item-${item.id};` },
      global: { mocks: { $t: mockT } },
    });

    expect(wrapper.findAll("nav")).toHaveLength(0);
    expect(wrapper.text()).toContain("item-2;");
    expect(wrapper.text()).not.toContain("item-3;");
    expect(wrapper.get("button").text()).toContain("common.showMoreRemaining:3");

    await wrapper.get("button").trigger("click");
    expect(wrapper.text()).toContain("item-4;");
    expect(wrapper.text()).not.toContain("item-5;");
    expect(wrapper.get("button").text()).toContain("common.showMoreRemaining:1");
    expect(wrapper.emitted("showMore")).toEqual([[4]]);

    await wrapper.get("button").trigger("click");
    expect(wrapper.text()).toContain("item-5;");
    expect(wrapper.find("button").exists()).toBe(false);
  });

  it("supports externally sliced collections and respects the loading state", async () => {
    const wrapper = mount(ProgressiveResponsiveGrid, {
      props: {
        items: [{ id: 1 }, { id: 2 }],
        totalItems: 10,
        batchSize: 2,
        loading: false,
      },
      slots: { default: ({ item }) => `item-${item.id};` },
      global: { mocks: { $t: mockT } },
    });

    expect(wrapper.get("button").text()).toContain("common.showMoreRemaining:8");
    await wrapper.get("button").trigger("click");
    expect(wrapper.emitted("showMore")).toEqual([[4]]);

    await wrapper.setProps({ loading: true });
    await wrapper.get("button").trigger("click");
    expect(wrapper.emitted("showMore")).toEqual([[4]]);
  });

  it("resets its visible batch when an internally managed collection is replaced", async () => {
    const first = Array.from({ length: 6 }, (_, index) => ({ id: index + 1 }));
    const second = Array.from({ length: 6 }, (_, index) => ({ id: index + 101 }));
    const wrapper = mount(ProgressiveResponsiveGrid, {
      props: { items: first, batchSize: 2 },
      slots: { default: ({ item }) => `item-${item.id};` },
      global: { mocks: { $t: mockT } },
    });

    await wrapper.get("button").trigger("click");
    expect(wrapper.text()).toContain("item-4;");

    await wrapper.setProps({ items: second });
    expect(wrapper.text()).toContain("item-102;");
    expect(wrapper.text()).not.toContain("item-103;");
  });
});
