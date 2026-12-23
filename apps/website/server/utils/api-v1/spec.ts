import manifest from "#api-v1-manifest";
import { API_SCOPES } from "../../../shared/api-scopes";
import { operationFor, type ApiRouteDocs, type SchemaComponents } from "./define";

export function buildOpenApiSpec() {
  const paths: Record<string, Record<string, unknown>> = {};
  const schemas: SchemaComponents = {};
  for (const { route, method, module } of manifest) {
    const docs: ApiRouteDocs | undefined = module.route?.docs;
    if (!docs) continue;
    const path = route.replace(/:(\w+)/g, "{$1}");
    (paths[path] ??= {})[method.toLowerCase()] = operationFor(docs, schemas);
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "DubbingBase API",
      version: "1.0.0",
      description: [
        "Admins and approved trusted editors create a token under Profile → API Key and send it as `Authorization: Bearer dbk_live_…`. " +
          "Every response is `no-store`; errors are `{ error: { code, message } }`. " +
          "Credit sync and PATCH share a budget of 25 credit writes per non-admin-owned token per UTC hour. Admin-owned tokens are exempt from the hourly quota. The 50-credit sync batch limit applies to every token. Each successful PATCH, sync creation, update or rank placement counts once per item. Dry runs and unchanged sync items are free. " +
          "A request that would exceed the budget returns `429 rate_limited` without applying its writes. " +
          "Percent-encode non-ASCII query text (`q=Pouss%C3%A9o`): raw UTF-8 in the request line is rejected by the HTTP server before the API sees it. " +
          "Languages are regional codes such as `fr-FR` or `fr-CA`; the allowed values are listed on each `language` field.",
        "The scopes that delete, merge or overwrite records (`*:update`, `*:merge`, `credits:delete`) are reserved for administrators: a trusted editor’s token may hold either `projects:create` or `casting:contribute`, never both, and expires within 30 days.",
        "Cloudflare can reject a client before the request reaches the API. If Python receives HTTP 403 with Cloudflare error 1010, retry with an explicit User-Agent. Compare with curl using the same URL and token.",
        "## Searching and paging through results",
        "Use `q` for `GET /voice-actors`. The website search (`/api/search`) uses `query`. " +
          "Unknown query parameters are ignored. On paginated routes, pass the response’s `next_cursor` as `after` on the next GET, keeping the same filters. " +
          'For example, if `next_cursor` is `"42"`, append `after=42`. Using `cursor=42` repeats the first page. Stop when `next_cursor` is null. ' +
          "Omit `language` on a media credits list to read credits across all languages.",
        "Public v1 has no endpoint for listing recently added media or for searching or listing shared characters across titles.",
        "## Addressing media",
        "Media lives at `/api/v1/{movies|shows|games|podcasts|audiobooks|advertisements|toys}/{id}`: " +
          "TMDB (movies, shows), IGDB (games), iTunes (podcasts) or Open Library (audiobooks) ids; " +
          "ads and toys use their DubbingBase id. Follow the `path` fields in responses instead of building URLs. " +
          "Media reads, credit syncs (including previews) and game character writes require a local DubbingBase record. " +
          "A missing external media record returns `404 not_found` with `Media not imported yet.`. " +
          "Create a dubbing project to register that media before writing characters or credits. " +
          "Unknown ads and toys return `404 not_found` with `Media not found.`. " +
          "Create ads and toys with `POST /advertisements` and `POST /toys`. Cast IDs (`actor_id`) are stored as given.",
        "## Managing dubbing projects",
        "`GET /{type}/{id}` lists the existing projects with their IDs, regional languages and paths. " +
          "Use `POST /{type}/{id}/projects` with a regional `language` to create a project. " +
          'For example, send `{"language":"fr-FR"}` to `POST /games/140617/projects`. ' +
          "This returns an existing project for the same language or creates one, registering the external media reference if needed. " +
          "The API stores provider IDs as supplied without contacting providers. Toys and advertisements must already exist. " +
          "Follow the returned path to `GET /projects/{projectId}` for its details or `PATCH /projects/{projectId}` to set its status or studio. " +
          "Remove a project that was created by mistake, or whose credits were all deleted, with `DELETE /projects/{projectId}` (`credits:delete`). It only deletes an empty project: one that still holds credits, crew or attachments is refused with `409 project_not_empty`.",
        "## Reviewing duplicate voice actors",
        "Start with a voice actor ID from name search or the `duplicate_candidate` create response. " +
          "Call `GET /voice-actors/{id}/duplicate-candidates` to see direct matches and supporting identity evidence. Different known birth dates, TMDB IDs, or Wikidata IDs exclude a pair. " +
          "Choose the actor to keep and send one to nineteen other IDs in `duplicateIds` to `POST /voice-actors/{id}/merge-preview`. " +
          "Review the options for every conflicting field, the credit counts, and any blockers. " +
          "A field without a conflict carries over its first option automatically. The survivor keeps its workflow status. " +
          "Both endpoints require `voice-actors:read` and make no changes.",
        "To apply a reviewed merge, call `POST /voice-actors/{id}/merge` with `voice-actors:merge`. " +
          'Send `duplicateIds`, the preview’s `previewToken`, a `fieldSources` map such as `{"bio":87}`, and a reason. ' +
          "Choose an offered source actor for each conflict. A profile claim transfer, contradictory external IDs, or conflicting credit metadata blocks the merge. " +
          "If you receive `409 stale_merge_preview`, load and review a new preview. " +
          "For a transport retry, send the same body and UUID `Idempotency-Key` to retrieve the original receipt.",
        "## Merging duplicate credits",
        "Two credits for the same dubbing project, voice actor, cast ID and role (a linked character, otherwise the role name ignoring case, accents and spacing) are one role listed twice. " +
          "`GET /duplicate-credits` (`credits:read`) pages through these groups, oldest first, with each credit's performance, status, review status, note and votes. " +
          "Review a group, then call `POST /duplicate-credits/merge` (`credits:merge`) with the survivor as `canonical_id`, every credit of the group as `credit_ids`, and optional `updates` for the survivor's `performance`, `status`, `reviewed_status`, `note` or `character_name`; omitted fields keep the survivor's value. " +
          "The other credits are deleted and their votes move to the survivor (one vote per user, the latest). The merge is atomic. " +
          "If you receive `409 duplicate_group_changed`, the group changed since you listed it (or was already merged): list it again. A retry after success returns this too.",
        "## Voice actor photos",
        "Send the photo of a voice actor with `POST /voice-actors/{id}/picture` as `multipart/form-data`, the image in the `file` part: " +
          "`curl -X POST -H 'Authorization: Bearer …' -F file=@photo.jpg -F picture_author='Jane Doe' -F picture_license=cc-by-sa-4.0 …/api/v1/voice-actors/2404/picture`. " +
          "JPEG, PNG or WebP up to 5 MiB; the content is checked, not just the declared type. " +
          "Credit the photo in the same request: `picture_author` and `picture_license` are required, `picture_source_url` is optional. " +
          "The response gives the stored `profile_picture`, its `url` and its credit. " +
          "It needs `voice-actors:update`. Anyone may add a first picture; replacing one needs an administrator or trusted account (otherwise `403`). " +
          'To credit or correct the credit of the current photo without sending it again, send `{"author":"Jane Doe","license":"cc-by-4.0"}` to `PUT /voice-actors/{id}/picture/credit`; ' +
          "anyone may add a missing credit, changing an existing one needs an administrator or trusted account. Voice actor reads return the credit as `picture_credit`.",
        "## Companies",
        "Studios, toy makers and publishers are all companies, told apart by `roles` (`studio`, `manufacturer`, `publisher`). " +
          "`GET /companies` (`q`, `role`) and `GET /companies/{id}` read them (`credits:read`); `POST /companies` (`companies:create`), `PATCH /companies/{id}` and `POST /companies/{id}/logo` (`companies:update`, administrators only) write them. " +
          "A project lists its companies in `companies` as `{company_id, role}`, the role being what the company did on that project; `studio_id` is its main dubbing studio. The `/studios` routes are the companies with the role `studio`, with the same ids.",
        "## Maintaining project crew",
        "Use `GET /jobs` for job IDs, `GET /voice-actors?q=` for person IDs (crew members are people of the same table) and `GET /studios?q=` for studio IDs, which `PATCH /projects/{projectId}` takes as `studio_id`. A studio that does not exist yet is created with `POST /studios` (`studios:create`); a name that is already taken returns `409 duplicate_candidate` with the existing studio. Read a whole studio with `GET /studios/{id}` (`credits:read`). Complete or correct an existing studio with `PATCH /studios/{id}` (`studios:update`, administrators only), sending only the fields to change. Give a studio its logo with `POST /studios/{id}/logo` (`multipart/form-data`, `studios:update`, administrators only): the image goes in the `file` part and `logo_author` and `logo_license` are required, like a voice actor's photo. " +
          "Use `GET /projects/{projectId}/crew` to read assignments, including names. " +
          'Send `{"assignments":[{"job_id":1,"person_id":123}]}` to `POST /projects/{projectId}/crew/sync`. ' +
          "Add `?dry_run=true` to preview the batch. Each assignment returns `create` or `unchanged` in request order. " +
          "A job can have several people (two adapters, say): send one assignment per person, in one request or several. " +
          "A person already assigned to the job is `unchanged`, a different person is added next to them, and nothing is ever removed. " +
          "Reads require `credits:read`. Sync and preview require `credits:create`.",
        "## Maintaining credits",
        "1. Find the voice actor with `GET /voice-actors?q=` (name search). If they are missing, create them with `POST /voice-actors`: " +
          "a name matching an existing actor (ignoring case, accents and hyphens) is refused with `409 duplicate_candidate` and the matches, " +
          "so use the existing actor, or, for a real homonym, resend with a `tmdb_id`, `wikidata_id` or `date_of_birth` that differs from each match's own " +
          "(an identifier the match lacks proves nothing). An identical name is refused for now. Merging duplicates is website-only.\n" +
          "2. Read what exists: `GET /{type}/{id}` (projects), `GET /{type}/{id}/credits?language=` and " +
          "`GET /{type}/{id}/characters` (character names already used, and a game's registered characters with their IGDB links and, in `character_id`, the DubbingBase character they belong to across titles). " +
          "For a game, register a missing character with `POST /games/{id}/characters` (a name already registered is returned, not duplicated) and " +
          "link it to its IGDB character with `igdb_character_id` or `PATCH /games/{id}/characters/{characterId}`; ids are stored as given, " +
          "so copy them from IGDB. To make a game character part of a DubbingBase character shared across titles, use `PUT /games/{id}/characters/{characterId}/character` with `character_id` (link, move, or `null` to unlink) or `create_character` (create one and link in one step). " +
          "Then reference it as `game_character_id` on credits. Characters that share an actor, such as Taylor and Tanya, are separate characters. " +
          "Reuse existing character names exactly: a credit is identified by media, language, voice actor, cast id and character name.\n" +
          "3. Sync with `POST /{type}/{id}/credits/sync` (up to 50 credits). A credit is identified by language, voice actor, cast id and character name. " +
          "Each item comes back `create` (missing, added), `update` (it exists but `performance` or `cast_rank` differs, so `changes` lists `from`/`to` and it is changed) or `unchanged`. " +
          "Omit `performance` or `cast_rank` to leave an existing credit's value alone; a new credit gets `dialogues` and no rank. " +
          "Credits you do not list are never touched. The call is idempotent: sending the same body again returns `unchanged` for everything.\n" +
          "4. Add `?dry_run=true` to preview the same result without writing; a `create` item carries `would_create` and an `update` item its `changes`, including a `cast_rank` change. " +
          "When items carry `cast_rank`, the response's `cast_order` shows the game's whole order before and after, including characters that shift; send the dry run's `cast_order.version` back as `cast_order_version` and the real sync is refused with 412 if the order changed in between. " +
          "The sync is all or nothing: if one item is rejected, nothing is written and the error names it (`credits.2`). " +
          "If you leave `game_character_id` out and one credit with that name, voice actor and cast id is already linked to a game character, it is matched to that credit and `linked_game_character_id` returns the character; several such credits give 409 `ambiguous_credit`. " +
          "If you send `game_character_id` and the voice actor already has a credit with that role name that is not linked to a game character, the item is refused with 409 `unlinked_credit_exists` naming that credit; link it with PATCH and `game_character_id` (plus `actor_id: null` if it has a cast id, since a game credit holds one or the other) so it keeps its id, history and review state. " +
          "The token needs both `credits:create` and `credits:update`.\n" +
          "5. Fix a single credit with `PATCH /{type}/{id}/credits/{workId}`: `performance`, `character_name`, `actor_id`, `game_character_id` and `cast_rank` (send only what changes). " +
          "`cast_rank` (games only) moves the credit's game character to that position of the game's cast order and shifts the others; null takes it out. " +
          "The credit must have a `game_character_id` (409 `unlinked_credit` otherwise), and the rank can be at most one past the end of the order (422). " +
          "Ranks shown on credits are the order's positions, so they are never tied or skipped. " +
          "`GET` and `PATCH` return an `ETag`; send it back as `If-Match` on PATCH and a credit changed in the meantime is refused with 412 `precondition_failed` instead of being overwritten. " +
          "This is how to complete a credit that has no character name: it keeps its id, history and review state. " +
          "A sync item for a voice actor who already has a nameless credit with the same cast id is refused with 409 `nameless_credit_exists` naming that credit, so complete it with PATCH. " +
          "Delete a credit that should not exist with `DELETE /{type}/{id}/credits/{workId}` (`credits:delete`, optional `If-Match`): it removes the credit and its votes and keeps both in the audit log. Prefer PATCH to correct a credit and the duplicate merge below for duplicates.\n" +
          "6. Cast ranking is available only for games. Use a full GET to obtain the ETag for If-Match (HEAD does not supply it). A game's cast order is shared by every language: `GET /games/{id}/cast-order` returns its ranked characters at positions 1..n with an `ETag`, and `PUT /games/{id}/cast-order` replaces the whole list (`If-Match` required; 412 if it changed). " +
          "The game page lists ranked characters first (the cast order says who the main characters are), then the others: voiced, then alphabetical. Any character can be ranked; new IGDB or DubbingBase characters stay unranked until placed, and existing positions never move on their own.",
        "## Rules",
        "Writes behave as if the token's owner made them. Credits carry a `reviewed_status`: `waiting` (added by someone " +
          "who is not trusted for that voice actor, pending an editor's verification), `accepted` (verified) or `rejected`. " +
          "Tokens belong to admins, who are trusted, so credits the API adds are `accepted` straight away, while changing a credit with PATCH keeps its status; the API returns credits of every status; " +
          "no separate review step applies to API writes. Each change is " +
          "audited as made through the API and reported to the DubbingBase admins. " +
          "A credit for a language with no dubbing project yet creates that project. " +
          "Movie and show credits can carry both `actor_id` and a registered role ID. Keep `actor_id` so the credit stays on the actor’s cast card. On games, `game_character_id` may reference a registered character " +
          "(use either `actor_id` or `game_character_id`, not both). Only add credits you can source; " +
          "do not guess names or ids.",
      ].join("\n\n"),
    },
    paths,
    components: {
      schemas,
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description: `Personal API token. Scopes (resource:read, create or update): ${API_SCOPES.join(", ")}.`,
        },
      },
    },
  };
}
