import { isRecord } from "@app/shared-logic";
import { renderSSRHead } from "@unhead/vue/server";
import { injectHead } from "#imports";

/** The serialized head tags of the mounted page. */
export async function readHeadTags(): Promise<string> {
  return (await renderSSRHead(injectHead())).headTags;
}

/** Every JSON-LD node the mounted page registered in the head, flattened out of top-level arrays. */
export async function readJsonLd(): Promise<Record<string, unknown>[]> {
  const headTags = await readHeadTags();
  const container = document.createElement("div");
  container.innerHTML = headTags;
  const nodes: Record<string, unknown>[] = [];
  for (const script of container.querySelectorAll('script[type="application/ld+json"]')) {
    const parsed: unknown = JSON.parse(script.textContent ?? "null");
    for (const node of Array.isArray(parsed) ? parsed : [parsed]) {
      if (isRecord(node)) nodes.push(node);
    }
  }
  return nodes;
}
