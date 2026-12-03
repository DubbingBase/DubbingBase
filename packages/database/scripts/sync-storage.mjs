// Mirrors the project Storage buckets of the linked production project into local Supabase.
// Production is only read: objects are listed and downloaded with the service_role key read through
// the Management API (SUPABASE_ACCESS_TOKEN). Downloads are cached in supabase/.storage-cache by ETag, so a refresh only
// fetches objects that changed. Local objects are uploaded in parallel and local objects that no
// longer exist in production are removed. The `download` phase needs production credentials; the `upload`
// phase only touches local Supabase. Called by production-refresh.sh.
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { localSupabaseStatus } from "../../../scripts/local-supabase.mjs";

// The buckets defined in supabase/config.toml, the same ones `supabase db reset` creates locally.
const BUCKETS = [
  ...readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8").matchAll(
    /^\[storage\.buckets\.([\w-]+)\]$/gm,
  ),
].map((match) => match[1]);
const CONCURRENCY = 16;
const PAGE_SIZE = 1000;

const databaseDir = fileURLToPath(new URL("../", import.meta.url));
const cacheDir = `${databaseDir}supabase/.storage-cache`;
const manifestPath = `${cacheDir}/manifest.json`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

// Storage needs a JWT, and the non-JWT `sb_secret_` keys are not accepted as one, so read the
// project's service_role JWT through the Management API, as `supabase storage cp --remote` does.
async function productionEndpoint() {
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) fail("SUPABASE_ACCESS_TOKEN is missing: set it for production");
  let link;
  try {
    link = JSON.parse(readFileSync(`${databaseDir}supabase/.link.json`, "utf8"));
  } catch {
    fail("No readable supabase/.link.json: run `mise run pull-production`, which links it");
  }
  const ref = link?.project?.ref;
  if (typeof ref !== "string" || !/^[a-z0-9]+$/.test(ref)) {
    fail("supabase/.link.json has no project ref");
  }
  const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/api-keys?reveal=true`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) fail(`Could not read the project API keys: ${response.status}`);
  const keys = await response.json();
  const serviceRole = Array.isArray(keys)
    ? keys.find((key) => key?.name === "service_role" && typeof key.api_key === "string")
    : undefined;
  if (!serviceRole?.api_key?.startsWith("ey")) fail("The project has no service_role JWT key");
  return { origin: `https://${ref}.supabase.co`, key: serviceRole.api_key };
}

// production-refresh.sh passes the local endpoint; otherwise it is read from `supabase status`.
function localEndpoint() {
  if (process.env.LOCAL_API_URL && process.env.LOCAL_SERVICE_ROLE_KEY) {
    return { origin: process.env.LOCAL_API_URL, key: process.env.LOCAL_SERVICE_ROLE_KEY };
  }
  const { API_URL, SERVICE_ROLE_KEY } = localSupabaseStatus();
  const url = URL.parse(API_URL ?? "");
  if (url === null || url.hostname !== "127.0.0.1" || !SERVICE_ROLE_KEY?.startsWith("ey")) {
    fail("Local Supabase status did not supply a loopback API URL and service_role JWT");
  }
  return { origin: url.origin, key: SERVICE_ROLE_KEY };
}

function objectUrl(endpoint, kind, bucket, path) {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${endpoint.origin}/storage/v1/object/${kind}${encodeURIComponent(bucket)}/${encoded}`;
}

async function request(endpoint, url, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: { apikey: endpoint.key, Authorization: `Bearer ${endpoint.key}`, ...init.headers },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `${init.method ?? "GET"} ${url} failed: ${response.status} ${body.slice(0, 300)}`,
    );
  }
  return response;
}

// Lists every object in a bucket. Folders come back with a null id and are walked recursively.
async function listObjects(endpoint, bucket, prefix = "") {
  const objects = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const response = await request(
      endpoint,
      `${endpoint.origin}/storage/v1/object/list/${encodeURIComponent(bucket)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prefix,
          limit: PAGE_SIZE,
          offset,
          sortBy: { column: "name", order: "asc" },
        }),
      },
    );
    const entries = await response.json();
    if (!Array.isArray(entries)) throw new Error(`Unexpected listing for ${bucket}/${prefix}`);
    for (const entry of entries) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.id === null) {
        objects.push(...(await listObjects(endpoint, bucket, path)));
      } else {
        objects.push({
          path,
          etag: entry.metadata?.eTag ?? entry.updated_at ?? "",
          mimetype: entry.metadata?.mimetype ?? "application/octet-stream",
          cacheControl: entry.metadata?.cacheControl ?? "max-age=3600",
        });
      }
    }
    if (entries.length < PAGE_SIZE) return objects;
  }
}

async function runPool(items, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(runners);
}

async function readManifest() {
  try {
    const parsed = JSON.parse(await readFile(manifestPath, "utf8"));
    return parsed !== null && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

const indexPath = `${cacheDir}/objects.json`;

// Downloads changed production objects into the cache and records the production listing.
async function download() {
  const production = await productionEndpoint();
  const manifest = await readManifest();
  const index = {};
  let downloaded = 0;
  for (const bucket of BUCKETS) {
    const remoteObjects = await listObjects(production, bucket);
    index[bucket] = remoteObjects;
    await runPool(remoteObjects, async (object) => {
      const key = `${bucket}/${object.path}`;
      const file = `${cacheDir}/${key}`;
      if (manifest[key] === object.etag && existsSync(file)) return;
      const response = await request(
        production,
        objectUrl(production, "authenticated/", bucket, object.path),
      );
      await mkdir(dirname(file), { recursive: true });
      await writeFile(`${file}.partial`, Buffer.from(await response.arrayBuffer()));
      await rename(`${file}.partial`, file);
      manifest[key] = object.etag;
      downloaded++;
    });
    const remotePaths = new Set(remoteObjects.map((object) => object.path));
    for (const key of Object.keys(manifest)) {
      if (key.startsWith(`${bucket}/`) && !remotePaths.has(key.slice(bucket.length + 1))) {
        delete manifest[key];
      }
    }
  }
  await mkdir(cacheDir, { recursive: true });
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(`${indexPath}.partial`, `${JSON.stringify(index)}\n`);
  await rename(`${indexPath}.partial`, indexPath);
  const total = Object.values(index).reduce((sum, objects) => sum + objects.length, 0);
  console.log(`Storage cache: ${total} production objects, ${downloaded} downloaded`);
}

// Uploads the cached production objects to local Storage and removes local objects that
// production does not have. Needs no production access.
async function upload() {
  let index;
  try {
    index = JSON.parse(await readFile(indexPath, "utf8"));
  } catch {
    fail("No supabase/.storage-cache/objects.json: run the download phase first");
  }
  const local = localEndpoint();
  let uploaded = 0;
  let removed = 0;
  for (const bucket of BUCKETS) {
    const remoteObjects = index[bucket];
    if (!Array.isArray(remoteObjects)) fail(`The Storage cache has no listing for ${bucket}`);
    await runPool(remoteObjects, async (object) => {
      const cacheControl = object.cacheControl.replace(/^max-age=/, "");
      await request(local, objectUrl(local, "", bucket, object.path), {
        method: "POST",
        headers: {
          "Content-Type": object.mimetype,
          "Cache-Control": `max-age=${cacheControl}`,
          "x-upsert": "true",
        },
        body: await readFile(`${cacheDir}/${bucket}/${object.path}`),
      });
      uploaded++;
    });
    const remotePaths = new Set(remoteObjects.map((object) => object.path));
    const extras = (await listObjects(local, bucket))
      .map((object) => object.path)
      .filter((path) => !remotePaths.has(path));
    for (let i = 0; i < extras.length; i += 100) {
      const prefixes = extras.slice(i, i + 100);
      await request(local, `${local.origin}/storage/v1/object/${encodeURIComponent(bucket)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes }),
      });
      removed += prefixes.length;
    }
  }
  console.log(`Storage synced: ${uploaded} objects uploaded, ${removed} removed locally`);
}

const phase = process.argv[2];
if (phase === "download") await download();
else if (phase === "upload") await upload();
else fail("Usage: node scripts/sync-storage.mjs download|upload");
