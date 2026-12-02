import { createClient } from "@supabase/supabase-js";
import type { Database } from "@app/shared-logic";
import { describe, expect, it } from "vitest";
import { isLinkedToVoiceActor, isVoiceActorClaimed } from "./voice-actor-claim";

/** A real Supabase client whose network is replaced, so the queries it builds are what is asserted. */
function clientAnswering(respond: (url: URL) => Response) {
  const requests: URL[] = [];
  const client = createClient<Database>("http://localhost:54321", "test-key", {
    global: {
      fetch: async (input) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        requests.push(url);
        return respond(url);
      },
    },
  });
  return { client, requests };
}

function counted(total: number): Response {
  return new Response(null, { status: 200, headers: { "content-range": `*/${total}` } });
}

function rows(body: unknown[]): Response {
  return Response.json(body);
}

describe("isVoiceActorClaimed", () => {
  it("is true when at least one account is linked, asking only about this voice actor", async () => {
    const { client, requests } = clientAnswering(() => counted(1));
    await expect(isVoiceActorClaimed(client, 41)).resolves.toBe(true);
    expect(requests[0]?.pathname).toBe("/rest/v1/user_voice_actor_links");
    expect(requests[0]?.searchParams.get("voice_actor_id")).toBe("eq.41");
  });

  it("is false when nobody is linked", async () => {
    const { client } = clientAnswering(() => counted(0));
    await expect(isVoiceActorClaimed(client, 41)).resolves.toBe(false);
  });

  it("surfaces a database error instead of reporting a profile as unclaimed", async () => {
    const { client } = clientAnswering(
      () => new Response(null, { status: 500, statusText: "Internal Server Error" }),
    );
    await expect(isVoiceActorClaimed(client, 41)).rejects.toBeDefined();
  });
});

describe("isLinkedToVoiceActor", () => {
  it("matches on both the account and the voice actor", async () => {
    const { client, requests } = clientAnswering(() => rows([{ id: "link-1" }]));
    await expect(isLinkedToVoiceActor(client, "user-1", 41)).resolves.toBe(true);
    expect(requests[0]?.searchParams.get("user_id")).toBe("eq.user-1");
    expect(requests[0]?.searchParams.get("voice_actor_id")).toBe("eq.41");
  });

  it("is false without a link", async () => {
    const { client } = clientAnswering(() => rows([]));
    await expect(isLinkedToVoiceActor(client, "user-1", 41)).resolves.toBe(false);
  });
});
