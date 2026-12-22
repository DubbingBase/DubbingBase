import { toJsonSchema } from "@valibot/to-json-schema";
import {
  defineEventHandler,
  getHeader,
  getQuery,
  getRouterParams,
  isError,
  readBody,
  readMultipartFormData,
  setHeader,
  setResponseStatus,
  type H3Event,
} from "h3";
import { isRecord } from "@app/shared-logic";
import * as v from "valibot";
import type { ApiScope } from "../../../shared/api-scopes";
import { isUuid } from "../game-character-validation";
import { ApiError } from "./errors";
import { authenticateApiToken, readBearerToken, type ApiPrincipal } from "./tokens";

type ObjectSchema = v.ObjectSchema<v.ObjectEntries, undefined>;
type NoBody = v.UndefinedSchema<undefined>;

/** The `file` part of a `multipart/form-data` request. */
export interface UploadedFile {
  data: Buffer;
  /** The part's declared content type. */
  type: string | undefined;
}

/** A `multipart/form-data` body: the `file` part and, optionally, named text parts. */
export interface UploadDefinition {
  description: string;
  fields?: Readonly<Record<string, { description: string; required?: boolean }>>;
}

/**
 * One public API route, declared once. The same valibot schemas validate the request at
 * runtime, type the handler, validate the response, and generate the OpenAPI document
 * (see `buildOpenApiSpec`). Every route requires a bearer token holding `scope`.
 */
export interface ApiRouteDefinition<
  TParams extends ObjectSchema,
  TQuery extends ObjectSchema,
  TResponse extends v.GenericSchema,
  TBody extends v.GenericSchema,
> {
  summary: string;
  description?: string;
  tags: readonly string[];
  /** One scope, or several that the token must all hold. */
  scope: ApiScope | readonly ApiScope[];
  /** Compatibility only: the scope formerly used by this route. */
  legacyScope?: ApiScope;
  params: TParams;
  query: TQuery;
  /** JSON request body schema; omit for routes without one. */
  body?: TBody;
  /**
   * The route takes a `multipart/form-data` body with one `file` part instead of JSON. The handler receives
   * it as `file` (null when the part is missing); the route checks the file itself. Text parts named in
   * `fields` reach the handler as `fields` (absent parts are left out) and are documented in the spec.
   */
  upload?: UploadDefinition;
  /** Accepts a UUID `Idempotency-Key`. True generates one if absent; "required" rejects absence. */
  idempotent?: boolean | "required";
  notFound?: string;
  conflict?: string;
  unprocessable?: string;
  rateLimited?: string;
  response: TResponse;
  handler: (input: {
    event: H3Event;
    auth: ApiPrincipal;
    params: v.InferOutput<TParams>;
    query: v.InferOutput<TQuery>;
    body: v.InferOutput<TBody>;
    /** The uploaded file of an `upload` route; null on other routes or when the part is missing. */
    file: UploadedFile | null;
    /** The declared text parts of an `upload` route, by name; empty on other routes. */
    fields: Readonly<Record<string, string>>;
    /** The `Idempotency-Key` header (or a generated one) on `idempotent` routes, otherwise null. */
    idempotencyKey: string | null;
  }) => v.InferInput<TResponse> | Promise<v.InferInput<TResponse>>;
}

/** What the spec builder needs from a definition, without the handler's generics. */
export interface ApiRouteDocs {
  summary: string;
  description?: string;
  tags: readonly string[];
  scope: ApiScope | readonly ApiScope[];
  params: ObjectSchema;
  query: ObjectSchema;
  body?: v.GenericSchema;
  upload?: UploadDefinition;
  idempotent?: boolean | "required";
  notFound?: string;
  conflict?: string;
  unprocessable?: string;
  rateLimited?: string;
  response: v.GenericSchema;
}

/** Points clients, including agents that only see a 401, at the spec and the human docs. */
const API_DISCOVERY_LINK =
  '</api/v1/openapi.json>; rel="service-desc"; type="application/openapi+json", </api/v1/docs>; rel="service-doc"; type="text/html"';

function respondWithError(event: H3Event, error: ApiError) {
  setResponseStatus(event, error.status);
  for (const [name, value] of Object.entries(error.headers)) setHeader(event, name, value);
  return { error: { code: error.code, message: error.message, ...error.details } };
}

function issueMessages(issues: readonly v.BaseIssue<unknown>[]): string {
  return issues
    .map((issue) => {
      const path = issue.path?.map((part) => String(part.key)).join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join("; ");
}

async function authorize(
  event: H3Event,
  required: ApiScope | readonly ApiScope[],
  legacyScope?: ApiScope,
): Promise<ApiPrincipal> {
  const token = readBearerToken(event);
  const principal = token ? await authenticateApiToken(event, token) : null;
  if (!principal) {
    throw new ApiError(401, "unauthorized", "Missing, invalid, expired or revoked API token.", {
      "WWW-Authenticate": 'Bearer realm="DubbingBase API"',
    });
  }
  event.context.apiTokenVerified = true;
  if (legacyScope && principal.scopes.includes(legacyScope)) return principal;
  const missing = (typeof required === "string" ? [required] : required).filter(
    (scope) => !principal.scopes.includes(scope),
  );
  if (missing.length > 0) {
    throw new ApiError(
      403,
      "insufficient_scope",
      `This token lacks the ${missing.map((scope) => `"${scope}"`).join(", ")} scope. Its scopes: ${principal.scopes.join(", ") || "none"}.`,
    );
  }
  return principal;
}

export function defineApiRoute<
  TParams extends ObjectSchema,
  TQuery extends ObjectSchema,
  TResponse extends v.GenericSchema,
  TBody extends v.GenericSchema = NoBody,
>(definition: ApiRouteDefinition<TParams, TQuery, TResponse, TBody>) {
  const handler = defineEventHandler(async (event) => {
    setHeader(event, "Cache-Control", "no-store");
    setHeader(event, "X-Request-Id", crypto.randomUUID());
    setHeader(event, "Link", API_DISCOVERY_LINK);
    try {
      const auth = await authorize(event, definition.scope, definition.legacyScope);
      const params = v.safeParse(definition.params, getRouterParams(event, { decode: true }));
      const query = v.safeParse(definition.query, getQuery(event));
      const rawBody: unknown = definition.body ? await readBody(event) : undefined;
      let file: UploadedFile | null = null;
      const fields: Record<string, string> = {};
      if (definition.upload) {
        const parts = (await readMultipartFormData(event)) ?? [];
        const part = parts.find((field) => field.name === "file");
        if (part) file = { data: part.data, type: part.type };
        for (const name of Object.keys(definition.upload.fields ?? {})) {
          const text = parts.find((field) => field.name === name && !field.filename);
          if (text) fields[name] = text.data.toString("utf8");
        }
      }
      const body = v.safeParse(definition.body ?? v.undefined(), rawBody);
      if (!params.success || !query.success || !body.success) {
        throw new ApiError(
          400,
          "invalid_request",
          issueMessages([
            ...(params.issues ?? []),
            ...(query.issues ?? []),
            ...(body.issues ?? []),
          ]),
        );
      }
      let idempotencyKey: string | null = null;
      if (definition.idempotent) {
        const header = getHeader(event, "idempotency-key");
        if (definition.idempotent === "required" && header === undefined) {
          throw new ApiError(400, "invalid_request", "Idempotency-Key is required.");
        }
        if (header !== undefined && !isUuid(header)) {
          throw new ApiError(400, "invalid_request", "Idempotency-Key must be a UUID.");
        }
        idempotencyKey = header ?? crypto.randomUUID();
      }
      const result = await definition.handler({
        event,
        auth,
        params: params.output,
        query: query.output,
        body: body.output,
        file,
        fields,
        idempotencyKey,
      });
      return v.parse(definition.response, result);
    } catch (error) {
      if (error instanceof ApiError) return respondWithError(event, error);
      if (isError(error) && error.statusCode < 500) {
        return respondWithError(event, new ApiError(error.statusCode, "error", error.message));
      }
      console.error("Unhandled API v1 error", error instanceof Error ? error.name : "unknown");
      return respondWithError(event, new ApiError(500, "internal_error", "Internal server error."));
    }
  });
  return { handler, docs: definition satisfies ApiRouteDocs };
}

/** Named JSON Schemas shared by every operation; becomes `components.schemas`. */
export type SchemaComponents = Record<string, unknown>;

function rewriteRefs(node: unknown, rename: (name: string) => string): unknown {
  if (Array.isArray(node)) return node.map((item) => rewriteRefs(item, rename));
  if (!isRecord(node)) return node;
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      key,
      key === "$ref" && typeof value === "string" && value.startsWith("#/$defs/")
        ? `#/components/schemas/${rename(value.slice("#/$defs/".length))}`
        : rewriteRefs(value, rename),
    ]),
  );
}

/**
 * Converts a valibot schema to JSON Schema. Recursive schemas come back with local `#/$defs/…`
 * references, which would dangle once the schema is embedded in an operation, so their
 * definitions are hoisted into `components` under unique names and the references rewritten.
 */
function jsonSchema(schema: v.GenericSchema, components: SchemaComponents) {
  const { $schema: _ignored, $defs, ...rest } = toJsonSchema(schema, { errorMode: "ignore" });
  if (!$defs) return rest;
  const prefix = `Schema${Object.keys(components).length}`;
  const rename = (name: string) => `${prefix}_${name}`;
  for (const [name, definition] of Object.entries($defs)) {
    components[rename(name)] = rewriteRefs(definition, rename);
  }
  return rewriteRefs(rest, rename);
}

function parametersOf(
  schema: ObjectSchema,
  location: "path" | "query",
  components: SchemaComponents,
) {
  return Object.entries(schema.entries).map(([name, entry]) => ({
    name,
    in: location,
    required: location === "path" || entry.type !== "optional",
    schema: jsonSchema(entry, components),
  }));
}

const errorResponse = (description: string) => ({
  description,
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          error: {
            type: "object",
            properties: { code: { type: "string" }, message: { type: "string" } },
            required: ["code", "message"],
          },
        },
        required: ["error"],
      },
    },
  },
});

export function operationFor(docs: ApiRouteDocs, components: SchemaComponents) {
  const idempotencyHeader = docs.idempotent
    ? [
        {
          name: "Idempotency-Key",
          in: "header",
          required: docs.idempotent === "required",
          description:
            "A UUID you generate. Retrying a request with the same key never applies it twice.",
          schema: { type: "string", format: "uuid" },
        },
      ]
    : [];
  return {
    summary: docs.summary,
    ...(docs.description ? { description: docs.description } : {}),
    tags: [...docs.tags],
    security: [{ bearerAuth: typeof docs.scope === "string" ? [docs.scope] : [...docs.scope] }],
    parameters: [
      ...parametersOf(docs.params, "path", components),
      ...parametersOf(docs.query, "query", components),
      ...idempotencyHeader,
    ],
    ...(docs.upload
      ? {
          requestBody: {
            required: true,
            content: {
              "multipart/form-data": {
                schema: {
                  type: "object",
                  properties: {
                    file: {
                      type: "string",
                      format: "binary",
                      description: docs.upload.description,
                    },
                    ...Object.fromEntries(
                      Object.entries(docs.upload.fields ?? {}).map(([name, field]) => [
                        name,
                        { type: "string", description: field.description },
                      ]),
                    ),
                  },
                  required: [
                    "file",
                    ...Object.entries(docs.upload.fields ?? {})
                      .filter(([, field]) => field.required)
                      .map(([name]) => name),
                  ],
                },
              },
            },
          },
        }
      : {}),
    ...(docs.body
      ? {
          requestBody: {
            required: true,
            content: { "application/json": { schema: jsonSchema(docs.body, components) } },
          },
        }
      : {}),
    responses: {
      200: {
        description: "OK",
        content: { "application/json": { schema: jsonSchema(docs.response, components) } },
      },
      400: errorResponse("Invalid request"),
      401: errorResponse("Missing, invalid, expired or revoked token"),
      403: errorResponse("The token lacks the required scope"),
      ...(docs.unprocessable ? { 422: errorResponse(docs.unprocessable) } : {}),
      ...(docs.rateLimited ? { 429: errorResponse(docs.rateLimited) } : {}),
      ...(docs.notFound ? { 404: errorResponse(docs.notFound) } : {}),
      ...(docs.conflict || docs.idempotent
        ? { 409: errorResponse(docs.conflict ?? "The request conflicts with an earlier operation") }
        : {}),
    },
  };
}
