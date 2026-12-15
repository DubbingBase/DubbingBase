import { mountSuspended } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import ImageCropperDialog from "../../src/components/ImageCropperDialog.vue";

const mocks = vi.hoisted(() => ({ construct: vi.fn(), ready: vi.fn() }));

vi.mock("cropperjs", () => ({
  default: class {
    constructor() {
      mocks.construct();
    }
    getCropperImage() {
      return { $ready: mocks.ready };
    }
    destroy() {}
  },
}));

enableAutoUnmount(afterEach);
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("image cropper dialog", () => {
  it("keeps the initialized cropper ready across a render", async () => {
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL() {
          return "blob:https://example.test/qa";
        }
        static revokeObjectURL() {}
      },
    );
    mocks.ready.mockResolvedValue(undefined);
    await mountSuspended(ImageCropperDialog, {
      attachTo: document.body,
      props: { file: new File(["test"], "qa.png", { type: "image/png" }) },
    });
    await flushPromises();

    const apply = document.querySelector<HTMLButtonElement>('[data-testid="image-cropper-apply"]');
    expect(apply?.disabled).toBe(false);
    expect(mocks.construct).toHaveBeenCalledTimes(1);
  });

  it("shows a loading error rather than leaving the dialog silently disabled", async () => {
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL() {
          return "blob:https://example.test/qa";
        }
        static revokeObjectURL() {}
      },
    );
    mocks.ready.mockRejectedValue(new Error("Cannot decode"));
    await mountSuspended(ImageCropperDialog, {
      attachTo: document.body,
      props: { file: new File(["test"], "qa.png", { type: "image/png" }) },
    });
    await flushPromises();

    const dialog = document.querySelector('[data-testid="image-cropper-dialog"]');
    expect(dialog?.querySelector('[role="alert"]')?.textContent?.trim()).toBeTruthy();
    expect(
      dialog?.querySelector<HTMLButtonElement>('[data-testid="image-cropper-apply"]')?.disabled,
    ).toBe(true);
    expect(mocks.construct).toHaveBeenCalledTimes(1);
  });
});
