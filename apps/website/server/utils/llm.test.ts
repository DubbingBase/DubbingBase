import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const schema = z.object({
  items: z.array(z.object({ name: z.string(), role: z.string().nullable() })),
});

function jsonResponse(payload: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

describe("llmGenerateObject", () => {
  const fetchMock = vi.fn<typeof fetch>();

  let llmGenerateObject: typeof import("./llm").llmGenerateObject;
  let areAllLlmQuotasExhausted: typeof import("./llm").areAllLlmQuotasExhausted;

  beforeEach(async () => {
    Object.assign(useRuntimeConfig(), {
      googleAiKey: "test-key",
      geminiModels: "m1,m2",
      cloudflareAiWorkerKey: "",
      cloudflareAccountId: "",
    });
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();
    ({ llmGenerateObject, areAllLlmQuotasExhausted } = await import("./llm"));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function configureWorkersAi() {
    Object.assign(useRuntimeConfig(), {
      cloudflareAiWorkerKey: "test-workers-key",
      cloudflareAccountId: "a".repeat(32),
    });
  }

  function mockGeminiQuotaExhausted() {
    fetchMock.mockImplementationOnce(async () => jsonResponse({}, { status: 429 }));
    fetchMock.mockImplementationOnce(async () => jsonResponse({}, { status: 429 }));
  }

  it("sends a structured-output request and validates the JSON answer", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        candidates: [{ content: { parts: [{ text: '{"items":[{"name":"A","role":null}]}' }] } }],
        usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 5, totalTokenCount: 8 },
      }),
    );

    const result = await llmGenerateObject("prompt", schema, {
      systemInstruction: "system",
      temperature: 0,
    });

    expect(result.data).toEqual({ items: [{ name: "A", role: null }] });
    expect(result.model).toBe("Gemini (m1)");
    expect(result.usage).toEqual({ inputTokens: 3, outputTokens: 5, totalTokens: 8 });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/m1:generateContent",
    );
    expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("test-key");
    const body = JSON.parse(String(init?.body));
    expect(body.systemInstruction.parts[0].text).toBe("system");
    expect(body.contents[0].parts[0].text).toBe("prompt");
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.responseJsonSchema.type).toBe("object");
    expect(body.generationConfig.responseJsonSchema.$schema).toBeUndefined();
  });

  it("falls back to the next model and caches an exhausted quota", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ error: { message: "quota exceeded" } }, { status: 429 }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          candidates: [{ content: { parts: [{ text: '{"items":[]}' }] } }],
        }),
      );

    const result = await llmGenerateObject("prompt", schema);

    expect(result.model).toBe("Gemini (m2)");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(areAllLlmQuotasExhausted()).toBe(false);

    // The 429 cached m1 as exhausted, so the next call skips it and goes straight to m2.
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ candidates: [{ content: { parts: [{ text: '{"items":[]}' }] } }] }),
    );
    await llmGenerateObject("prompt", schema);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/m2:generateContent");
  });

  it("rejects an answer that does not match the schema", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ candidates: [{ content: { parts: [{ text: '{"items":"nope"}' }] } }] }),
    );

    await expect(llmGenerateObject("prompt", schema, { model: "m3" })).rejects.toThrow(
      /All LLM fallbacks failed/,
    );
  });

  it("tries Gemini 3.1 then 3.5 by default before sending the same prompt and schema to Qwen", async () => {
    configureWorkersAi();
    Object.assign(useRuntimeConfig(), { geminiModels: "" });
    mockGeminiQuotaExhausted();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        choices: [
          { finish_reason: "stop", message: { content: '{"items":[{"name":"A","role":null}]}' } },
        ],
        usage: { prompt_tokens: 15, completion_tokens: 5, total_tokens: 20, neurons: 35.5 },
      }),
    );

    await expect(
      llmGenerateObject("prompt", schema, { systemInstruction: "system" }),
    ).resolves.toMatchObject({
      data: { items: [{ name: "A", role: null }] },
      model: "Workers AI (@cf/qwen/qwen3.8-27b)",
      usage: { inputTokens: 15, outputTokens: 5, totalTokens: 20 },
      quota: "35.5 neurons used",
    });

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/gemini-3.1-flash-lite:generateContent",
    );
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
      "/gemini-3.5-flash-lite:generateContent",
    );
    const [url, init] = fetchMock.mock.calls[2] ?? [];
    expect(String(url)).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${"a".repeat(32)}/ai/v1/chat/completions`,
    );
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-workers-key");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: "@cf/qwen/qwen3.8-27b",
      messages: [
        { role: "system", content: "system" },
        { role: "user", content: "prompt" },
      ],
      reasoning_effort: "low",
      response_format: {
        type: "json_schema",
        json_schema: {
          schema: JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).generationConfig
            .responseJsonSchema,
        },
      },
    });
    expect(areAllLlmQuotasExhausted()).toBe(false);
  });

  it("skips Qwen until midnight UTC once its free quota is exhausted", async () => {
    configureWorkersAi();
    mockGeminiQuotaExhausted();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 11, 9, 23, 45));
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ errors: [{ code: 3036, message: "Account limited" }] }, { status: 429 }),
    );

    await expect(llmGenerateObject("prompt", schema)).rejects.toThrow(/LLM API Rate Limited/);
    expect(areAllLlmQuotasExhausted()).toBe(true);
    await expect(llmGenerateObject("prompt", schema)).rejects.toMatchObject({
      retryAt: Date.UTC(2026, 11, 10),
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    clock.mockReturnValue(Date.UTC(2026, 11, 10));
    expect(areAllLlmQuotasExhausted()).toBe(false);
  });

  it("keeps a temporary Workers AI capacity error retryable after Gemini runs out of quota", async () => {
    configureWorkersAi();
    mockGeminiQuotaExhausted();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: "3040", message: "Out of capacity" } }, { status: 429 }),
    );

    await expect(llmGenerateObject("prompt", schema)).rejects.toMatchObject({
      name: "RetryableMediaRequestError",
    });
    expect(areAllLlmQuotasExhausted()).toBe(false);
  });

  it("rejects a truncated Qwen response even when the JSON parses", async () => {
    configureWorkersAi();
    fetchMock
      .mockImplementationOnce(async () => jsonResponse({}, { status: 400 }))
      .mockImplementationOnce(async () => jsonResponse({}, { status: 400 }))
      .mockResolvedValueOnce(
        jsonResponse({
          choices: [{ finish_reason: "length", message: { content: '{"items":[]}' } }],
        }),
      );

    await expect(llmGenerateObject("prompt", schema)).rejects.toThrow(/incomplete answer/);
  });

  it("retries when the connection drops while reading a successful response", async () => {
    const interruptedBody = new ReadableStream({
      start(controller) {
        controller.error(new TypeError("Socket closed"));
      },
    });
    fetchMock.mockResolvedValueOnce(new Response(interruptedBody));

    await expect(llmGenerateObject("prompt", schema, { model: "m1" })).rejects.toMatchObject({
      name: "RetryableMediaRequestError",
    });
  });
});
