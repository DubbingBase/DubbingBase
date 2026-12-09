import { getGlobalEnv } from "./global-env";
import { asString } from "./narrow";
import { z } from "zod";
import { isRecord, readPath } from "@app/shared-logic";
import { getErrorMessage } from "./error-message";
import {
  RetryableMediaRequestError,
  fetchMediaRequest,
  isRetryableMediaRequestError,
  isRetryableMediaRequestStatus,
} from "./retryable-request";

function getGeminiModelChain(): string[] {
  const config = useRuntimeConfig();
  const globalEnv = getGlobalEnv();
  const list =
    asString(config.geminiModels) ||
    globalEnv?.NUXT_GEMINI_MODELS ||
    globalEnv?.GEMINI_MODELS ||
    process.env.NUXT_GEMINI_MODELS ||
    process.env.GEMINI_MODELS;
  if (list) {
    return list
      .split(",")
      .map((m: string) => m.trim())
      .filter(Boolean);
  }
  return ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"];
}

function getGoogleApiKey(): string {
  const config = useRuntimeConfig();
  const globalEnv = getGlobalEnv();
  const apiKey =
    asString(config.googleAiKey) ||
    globalEnv?.NUXT_GOOGLE_AI_KEY ||
    globalEnv?.GOOGLE_AI_KEY ||
    globalEnv?.GEMINI_API_KEY ||
    process.env.NUXT_GOOGLE_AI_KEY ||
    process.env.GOOGLE_AI_KEY ||
    process.env.GEMINI_API_KEY ||
    "";
  return apiKey;
}

const QWEN_MODEL = "@cf/qwen/qwen3.8-27b";
const QWEN_NAME = `Workers AI (${QWEN_MODEL})`;

function getWorkersAiConfig() {
  const config = useRuntimeConfig();
  const globalEnv = getGlobalEnv();
  const token =
    asString(config.cloudflareAiWorkerKey) ||
    globalEnv?.CLOUDFLARE_AI_WORKER_KEY ||
    process.env.CLOUDFLARE_AI_WORKER_KEY;
  const accountId =
    asString(config.cloudflareAccountId) ||
    globalEnv?.CLOUDFLARE_ACCOUNT_ID ||
    process.env.CLOUDFLARE_ACCOUNT_ID;

  if (!token || !accountId || !/^[a-f0-9]{32}$/i.test(accountId)) return null;
  return { token, accountId };
}

// ponytail: quota cache to avoid dequeuing when all models are exhausted
const quotaRemainingCache = new Map<string, number>();
const quotaBlockedUntil = new Map<string, number>();
const DEFAULT_QUOTA_PAUSE_MS = 60 * 60 * 1000;

export class LlmQuotaError extends Error {
  constructor(
    message: string,
    readonly retryAt: number,
  ) {
    super(message);
  }
}

function parseRemainingFromHeaders(
  headers?: Record<string, string> | Headers | null,
): number | undefined {
  const h = normalizeHeaders(headers);
  if (!h) return undefined;
  const rem =
    h["x-ratelimit-remaining-requests"] ??
    h["x-ratelimit-remaining"] ??
    h["ratelimit-remaining"] ??
    h["x-ratelimit-remaining-request"] ??
    h["x-ratelimit-remaining-tokens"];
  if (rem == null) return undefined;
  const n = Number(String(rem).trim());
  return Number.isFinite(n) ? n : undefined;
}

function updateQuotaCache(model: string, headers?: Record<string, string> | Headers | null) {
  const rem = parseRemainingFromHeaders(headers);
  if (rem != null) {
    quotaRemainingCache.set(model, rem);
    if (rem <= 0) quotaBlockedUntil.set(model, Date.now() + DEFAULT_QUOTA_PAUSE_MS);
  }
}

function isQuotaBlocked(model: string): boolean {
  return (quotaBlockedUntil.get(model) ?? 0) > Date.now();
}

export function areAllLlmQuotasExhausted(): boolean {
  const names = getGoogleApiKey() ? getGeminiModelChain().map((model) => `Gemini (${model})`) : [];
  if (getWorkersAiConfig()) names.push(QWEN_NAME);
  return names.length > 0 && names.every(isQuotaBlocked);
}

export function getLlmQuotaCache() {
  return new Map(quotaRemainingCache);
}

interface LlmExecution<T> {
  name: string;
  fn: () => Promise<{
    data: T;
    quota?: string;
    usage?: LlmUsage;
    headers?: Record<string, string>;
  }>;
}

interface LlmUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
}

interface LlmResult<T> {
  data: T;
  model: string;
  usage?: LlmUsage;
  quota?: string;
  headers?: Record<string, string>;
}

function normalizeHeaders(
  raw?: Record<string, string> | Headers | null,
): Record<string, string> | undefined {
  if (!raw) return undefined;
  if (raw instanceof Headers) {
    const out: Record<string, string> = {};
    raw.forEach((v, k) => (out[k.toLowerCase()] = v));
    return out;
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) out[k.toLowerCase()] = String(v);
  return out;
}

function extractQuotaFromHeaders(
  headers?: Record<string, string> | Headers | null,
): string | undefined {
  const h = normalizeHeaders(headers);
  if (!h) return undefined;
  const remReq =
    h["x-ratelimit-remaining-requests"] ?? h["x-ratelimit-remaining"] ?? h["ratelimit-remaining"];
  const limitReq =
    h["x-ratelimit-limit-requests"] ?? h["x-ratelimit-limit"] ?? h["ratelimit-limit"];
  const remTok = h["x-ratelimit-remaining-tokens"];
  const limitTok = h["x-ratelimit-limit-tokens"];
  const retryAfter = h["retry-after"];
  // Prefer the requests quota (daily)
  if (remReq && limitReq) return `${remReq}/${limitReq} req remaining`;
  if (remReq) return `${remReq} req remaining`;
  if (remTok && limitTok) return `${remTok}/${limitTok} tokens remaining`;
  if (remTok) return `${remTok} tokens remaining`;
  if (limitReq) return `limit ${limitReq}`;
  if (retryAfter) return `retry-after ${retryAfter}s`;
  // Google / generic quota headers
  for (const [k, v] of Object.entries(h)) {
    if (k.includes("quota")) return `${k}: ${v}`;
  }
  for (const [k, v] of Object.entries(h)) {
    if (k.includes("ratelimit")) return `${k}: ${v}`;
  }
  return undefined;
}

async function runWithFallbacks<T>(executions: LlmExecution<T>[]): Promise<LlmResult<T>> {
  const failures: string[] = [];
  let quotaRetryAt = Infinity;
  let transientFailure = false;
  for (const exec of executions) {
    if (isQuotaBlocked(exec.name)) {
      quotaRetryAt = Math.min(quotaRetryAt, quotaBlockedUntil.get(exec.name) ?? Infinity);
      failures.push(`${exec.name}: quota exhausted (cached)`);
      continue;
    }
    try {
      const { data, usage, headers, quota } = await exec.fn();
      updateQuotaCache(exec.name, headers);
      return {
        data,
        model: exec.name,
        usage,
        quota: quota ?? extractQuotaFromHeaders(headers),
        headers,
      };
    } catch (error) {
      const msg = getErrorMessage(error);
      console.warn(`[LLM] ${exec.name} failed: ${msg}`);
      failures.push(`${exec.name}: ${msg}`);
      if (error instanceof LlmQuotaError) {
        quotaRetryAt = Math.min(quotaRetryAt, error.retryAt);
        quotaRemainingCache.set(exec.name, 0);
        quotaBlockedUntil.set(exec.name, error.retryAt);
      } else if (isRetryableMediaRequestError(error)) {
        transientFailure = true;
      }
    }
  }
  const detail = failures.join(" | ");
  if (transientFailure)
    throw new RetryableMediaRequestError(`LLM temporarily unavailable - ${detail}`);
  if (Number.isFinite(quotaRetryAt))
    throw new LlmQuotaError(`LLM API Rate Limited (429) - ${detail}`, quotaRetryAt);
  throw new Error(`All LLM fallbacks failed - ${detail}`);
}

const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const WORKERS_AI_ENDPOINT = "https://api.cloudflare.com/client/v4/accounts";
const UTC_DAY_MS = 24 * 60 * 60 * 1000;

async function requestLlm(
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  timeoutMs: number,
) {
  const signal = AbortSignal.timeout(timeoutMs);
  const response = await fetchMediaRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload),
    signal,
  });
  const body: unknown = await response.json().catch((error: unknown) => {
    if (signal.aborted || error instanceof TypeError) {
      throw new RetryableMediaRequestError("LLM response was interrupted", { cause: error });
    }
    return null;
  });
  return { response, body, headers: normalizeHeaders(response.headers) };
}

function llmResponseError(response: Response, body: unknown, isWorkersAi = false): Error {
  const error = readPath(body, "errors", "0") ?? readPath(body, "error");
  const message = `${response.status} ${asString(readPath(error, "message")) || response.statusText}`;
  const code = isWorkersAi ? String(readPath(error, "code")) : "";
  if (code === "3036" || (response.status === 429 && code !== "3040")) {
    const now = Date.now();
    const retryAfter = response.headers.get("retry-after");
    const retrySeconds = Number(retryAfter);
    const retryDelay =
      retryAfter && !Number.isFinite(retrySeconds)
        ? Date.parse(retryAfter) - now
        : retrySeconds * 1000;
    const retryAt =
      code === "3036"
        ? (Math.floor(now / UTC_DAY_MS) + 1) * UTC_DAY_MS
        : now + (retryDelay > 0 ? Math.min(retryDelay, UTC_DAY_MS) : DEFAULT_QUOTA_PAUSE_MS);
    return new LlmQuotaError(message, retryAt);
  }
  return code === "3040" || isRetryableMediaRequestStatus(response.status)
    ? new RetryableMediaRequestError(message)
    : new Error(message);
}

function readTokenCount(usage: unknown, key: string): number | undefined {
  const value = readPath(usage, key);
  return typeof value === "number" ? value : undefined;
}

/**
 * Validate structured output from the configured Gemini chain, then Workers AI if enabled.
 */
export async function llmGenerateObject<T extends z.ZodType>(
  prompt: string,
  schema: T,
  options?: {
    model?: string;
    systemInstruction?: string;
    temperature?: number;
  },
): Promise<LlmResult<z.infer<T>>> {
  const { $schema: _ignored, ...responseJsonSchema } = z.toJSONSchema(schema);
  const googleApiKey = getGoogleApiKey();
  const geminiModels = options?.model ? [options.model] : getGeminiModelChain();
  const executions: LlmExecution<z.infer<T>>[] = (googleApiKey ? geminiModels : []).map(
    (model) => ({
      name: `Gemini (${model})`,
      fn: async () => {
        const { response, body, headers } = await requestLlm(
          `${GEMINI_ENDPOINT}/${encodeURIComponent(model)}:generateContent`,
          { "x-goog-api-key": googleApiKey },
          {
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            ...(options?.systemInstruction
              ? { systemInstruction: { parts: [{ text: options.systemInstruction }] } }
              : {}),
            generationConfig: {
              temperature: options?.temperature,
              responseMimeType: "application/json",
              responseJsonSchema,
            },
          },
          55_000,
        );
        if (!response.ok) throw llmResponseError(response, body);
        if (readPath(body, "candidates", "0", "finishReason") === "MAX_TOKENS")
          throw new Error("Gemini returned an incomplete answer");
        const parts = readPath(body, "candidates", "0", "content", "parts");
        const text = Array.isArray(parts)
          ? parts.map((part) => (isRecord(part) ? asString(part.text) : undefined) ?? "").join("")
          : "";
        if (!text) throw new Error("Gemini returned no content");
        const usage = readPath(body, "usageMetadata");
        return {
          data: schema.parse(JSON.parse(text)),
          usage: {
            inputTokens: readTokenCount(usage, "promptTokenCount"),
            outputTokens: readTokenCount(usage, "candidatesTokenCount"),
            totalTokens: readTokenCount(usage, "totalTokenCount"),
          },
          headers,
        };
      },
    }),
  );

  const workersAi = options?.model ? null : getWorkersAiConfig();
  if (workersAi) {
    executions.push({
      name: QWEN_NAME,
      fn: async () => {
        const { response, body, headers } = await requestLlm(
          `${WORKERS_AI_ENDPOINT}/${workersAi.accountId}/ai/v1/chat/completions`,
          { authorization: `Bearer ${workersAi.token}` },
          {
            model: QWEN_MODEL,
            messages: [
              ...(options?.systemInstruction
                ? [{ role: "system", content: options.systemInstruction }]
                : []),
              { role: "user", content: prompt },
            ],
            temperature: options?.temperature,
            reasoning_effort: "low",
            max_tokens: 4096,
            response_format: {
              type: "json_schema",
              json_schema: { name: "dubbing_credits", schema: responseJsonSchema },
            },
          },
          45_000,
        );
        if (!response.ok || readPath(body, "success") === false)
          throw llmResponseError(response, body, true);
        const result = readPath(body, "result") ?? body;
        const choice = readPath(result, "choices", "0");
        const text = asString(readPath(choice, "message", "content"));
        if (!text || readPath(choice, "finish_reason") !== "stop")
          throw new Error("Workers AI returned an incomplete answer");
        const usage = readPath(result, "usage");
        const neurons = readTokenCount(usage, "neurons");
        return {
          data: schema.parse(JSON.parse(text)),
          quota: neurons === undefined ? undefined : `${neurons} neurons used`,
          usage: {
            inputTokens: readTokenCount(usage, "prompt_tokens"),
            outputTokens: readTokenCount(usage, "completion_tokens"),
            totalTokens: readTokenCount(usage, "total_tokens"),
          },
          headers,
        };
      },
    });
  }
  if (!executions.length) throw new Error("No LLM provider configured for extraction");
  return runWithFallbacks(executions);
}
