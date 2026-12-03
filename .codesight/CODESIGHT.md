# dubbing-base-monorepo — AI Context Map

> **Stack:** nuxt | none | vue | typescript
> **Monorepo:** @app/website, @app/supabase, @app/locales, @app/shared-logic

> 116 routes | 39 models | 156 components | 174 lib files | 56 env vars | 15 middleware | 45% test coverage
> **Token savings:** this file is ~23,200 tokens. Without it, AI exploration would cost ~191,800 tokens. **Saves ~168,500 tokens per conversation.**
> **Last scanned:** 2026-12-03 15:54 — re-run after significant changes

---

# Routes

## CRUD Resources

- **`/api/characters`** GET | GET/:id | PATCH/:id → Character
- **`/api/v1/:type/:id/characters`** GET | POST | GET/:id | PATCH/:id → Character

## Other Routes

- `GET` `/api/actor/:id` params(id) [auth, cache]
- `POST` `/api/admin/queue/clear` [auth, queue]
- `DELETE` `/api/admin/queue/item` [auth, queue]
- `GET` `/api/admin/queue` [auth, queue]
- `POST` `/api/admin/voice-actors/:id/merge-preview` params(id) [auth, cache]
- `POST` `/api/admin/voice-actors/:id/merge` params(id) [auth, cache]
- `POST` `/api/admin/work-duplicates/merge` [auth]
- `GET` `/api/admin/work-duplicates` [auth, cache]
- `GET` `/api/advertisement/:id` params(id)
- `GET` `/api/audiobook/:id` params(id)
- `GET` `/api/career-grid` ✓
- `GET` `/api/character/:source/:id` params(source, id)
- `GET` `/api/character-portraits` [cache] ✓
- `POST` `/api/count-voice-actor-works` ✓
- `GET` `/api/dashboard-stats` [auth]
- `POST` `/api/delete_user` [auth]
- `GET` `/api/detail-collections` ✓
- `GET` `/api/entity-history` [auth] ✓
- `GET` `/api/episode/index`
- `GET` `/api/find_duplicate_voice_actors` [auth] ✓
- `GET` `/api/game/:id` params(id) [auth]
- `GET` `/api/game-cast-order/:gameId` params(gameId) [auth]
- `PUT` `/api/game-cast-order/:gameId` params(gameId) [auth]
- `POST` `/api/game-characters/:id/character` params(id) [auth]
- `PUT` `/api/game-characters/:id/character` params(id) [auth]
- `PUT` `/api/game-characters/:id` params(id) [auth]
- `POST` `/api/game-characters` [auth] ✓
- `GET` `/api/get-random-task` ✓
- `POST` `/api/get-random-task` [auth] ✓
- `GET` `/api/get-studio-details` ✓
- `GET` `/api/health`
- `GET` `/api/home-stats`
- `POST` `/api/internal-media-create` [auth] ✓
- `GET` `/api/internal-media-credits` ✓
- `POST` `/api/link-user-voice-actor` [auth] ✓
- `POST` `/api/link-voice-actor` [auth] ✓
- `GET` `/api/list-voice-actors`
- `GET` `/api/list_users` [auth]
- `GET` `/api/media-catalog` [db]
- `POST` `/api/media-queue` [auth, queue] ✓
- `GET` `/api/movie/:id` params(id)
- `POST` `/api/movie-characters/:id/character` params(id) [auth]
- `PUT` `/api/movie-characters/:id/character` params(id) [auth]
- `GET` `/api/podcast/:id` params(id)
- `POST` `/api/prepare-trending-media` [auth, queue]
- `POST` `/api/prepare_game` [auth] ✓
- `POST` `/api/process-media-queue` [auth, cache, queue] ✓
- `GET` `/api/recent-voice-actors`
- `POST` `/api/revert-history-entry` [auth, db] ✓
- `POST` `/api/revert-task` [auth, db]
- `POST` `/api/save-dubbing-project` [auth] ✓
- `POST` `/api/save-metadata` [auth] ✓
- `POST` `/api/save-studio` [auth] ✓
- `POST` `/api/save-toy-metadata` [auth] ✓
- `GET` `/api/search/index` [db]
- `GET` `/api/search-voice-actors`
- `GET` `/api/season/index`
- `GET` `/api/show/:id` params(id)
- `POST` `/api/show-characters/:id/character` params(id) [auth]
- `PUT` `/api/show-characters/:id/character` params(id) [auth]
- `POST` `/api/submit-task` [auth, db, upload] ✓
- `POST` `/api/submit-user-report` [auth, db] ✓
- `DELETE` `/api/tokens/:id` params(id) [auth, db, cache]
- `GET` `/api/tokens/index` [auth, cache]
- `POST` `/api/tokens/index` [auth, db, cache]
- `GET` `/api/top-contributors` ✓
- `GET` `/api/top-voice-actors` ✓
- `GET` `/api/toy/:id` params(id)
- `GET` `/api/toy-metadata/:id` params(id)
- `GET` `/api/trending/games` [cache]
- `GET` `/api/trending/movies` [cache] ✓
- `GET` `/api/trending/shows` [cache]
- `GET` `/api/trending/voice-actors`
- `POST` `/api/unlink-user-voice-actor` [auth] ✓
- `POST` `/api/update-voice-actor` [auth, cache, upload] ✓
- `POST` `/api/update_user_role` [auth]
- `POST` `/api/upload-profile-picture` [auth, upload] ✓
- `PUT` `/api/v1/:type/:id/cast/:castId/character` params(type, id, castId) [auth]
- `GET` `/api/v1/:type/:id/cast-order` params(type, id)
- `PUT` `/api/v1/:type/:id/cast-order` params(type, id) [auth]
- `PUT` `/api/v1/:type/:id/characters/:characterId/character` params(type, id, characterId) [auth]
- `GET` `/api/v1/:type/:id/credits/:workId` params(type, id, workId)
- `PATCH` `/api/v1/:type/:id/credits/:workId` params(type, id, workId) [auth]
- `GET` `/api/v1/:type/:id/credits/index` params(type, id)
- `POST` `/api/v1/:type/:id/credits/sync` params(type, id) [auth]
- `GET` `/api/v1/:type/:id/index` params(type, id)
- `POST` `/api/v1/:type/:id/projects/index` params(type, id) [auth]
- `POST` `/api/v1/:type/index` params(type) [auth]
- `GET` `/api/v1/jobs/index`
- `GET` `/api/v1/projects/:projectId/crew/index` params(projectId)
- `POST` `/api/v1/projects/:projectId/crew/sync` params(projectId) [auth]
- `GET` `/api/v1/projects/:projectId` params(projectId)
- `PATCH` `/api/v1/projects/:projectId` params(projectId) [auth]
- `GET` `/api/v1/voice-actors/:id/credits` params(id)
- `GET` `/api/v1/voice-actors/:id/duplicate-candidates` params(id)
- `POST` `/api/v1/voice-actors/:id/merge-preview` params(id)
- `POST` `/api/v1/voice-actors/:id/merge` params(id) [auth]
- `PUT` `/api/v1/voice-actors/:id/picture/credit` params(id) [auth, upload]
- `POST` `/api/v1/voice-actors/:id/picture` params(id) [auth, upload]
- `GET` `/api/v1/voice-actors/:id` params(id)
- `PATCH` `/api/v1/voice-actors/:id` params(id) [auth]
- `GET` `/api/v1/voice-actors/index`
- `POST` `/api/v1/voice-actors/index` [auth, email]
- `GET` `/api/voice-actor/:id` params(id)
- `POST` `/api/voice-actor-picture-credit` [auth] ✓
- `GET` `/routes/api/v1/docs`
- `GET` `/routes/api/v1/openapi.json`
- `ALL` `/routes/sitemap.xml`
- `GET` `/routes/sitemaps/:file` params(file)
- `ALL` `/routes/sitemaps/pages.xml`

---

# Schema

### voice_actors
- id: bigint (required)
- tmdb_id: bigint (fk)

### source
- id: bigint (required)
- user_id: bigint (fk)
- suggested_at: timestamp without time zone (default)

### work
- id: bigint (required)
- content_id: bigint (required, fk)
- actor_id: bigint (required, fk)
- voice_actor_id: bigint (fk)
- highlight: boolean (default)
- source_id: bigint (fk)

### user_profiles
- id: uuid (pk)
- user_id: uuid (required, fk)
- bio: text
- nationality: text
- date_of_birth: date
- social_media_links: jsonb

### user_profile_links
- id: uuid (pk)
- user_id: uuid (required, fk)
- profile_id: uuid (required, fk)

### user_voice_actor_links
- id: uuid (pk)
- user_id: uuid (required, fk)
- voice_actor_id: integer (required, fk)

### votes
- id: bigint (pk)
- user_id: uuid (required, fk)
- work_id: bigint (required, fk)
- vote_type: text (required)

### dubbing_projects
- id: bigint (pk)
- content_id: bigint (required, fk)
- content_type: text (required)
- language: text (default)
- studio: text
- artistic_director: text
- adaptation: text
- recording: text
- editing: text
- mixing: text
- project_manager: text
- creative_supervision: text
- status: text

### studios
- id: bigint (pk)
- name: text (required)
- description: text
- country: text
- city: text
- website_url: text
- logo_url: text

### dubbing_project_crew
- id: bigint (pk)
- dubbing_project_id: bigint (required, fk)
- person_id: bigint (required, fk)
- job: text (required)

### jobs
- id: bigint (pk)
- name: text (required)

### project_attachments
- id: bigint (pk)
- dubbing_project_id: bigint (required, fk)
- file_path: text (required)
- file_name: text (required)
- description: text
- created_by: uuid (default)

### voice_actor_subscriptions
- user_id: uuid (required, fk)
- voice_actor_id: bigint (required, fk)

### user_reports
- id: uuid (pk)
- reporter_id: uuid (required, fk)
- target_url: text (required)
- reason: text (required)
- details: text

### audit_logs
- id: uuid (pk)
- user_id: uuid (fk)
- entity_type: text (required)
- entity_id: text (required, fk)
- previous_value: jsonb
- new_value: jsonb
- points_awarded: integer (default)
- reverted_at: timestamp(tz)

### gamification_task_locks
- category: text (required)
- entity_id: text (required, fk)
- locked_at: timestamp(tz) (default)

### dubbing_languages
- code: text (pk)

### dubbing_language_reviews
- id: bigint (pk)
- decision: jsonb (required)
- source_snapshot: jsonb (required)
- target_snapshot: jsonb
- applied_at: timestamp(tz) (required)

### legacy_wiki_check_reprocesses
- archived_msg_id: bigint (pk, fk)
- tmdb_id: bigint (required, fk)
- outcome: text (required)
- queued_msg_id: bigint (required, fk)
- processed_at: timestamp(tz) (required)

### metadata_write_requests
- actor_id: uuid (required, fk)
- request_id: uuid (required, fk)
- entity_type: text (required)
- payload_fingerprint: text (required)
- entity_id: text (required, fk)
- audit_log_id: uuid (required, fk)
- result: jsonb (required)

### voice_actor_write_requests
- actor_id: uuid (required, fk)
- request_id: uuid (required, fk)
- voice_actor_id: bigint (required, fk)
- payload_fingerprint: text (required)
- audit_log_id: uuid (fk)
- result: jsonb (required)

### regional_assignment_requests
- actor_id: uuid (required, fk)
- request_id: uuid (required, fk)
- request_fingerprint: text (required)
- result_project_id: bigint (required, fk)
- metadata: jsonb (required)

### regional_assignment_request_audits
- actor_id: uuid (required, fk)
- request_id: uuid (required, fk)
- audit_log_id: uuid (required, fk)
- metadata: jsonb (required)

### toy_metadata
- content_id: bigint (pk, fk)
- name: text (required)
- manufacturer: text check (manufacturer is
- product_line: text check (product_line is
- release_year: integer check (release_year is
- cover_url: text check (
    cover_url is

### gamification_task_submission_results
- claim_id: uuid (pk, fk)
- user_id: uuid (required, fk)
- submission_fingerprint: text (required)
- points_awarded: integer (required)

### admin_credit_import_requests
- admin_id: uuid (required, fk)
- request_id: uuid (required, fk)
- request_fingerprint: text (required)
- result: jsonb (required)

### user_voice_actor_link_requests
- actor_id: uuid (required, fk)
- request_id: uuid (required, fk)
- operation: text (required)
- payload_fingerprint: text (required)
- target_user_id: uuid (required, fk)
- voice_actor_id: integer (required, fk)
- expected_link_id: uuid (fk)
- result_link_id: uuid (fk)
- result_changed: boolean
- audit_log_id: uuid (fk)
- completed_at: timestamp(tz)

### game_characters
- id: uuid (pk)
- igdb_game_id: bigint (required, fk)
- name: text (required)
- igdb_character_id: bigint check (igdb_character_id is (fk)
- wikidata_qid: text check (
    wikidata_qid is
- created_by: uuid (required)
- updated_by: uuid (required)

### api_tokens
- id: uuid (pk)
- user_id: uuid (required, fk)
- name: text (required)
- prefix: text (required)
- token_hash: text (required)
- expires_at: timestamp(tz)
- last_used_at: timestamp(tz)
- revoked_at: timestamp(tz)

### media
- id: bigint (pk)
- kind: text (required)

### characters
- id: uuid (pk)
- name: text (required)
- created_by: uuid (required)
- updated_by: uuid (required)

### movie_characters
- id: uuid (pk)
- media_id: bigint (required, fk)
- name: text (required)
- wikidata_qid: text check (wikidata_qid is
- character_id: uuid (fk)
- created_by: uuid (required)
- updated_by: uuid (required)

### show_characters
- id: uuid (pk)
- media_id: bigint (required, fk)
- name: text (required)
- wikidata_qid: text check (wikidata_qid is
- character_id: uuid (fk)
- created_by: uuid (required)
- updated_by: uuid (required)

### game_cast_orders
- media_id: bigint (pk, fk)
- version: bigint (required)
- updated_by: uuid (fk)

### game_cast_order_entries
- game_character_id: uuid (required, fk)
- media_id: bigint (required, fk)
- position: integer (required)

### images
- bucket: text (required)
- path: text (required)
- author: text (required)
- source_url: text
- uploaded_by: uuid (fk)

### api_token_credit_quota
- token_id: uuid (required, fk)
- hour_start: timestamp(tz) (required)
- write_count: integer (required)

### voice_actor_merge_requests
- user_id: uuid (required, fk)
- request_id: uuid (required, fk)
- fingerprint: text (required)
- audit_id: uuid (required, fk)
- reason: text (required)
- receipt: jsonb (required)

### voice_actor_merge_aliases
- duplicate_id: bigint (pk, fk)
- survivor_id: bigint (required, fk)

---

# Components

- **app** [client] — `apps/website/src/app.vue`
- **AppChip** [client] — props: tone, size, dashed, uppercase, to, href — `apps/website/src/components/AppChip.vue`
- **AppFilterChip** [client] — props: selected, to, dashed, size — `apps/website/src/components/AppFilterChip.vue`
- **CharacterPhoto** [client] — props: image — `apps/website/src/components/CharacterPhoto.vue`
- **CreditStatusBadge** [client] — props: status — `apps/website/src/components/CreditStatusBadge.vue`
- **EntityHistory** [client] — props: type, entityId, entityName — `apps/website/src/components/EntityHistory.vue`
- **Footer** [client] — `apps/website/src/components/Footer.vue`
- **ForceEnqueueButton** [client] — props: mediaType, mediaId, seasonNumber, episodeNumber, wikipediaLanguage — `apps/website/src/components/ForceEnqueueButton.vue`
- **Header** [client] — `apps/website/src/components/Header.vue`
- **HeaderPreferenceSelects** [client] — props: initialOpen — `apps/website/src/components/HeaderPreferenceSelects.vue`
- **HeaderPreferences** [client] — `apps/website/src/components/HeaderPreferences.vue`
- **HomeBelowFoldSections** [client] — `apps/website/src/components/HomeBelowFoldSections.vue`
- **HomeScrollRail** [client] — props: id — `apps/website/src/components/HomeScrollRail.vue`
- **HomeSearchTypeSelect** [client] — props: modelValue — `apps/website/src/components/HomeSearchTypeSelect.vue`
- **IgdbIcon** [client] — `apps/website/src/components/IgdbIcon.vue`
- **ImageCropperDialog** [client] — props: file, outputSize, title — `apps/website/src/components/ImageCropperDialog.vue`
- **LanguageBanner** [client] — `apps/website/src/components/LanguageBanner.vue`
- **MediaCatalogPage** [client] — props: type — `apps/website/src/components/MediaCatalogPage.vue`
- **MediaSkeleton** [client] — `apps/website/src/components/MediaSkeleton.vue`
- **PaginatedResponsiveGrid** [client] — props: items, pageSize, totalItems, page, gridClass, paginationLabel, showTopPagination, itemKey — `apps/website/src/components/PaginatedResponsiveGrid.vue`
- **PaginationControls** [client] — props: page, totalItems, scrollTargetId, label, position, pageSize — `apps/website/src/components/PaginationControls.vue`
- **PersonSkeleton** [client] — `apps/website/src/components/PersonSkeleton.vue`
- **PwaLifecycleBanner** [client] — `apps/website/src/components/PwaLifecycleBanner.vue`
- **ReportModal** [client] — props: open, targetUrl — `apps/website/src/components/ReportModal.vue`
- **SearchFilters** [client] — props: modelValue — `apps/website/src/components/SearchFilters.vue`
- **SearchResultItem** [client] — props: result, href, mediaTypeLabel, selected, disabled — `apps/website/src/components/SearchResultItem.vue`
- **UnderConstruction** [client] — `apps/website/src/components/UnderConstruction.vue`
- **AsyncAutocomplete** [client] — props: modelValue, options, loading, placeholder, ariaLabel, disabled, allowCreate, displayFn, searchFn — `apps/website/src/components/admin/AsyncAutocomplete.vue`
- **CastAvatar** [client] — props: name — `apps/website/src/components/admin/CastAvatar.vue`
- **CastNote** [client] — `apps/website/src/components/admin/CastNote.vue`
- **CastPerformanceField** [client] — `apps/website/src/components/admin/CastPerformanceField.vue`
- **CastVoiceActorField** [client] — props: options — `apps/website/src/components/admin/CastVoiceActorField.vue`
- **CreateStudioDialog** [client] — props: open, initialName, create — `apps/website/src/components/admin/CreateStudioDialog.vue`
- **CreateVoiceActorDialog** [client] — props: open, initialQuery, status — `apps/website/src/components/admin/CreateVoiceActorDialog.vue`
- **EditorHero** [client] — props: title, eyebrow, backTo, backLabel, posterUrl, chips — `apps/website/src/components/admin/EditorHero.vue`
- **EditorSaveBar** [client] — props: status, isDirty, errorMessage, saveLabel, formId, disabled — `apps/website/src/components/admin/EditorSaveBar.vue`
- **EditorTabs** [client] — props: items — `apps/website/src/components/admin/EditorTabs.vue`
- **EditorToast** [client] — props: toast — `apps/website/src/components/admin/EditorToast.vue`
- **FormCard** [client] — props: title — `apps/website/src/components/admin/FormCard.vue`
- **FormField** [client] — props: label — `apps/website/src/components/admin/FormField.vue`
- **GameCastOrderCard** [client] — props: gameId, characters, projectCharacterIds — `apps/website/src/components/admin/GameCastOrderCard.vue`
- **LanguageSelect** [client] — props: id — `apps/website/src/components/admin/LanguageSelect.vue`
- **ProjectCastWorkspace** [client] — props: rows, selectedKey, showOriginalActor — `apps/website/src/components/admin/ProjectCastWorkspace.vue`
- **ProjectCrewCard** [client] — props: title, description, studioLabel, fields, crew, studioOptions, voiceActorOptions, lookups — `apps/website/src/components/admin/ProjectCrewCard.vue`
- **ProjectEditorLayout** [client] — props: title, eyebrow, backTo, backLabel, posterUrl, chips, projectsBasePath, projects, projectIdParam, languageLabel — `apps/website/src/components/admin/ProjectEditorLayout.vue`
- **ProjectSettingsCard** [client] — props: idPrefix — `apps/website/src/components/admin/ProjectSettingsCard.vue`
- **SimpleCastRoleDetail** [client] — props: voiceActorOptions, lookups, roleLabel — `apps/website/src/components/admin/SimpleCastRoleDetail.vue`
- **TextField** [client] — props: label, id, type, placeholder, hint, maxlength, min, max, rows, multiline — `apps/website/src/components/admin/TextField.vue`
- **UnsavedChangesDialog** [client] — props: open — `apps/website/src/components/admin/UnsavedChangesDialog.vue`
- **VoiceActorMergeReview** [client] — props: keepId — `apps/website/src/components/admin/VoiceActorMergeReview.vue`
- **BarChart** [client] — `apps/website/src/components/admin/charts/BarChart.vue`
- **LineChart** [client] — `apps/website/src/components/admin/charts/LineChart.vue`
- **PieChart** [client] — `apps/website/src/components/admin/charts/PieChart.vue`
- **AdvertisementProjectEditor** [client] — `apps/website/src/components/admin/editors/AdvertisementProjectEditor.vue`
- **AudiobookProjectEditor** [client] — `apps/website/src/components/admin/editors/AudiobookProjectEditor.vue`
- **GameProjectEditor** [client] — `apps/website/src/components/admin/editors/GameProjectEditor.vue`
- **MovieProjectEditor** [client] — `apps/website/src/components/admin/editors/MovieProjectEditor.vue`
- **PodcastProjectEditor** [client] — `apps/website/src/components/admin/editors/PodcastProjectEditor.vue`
- **ShowProjectEditor** [client] — `apps/website/src/components/admin/editors/ShowProjectEditor.vue`
- **TmdbProjectEditor** [client] — props: kind — `apps/website/src/components/admin/editors/TmdbProjectEditor.vue`
- **ToyProjectEditor** [client] — `apps/website/src/components/admin/editors/ToyProjectEditor.vue`
- **CharacterLinkPanel** [client] — props: roleKind, roleId, roleName, updatedAt, globalCharacter — `apps/website/src/components/character/CharacterLinkPanel.vue`
- **CharacterRoleLinks** [client] — props: kind, role, id, igdbUrl, tvdbUrl, wikidataQid — `apps/website/src/components/character/CharacterRoleLinks.vue`
- **MediaDetailsLayout** [client] — props: shareDub, title, backdropUrl, posterUrl, loading — `apps/website/src/components/layout/MediaDetailsLayout.vue`
- **PersonDetailsLayout** [client] — props: name, profileUrl, backdropUrl, loading — `apps/website/src/components/layout/PersonDetailsLayout.vue`
- **DetailsActionBar** [client] — `apps/website/src/components/layout/details/DetailsActionBar.vue`
- **DetailsActionButton** [client] — props: to, hover, tone — `apps/website/src/components/layout/details/DetailsActionButton.vue`
- **DetailsBackLink** [client] — props: to — `apps/website/src/components/layout/details/DetailsBackLink.vue`
- **DetailsCastHeader** [client] — props: title, subtitle, searchable, placeholder — `apps/website/src/components/layout/details/DetailsCastHeader.vue`
- **DetailsCrewCard** [client] — props: title, crew — `apps/website/src/components/layout/details/DetailsCrewCard.vue`
- **DetailsCrewList** [client] — props: crew — `apps/website/src/components/layout/details/DetailsCrewList.vue`
- **DetailsDubTabs** [client] — props: projects, activeId, languageLabel, count, original — `apps/website/src/components/layout/details/DetailsDubTabs.vue`
- **DetailsEditLink** [client] — props: to — `apps/website/src/components/layout/details/DetailsEditLink.vue`
- **DetailsEmptyState** [client] — `apps/website/src/components/layout/details/DetailsEmptyState.vue`
- **DetailsExternalLink** [client] — props: href — `apps/website/src/components/layout/details/DetailsExternalLink.vue`
- **DetailsHero** [client] — props: title, backdropUrl, blurBackdrop, imageUrl, imageAspectRatio — `apps/website/src/components/layout/details/DetailsHero.vue`
- **DetailsMetaChip** [client] — props: variant, label, href — `apps/website/src/components/layout/details/DetailsMetaChip.vue`
- **DetailsPage** [client] — `apps/website/src/components/layout/details/DetailsPage.vue`
- **DetailsReportButton** [client] — `apps/website/src/components/layout/details/DetailsReportButton.vue`
- **DetailsSectionTabs** [client] — props: modelValue, tabs — `apps/website/src/components/layout/details/DetailsSectionTabs.vue`
- **DetailsShareButton** [client] — props: title, dub, keepQuery — `apps/website/src/components/layout/details/DetailsShareButton.vue`
- **DetailsStudioLink** [client] — props: studio — `apps/website/src/components/layout/details/DetailsStudioLink.vue`
- **DetailsSynopsis** [client] — props: text — `apps/website/src/components/layout/details/DetailsSynopsis.vue`
- **DetailsVoiceCastCard** [client] — props: item — `apps/website/src/components/layout/details/DetailsVoiceCastCard.vue`
- **admin** [client] — `apps/website/src/layouts/admin.vue`
- **about** [client] — `apps/website/src/pages/about.vue`
- **[id]** [client] — `apps/website/src/pages/actor/[id].vue`
- **audit-logs** [client] — `apps/website/src/pages/admin/audit-logs.vue`
- **career-grid** [client] — `apps/website/src/pages/admin/career-grid.vue`
- **duplicates-va** [client] — `apps/website/src/pages/admin/duplicates-va.vue`
- **duplicates-work** [client] — `apps/website/src/pages/admin/duplicates-work.vue`
- **index** [client] — `apps/website/src/pages/admin/index.vue`
- **manual-merge-va** [client] — `apps/website/src/pages/admin/manual-merge-va.vue`
- **queue** [client] — `apps/website/src/pages/admin/queue.vue`
- **reports** [client] — `apps/website/src/pages/admin/reports.vue`
- **user-va-profiles** [client] — `apps/website/src/pages/admin/user-va-profiles.vue`
- **users** [client] — `apps/website/src/pages/admin/users.vue`
- **edit** [client] — `apps/website/src/pages/advertisement/[adId]/projects/[projectId]/edit.vue`
- **new** [client] — `apps/website/src/pages/advertisement/[adId]/projects/new.vue`
- **[id]** [client] — `apps/website/src/pages/advertisement/[id].vue`
- **new** [client] — `apps/website/src/pages/advertisement/new.vue`
- **advertisements** [client] — `apps/website/src/pages/advertisements.vue`
- **edit** [client] — `apps/website/src/pages/audiobook/[audiobookId]/projects/[projectId]/edit.vue`
- **new** [client] — `apps/website/src/pages/audiobook/[audiobookId]/projects/new.vue`
- **[id]** [client] — `apps/website/src/pages/audiobook/[id].vue`
- **audiobooks** [client] — `apps/website/src/pages/audiobooks.vue`
- **[id]** [client] — `apps/website/src/pages/character/[source]/[id].vue`
- **[id]** [client] — `apps/website/src/pages/characters/[id].vue`
- **claim-profile** [client] — `apps/website/src/pages/claim-profile.vue`
- **index** [client] — `apps/website/src/pages/contribute/index.vue`
- **play** [client] — `apps/website/src/pages/contribute/task/play.vue`
- **discussions** [client] — `apps/website/src/pages/discussions.vue`
- **edit** [client] — `apps/website/src/pages/game/[gameId]/projects/[projectId]/edit.vue`
- **new** [client] — `apps/website/src/pages/game/[gameId]/projects/new.vue`
- **[id]** [client] — `apps/website/src/pages/game/[id].vue`
- **games** [client] — `apps/website/src/pages/games.vue`
- **guidelines** [client] — `apps/website/src/pages/guidelines.vue`
- **index** [client] — `apps/website/src/pages/index.vue`
- **leaderboard** [client] — `apps/website/src/pages/leaderboard.vue`
- **legal** [client] — `apps/website/src/pages/legal.vue`
- **login** [client] — `apps/website/src/pages/login.vue`
- **[id]** [client] — `apps/website/src/pages/movie/[id].vue`
- **edit** [client] — `apps/website/src/pages/movie/[movieId]/projects/[projectId]/edit.vue`
- **new** [client] — `apps/website/src/pages/movie/[movieId]/projects/new.vue`
- **movies** [client] — `apps/website/src/pages/movies.vue`
- **[id]** [client] — `apps/website/src/pages/podcast/[id].vue`
- **edit** [client] — `apps/website/src/pages/podcast/[podcastId]/projects/[projectId]/edit.vue`
- **new** [client] — `apps/website/src/pages/podcast/[podcastId]/projects/new.vue`
- **new** [client] — `apps/website/src/pages/podcast/new.vue`
- **podcasts** [client] — `apps/website/src/pages/podcasts.vue`
- **privacy** [client] — `apps/website/src/pages/privacy.vue`
- **api-key** [client] — `apps/website/src/pages/profile/api-key.vue`
- **index** [client] — `apps/website/src/pages/profile/index.vue`
- **settings** [client] — `apps/website/src/pages/profile/settings.vue`
- **profile** [client] — `apps/website/src/pages/profile.vue`
- **register** [client] — `apps/website/src/pages/register.vue`
- **search** [client] — `apps/website/src/pages/search.vue`
- **series** [client] — `apps/website/src/pages/series.vue`
- **[episodeNumber]** [client] — `apps/website/src/pages/show/[id]/season/[seasonNumber]/episode/[episodeNumber].vue`
- **[seasonNumber]** [client] — `apps/website/src/pages/show/[id]/season/[seasonNumber].vue`
- **[id]** [client] — `apps/website/src/pages/show/[id].vue`
- **edit** [client] — `apps/website/src/pages/show/[showId]/projects/[projectId]/edit.vue`
- **new** [client] — `apps/website/src/pages/show/[showId]/projects/new.vue`
- **[id]** [client] — `apps/website/src/pages/studio/[id].vue`
- **edit** [client] — `apps/website/src/pages/studio/[studioId]/edit.vue`
- **studios** [client] — `apps/website/src/pages/studios.vue`
- **terms-api** [client] — `apps/website/src/pages/terms-api.vue`
- **terms** [client] — `apps/website/src/pages/terms.vue`
- **[id]** [client] — `apps/website/src/pages/toy/[id].vue`
- **edit** [client] — `apps/website/src/pages/toy/[toyId]/projects/[projectId]/edit.vue`
- **new** [client] — `apps/website/src/pages/toy/[toyId]/projects/new.vue`
- **new** [client] — `apps/website/src/pages/toy/new.vue`
- **toys** [client] — `apps/website/src/pages/toys.vue`
- **[id]** [client] — `apps/website/src/pages/voice-actor/[id].vue`
- **edit** [client] — `apps/website/src/pages/voice-actor/[voiceActorId]/edit.vue`
- **voice-actors** [client] — `apps/website/src/pages/voice-actors.vue`

---

# Libraries

- `apps/website/server/api/movie/[id].get.ts` — function fetchMovieData: (event, movieId) => void
- `apps/website/server/api/show/[id].get.ts` — function fetchShowData: (event, showId) => void
- `apps/website/server/api/trending/games.get.ts` — function getTrendingGamesResponse: (event, language, config, igdbClient, language?) => Promise<IgdbTrendingGamesResult>;
- `apps/website/server/utils/actor-page-response.ts`
  - function pickTrendingBackdropPath: (creditGroups) => string | null
  - function actorPageResponse: (actor, unknown>, actorCredits, unknown>[], voiceRoles, profilePath, backdropPath, options?) => void
  - type ActorPageVoiceRole
- `apps/website/server/utils/api/advertisement.ts` — class AdvertisementClient
- `apps/website/server/utils/api/igdb.ts`
  - function isIgdbGame: (value) => value is IgdbGame
  - function isIgdbCharacter: (value) => value is IgdbCharacter
  - class IgdbClient
  - interface IgdbTrendingGamesResult
  - interface IgdbPopularityPrimitive
- `apps/website/server/utils/api/openlibrary.ts` — function buildOpenLibraryCoverUrl: (coverId, size) => string, class OpenLibraryClient
- `apps/website/server/utils/api/podcast.ts` — class PodcastClient, interface ITunesPodcastResult
- `apps/website/server/utils/api/tmdb.ts` — function tmdbEdgeCacheTtl: (endpoint) => number, class TMDBClient
- `apps/website/server/utils/api/toy.ts` — class ToyClient
- `apps/website/server/utils/api/tvdb.ts` — class TVDBClient, const TVDB_AUTH_TOKEN_NAMESPACE
- `apps/website/server/utils/api-v1/cast-order.ts` — function toCastOrderResponse: (order, igdbGameId) => v.InferOutput<typeof CastOrderResponse>, const CastOrderResponse
- `apps/website/server/utils/api-v1/credits.ts`
  - function toCredit: (row, segment, contentId) => CreditOutput
  - function creditCastRank: (row, "game_character">) => void
  - function requireMedia: (event, key) => Promise<void>
  - function requireCredit: (event, key, workId) => void
  - function errorCode: (error) => string
  - function mutateCredits: (event, userId, tokenId, operation, items, label) => void
  - _...8 more_
- `apps/website/server/utils/api-v1/define.ts`
  - function defineApiRoute: (definition, TQuery, TResponse, TBody>) => void
  - function operationFor: (docs, components) => void
  - interface UploadedFile
  - interface UploadDefinition
  - interface ApiRouteDefinition
  - interface ApiRouteDocs
  - _...1 more_
- `apps/website/server/utils/api-v1/errors.ts` — class ApiError
- `apps/website/server/utils/api-v1/game-characters.ts`
  - function characterLinkError: (error, rpc) => ApiError
  - function characterError: (error, rpc) => ApiError
  - const GameCharacter
  - const GameCharacterWrite
  - const GameCharacterLink
- `apps/website/server/utils/api-v1/media.ts`
  - function mediaKey: (segment, id) => MediaKey
  - function sitePath: (segment, contentId) => string
  - function apiMediaPath: (segment, contentId) => string
  - function segmentOf: (contentType) => MediaSegment | null
  - interface MediaKey
  - type MediaSegment
  - _...8 more_
- `apps/website/server/utils/api-v1/movie-characters.ts`
  - function characterName: (value) => string
  - function findTmdbCastEntry: (credits, castId) => TmdbCastEntry | null
  - function derivedRequestId: (key, label) => Promise<string>
  - function movieCharacterError: (error, rpc) => ApiError
  - function linkMovieCharacter: (supabase, userId, role, body, idempotencyKey) => Promise<v.InferOutput<typeof MovieCharacterLink>>
  - interface TmdbCastEntry
  - _...5 more_
- `apps/website/server/utils/api-v1/projects.ts`
  - function toProject: (row) => ProjectOutput
  - function getProject: (event, projectId) => Promise<ProjectOutput>
  - type ProjectOutput
  - const Project
  - const ProjectSummary
  - const PROJECT_SELECT
- `apps/website/server/utils/api-v1/show-characters.ts`
  - function findTmdbCreditRole: (credits, creditId) => TmdbCreditRole | null
  - function showCharacterError: (error, rpc) => ApiError
  - function linkShowCharacter: (supabase, userId, role, body, idempotencyKey) => Promise<v.InferOutput<typeof ShowCharacterLink>>
  - interface TmdbCreditRole
  - const ShowCharacter
  - const ShowCharacterWrite
  - _...3 more_
- `apps/website/server/utils/api-v1/spec.ts` — function buildOpenApiSpec: () => void
- `apps/website/server/utils/api-v1/tokens.ts`
  - function hashApiToken: (token) => Promise<string>
  - function generateApiToken: () => void
  - function readBearerToken: (event) => string | null
  - function authenticateApiToken: (event, token) => Promise<ApiPrincipal | null>
  - interface ApiPrincipal
  - const API_TOKEN_PREFIX
- `apps/website/server/utils/api-v1/voice-actors.ts`
  - function withPictureCredits: (supabase, rows) => void
  - function withPictureCredit: (supabase, row) => void
  - type JsonValue
  - const VOICE_ACTOR_COLUMNS
  - const Json: v.GenericSchema<JsonValue>
  - const PictureCreditSchema
  - _...4 more_
- `apps/website/server/utils/auth-handlers.ts` — function defineUserHandler: (handler, user) => void, function defineAdminHandler: (handler, admin) => void
- `apps/website/server/utils/auth-session.ts` — function hasSupabaseAuthCookie: (cookieHeader, cookiePrefix) => boolean
- `apps/website/server/utils/auth.ts`
  - function resolveUser: (event) => Promise<User | null>
  - function requireUser: (event) => Promise<User>
  - function requireAdmin: (event) => Promise<User>
- `apps/website/server/utils/background.ts` — function scheduleBackgroundTask: (event, task, label) => void
- `apps/website/server/utils/cache/constants.ts`
  - function hashCacheValue: (value) => string
  - function buildCacheKey: (input) => string
  - class SimpleKeyValidator
  - interface CacheKeyInput
  - const CACHE_SCHEMA_VERSION
- `apps/website/server/utils/cache/edge-fetch.ts` — function createEdgeCachingFetch: (baseFetch, store) => typeof fetch
- `apps/website/server/utils/cache/edge.ts`
  - function edgeCache: (ttlSeconds) => EdgeCacheInit
  - function fetchWithEdgePostCache: (identity, ttlSeconds, send) => void
  - function rememberStale: (identity, body, ttlSeconds) => Promise<void>
  - function recallStale: (identity) => Promise<Response | null>
  - type EdgeCacheInit
- `apps/website/server/utils/cache/http.ts`
  - function getPublicCacheControl: (profile) => string
  - function getCloudflareCacheControl: (profile) => string
  - function setNoCacheHeaders: (event) => void
  - function setPublicCacheHeaders: (event, profile) => void
  - type CacheProfile
  - const NO_STORE_CACHE_CONTROL
- `apps/website/server/utils/cache/index.ts`
  - function createCacheNamespace: () => CacheNamespace<T>
  - class CacheNamespace
  - class SimpleCache
  - interface CacheKv
  - type CachePolicy
  - type CacheTTLPreset
  - _...2 more_
- `apps/website/server/utils/cache/public-pages.ts`
  - function isPublicCacheablePage: (pathname) => boolean
  - function shouldCachePublicPage: (request) => boolean
  - interface PublicPageRequest
- `apps/website/server/utils/cache/response-policy.ts`
  - function resolveCacheDecision: (input) => CacheDecision
  - function applyDefaultCachePolicy: (event) => void
  - function applyCachePolicy: (event, options) => void
  - interface CacheDecisionInput
  - type CacheDecision
- `apps/website/server/utils/cache/sqlite-store.ts`
  - function getSqliteCache: () => SqliteCache | null
  - class SqliteCache
  - interface HttpCacheStore
- `apps/website/server/utils/cache/wikipedia.ts`
  - function sortLanguagesByPopularity: (languages) => string[]
  - function extractAvailableLanguages: (sitelinks, {...}) => string[]
  - function cleanHeadingText: (raw) => string
  - function isDubbingSectionHeading: (heading) => boolean
  - function selectDubbingCandidateSections: (sections) => Promise<DubbingSectionCandidate[]>
  - function selectDubbingSections: (sections) => Promise<string[]>
  - _...6 more_
- `apps/website/server/utils/cast-order.ts`
  - function loadGameCastOrder: (event, igdbGameId) => Promise<GameCastOrder | null>
  - function applyCastPlacements: (current, placements) => CastPlacementResult
  - function castPlacementMessage: (result, {...}) => string
  - function castOrderEtag: (version) => string
  - function castOrderVersionFromEtag: (etag) => number | null
  - interface GameCastOrder
  - _...3 more_
- `apps/website/server/utils/character-identity.ts`
  - function parseLocaleQuery: (value) => string | undefined
  - function throwCharacterRpcError: (error, action) => never
  - function characterSearchFilters: (text, locale) => string[]
  - function findCharacters: (supabase, text, locale, limit) => Promise<CharacterSearchHit[]>
  - function sortCharacterAppearances: (appearances) => CharacterPageAppearance[]
  - function sortCharacterRoles: (roles) => CharacterPageRole[]
  - _...10 more_
- `apps/website/server/utils/contribution/task-submission-validation.ts`
  - function isTaskClaimId: (value) => value is string
  - function authorizeTaskContribution: (input) => void
  - function validateTaskContribution: (input) => TaskContribution
  - type TaskCategory
  - type TaskUpload
  - type TaskContributionInput
  - _...1 more_
- `apps/website/server/utils/db/client.ts` — function useSupabaseAdmin: (event?) => SupabaseClient<Database>
- `apps/website/server/utils/db/dubbing-project.ts` — function findOrCreateDubbingProject: (contentId, contentType, dubbingLanguage, actorId, voiceActorId, requestId) => Promise<number>
- `apps/website/server/utils/db/known-content-ids.ts`
  - function isKnownMedia: (kind, contentId) => Promise<boolean>
  - function isKnownActor: (actorId) => Promise<boolean>
  - function invalidateKnownContentIds: () => Promise<void>
- `apps/website/server/utils/db/queries.ts`
  - function getWorkByActor: (actorId) => void
  - function getActorPageWorkByActor: (actorId) => void
  - function getDubbingProjects: (contentId, contentType) => void
  - function getDubbingProjectsForMediaEndpoint: (contentId, contentType, projection) => void
  - function getAdvertisementPageDubbingProjects: (contentId) => void
  - function getMediaPageDubbingProjectData: (contentId, contentType) => void
  - _...10 more_
- `apps/website/server/utils/dubbing-language.ts` — function requireDubbingLanguage: (value) => DubbingLanguage
- `apps/website/server/utils/dubbing-region-detection.ts` — function detectDubbingRegionFromWikitext: ({...}, sections, }) => DubbingEvidence, type DubbingEvidence
- `apps/website/server/utils/entity-history.ts`
  - function isHistoryEntityType: (value) => value is HistoryEntityType
  - function displayValue: (value) => string | null
  - function changedFields: (kind, previous, next) => ChangedField[]
  - function safeHttpUrl: (value) => string | null
  - function diffSnapshots: (kind, previous, next) => HistoryChange[]
  - function toHistoryEntry: (row, entityType, context) => HistoryEntry | null
  - _...8 more_
- `apps/website/server/utils/error-message.ts` — function getErrorMessage: (error) => string
- `apps/website/server/utils/game-character-validation.ts`
  - function gameCharacterError: (statusCode, message) => void
  - function hasOnlyKeys: (value, unknown>, allowed) => void
  - function isUuid: (value) => value is string
- `apps/website/server/utils/game-characters.ts`
  - function mergeGameCharacters: (igdbCharacters, localCharacters) => ResolvedGameCharacter[]
  - function loadGameCharacterCatalog: (event, gameId, loadIgdbCharacters) => void
  - interface ResolvedGameCharacter
- `apps/website/server/utils/global-env.ts`
  - function toStringRecord: (value) => Record<string, string | undefined>
  - function getGlobalEnv: () => Record<string, string | undefined>
  - function getCloudflareEnv: (event) => Record<string, string | undefined>
- `apps/website/server/utils/history-revert.ts`
  - function evaluateRevert: (subject, current, unknown> | null) => RevertEvaluation
  - type RevertBlockReason
  - type RevertPlan
  - type RevertEvaluation
  - type RevertSubject
- `apps/website/server/utils/history-store.ts`
  - function normalizeEntityType: (entityType) => "voice_actor" | "studio" | "work" | null
  - function currentRowKey: (entityType, entityId) => string
  - function loadCurrentRows: (supabase, rows) => Promise<CurrentRows>
  - type CurrentRows
- `apps/website/server/utils/index.ts`
  - function getCloudflareKv: (event?) => CacheKv | null
  - function useCache: (event?) => SimpleCache
  - function useTmdbClient: () => TMDBClient
  - function useTvdbClient: () => TVDBClient
  - function useIgdbClient: (cache?) => IgdbClient
  - function useOpenLibraryClient: () => OpenLibraryClient
  - _...4 more_
- `apps/website/server/utils/internal-secret.ts` — function resolveInternalSecret: (runtimeSecret, cloudflareEnv) => string, function internalRequestHeaders: (secretKey) => Record<string, string>
- `apps/website/server/utils/llm.ts`
  - function areAllLlmQuotasExhausted: () => boolean
  - function getLlmQuotaCache: () => void
  - function llmGenerateObject: (prompt, schema, options?) => Promise<
- `apps/website/server/utils/media-page-credits.ts` — function mediaPageMovieCredits: (credits) => void, function mediaPageAggregateCredits: (credits) => void
- `apps/website/server/utils/media-queue-drain.ts`
  - function drainMediaQueues: (deps) => Promise<DrainSummary>
  - interface QueueLaneResult
  - interface DrainDependencies
  - interface DrainSummary
- `apps/website/server/utils/media-queue-readiness.ts`
  - function getReadyMediaQueueNames: (value) => MediaQueueName[]
  - type MediaQueueName
  - const mediaQueueNames
- `apps/website/server/utils/media-request.ts`
  - function parseSeasonQuery: (query, unknown>) => void
  - function parseEpisodeQuery: (query, unknown>) => void
  - function toMediaServiceError: (error, dependency) => void
  - function withMediaServiceTimeout: (request) => void
- `apps/website/server/utils/narrow.ts` — function asString: (value) => string | undefined
- `apps/website/server/utils/normalize.ts` — function normalizeString: (input) => string, function isExploitableVoiceActorName: (input) => boolean
- `apps/website/server/utils/notifications/contribution.ts` — function notifyContributionEdit: (event, user, "id" | "app_metadata">, edit) => void, type ContributionEdit
- `apps/website/server/utils/notifications/discord.ts`
  - function shortText: (text, max) => string
  - function errorFields: (operation, error, extra) => DiscordField[]
  - function normalizeDiscordUrl: (url) => string
  - function buildDiscordEmbed: (title, message, options?) => Record<string, unknown>
  - function beginDiscordDigest: (event) => void
  - function severityOf: (title, options?) => DiscordSeverity
  - _...12 more_
- `apps/website/server/utils/pagination.ts`
  - function parsePagination: (options) => ParsedPagination
  - function paginateArray: (items, options) => void
  - type PaginationOptions
  - type ParsedPagination
- `apps/website/server/utils/prepare-payload.ts`
  - function validatePrepareGamePayload: (payload) => Validated<PrepareGameInput>
  - function prepareGameFromPayload: (payload, prepare) => void
  - function validatePrepareMediaPayload: (payload) => Validated<PrepareMediaInput>
  - interface PrepareGameInput
  - interface PrepareMediaInput
- `apps/website/server/utils/queue-payload.ts`
  - function queueRequester: (value) => string | null
  - function queueRequesterRpcArgs: (value) => void
  - function validateDiscoveryPayload: (payload) => Validated<ValidQueueBase>
  - function validateCheckPayload: (payload) => Validated<ValidCheckPayload>
  - function validateExtractPayload: (payload) => Validated<ValidExtractPayload>
  - interface ValidQueueBase
  - _...3 more_
- `apps/website/server/utils/retryable-request.ts`
  - function isRetryableMediaRequestError: (error) => error is RetryableMediaRequestError
  - function isRetryableMediaRequestStatus: (status) => boolean
  - function createMediaResponseError: (provider, response) => Error
  - function fetchMediaRequest: (input, init?) => Promise<Response>
  - class RetryableMediaRequestError
- `apps/website/server/utils/scheduled-tasks.ts` — function scheduledTasksDisabled: (env, string | undefined>) => void, const SCHEDULED_TASKS_DISABLED_RESULT
- `apps/website/server/utils/search-ranking.ts`
  - function rankSearchResults: (items) => SearchItem[]
  - function getTmdbLocale: (locale) => string
  - function projectSearchResult: (item) => SearchItem
  - function orderCharacterHits: (hits, text) => Hit[]
  - type SearchItem
  - const MEDIA_TYPE_WEIGHTS: Readonly<Record<string, number>>
  - _...2 more_
- `apps/website/server/utils/services/media-preparation.ts`
  - function checkMediaDubbingSections: (options) => Promise<CheckSectionsResult>
  - function checkGameDubbingSections: (options) => Promise<CheckSectionsResult>
  - function extractMediaDubbingCredits: (options) => Promise<ExtractCreditsResult>
  - function extractGameDubbingCredits: (options) => Promise<ExtractCreditsResult>
  - function prepareMedia: (options) => Promise<PrepareMediaResult>
  - function prepareGame: (options) => Promise<PrepareGameResult>
  - _...4 more_
- `apps/website/server/utils/services/media.ts`
  - class MediaService
  - const VOICE_ACTOR_PAGE_TMDB_MEDIA_NAMESPACE
  - const VOICE_ACTOR_PAGE_TMDB_BACKDROP_NAMESPACE
  - const WIKIPEDIA_ACTOR_URL_NAMESPACE
  - const MEDIA_TVDB_CHARACTERS_NAMESPACE
- `apps/website/server/utils/services/voice-actor.ts`
  - function applyExtractedCredits: (contentId, contentType, dubbingLanguage, credits) => Promise<AppliedExtractedCredits>
  - function upsertStudio: (name, logo_url?) => void
  - interface ExtractedCredit
  - interface AppliedExtractedCredits
- `apps/website/server/utils/services/wiki-extraction-batching.ts`
  - function buildWikipediaExtractionBatches: (sections, maxPromptChars) => WikipediaExtractionBatch[]
  - function deduplicateExtractedCredits: (credits) => ExtractedCredit[]
  - interface WikipediaExtractionSection
  - interface WikipediaExtractionBatch
  - const MAX_WIKIPEDIA_EXTRACTION_PROMPT_CHARS
- `apps/website/server/utils/services/wiki-extraction-sections.ts`
  - function getValidatedExtractionSections: (options) => Promise<ValidatedExtractionSections>
  - interface ScanSectionMetadata
  - type ValidatedExtractionSections
- `apps/website/server/utils/sitemap-data.ts` — function listSitemapChunks: (event) => Promise<, function loadSitemapChunk: (event, name, chunk) => Promise<SitemapRecord[]>
- `apps/website/server/utils/sitemap-response.ts` — function getSitemapOrigin: (event) => string, function sendSitemapXml: (event, xml) => string
- `apps/website/server/utils/sitemap.ts`
  - function localizedPath: (localeCode, path) => string
  - function renderUrlset: (origin, records) => Promise<string>
  - function renderSitemapIndex: (origin, sitemaps) => Promise<string>
  - function chunkCount: (totalRecords) => number
  - interface SitemapEntity
  - interface SitemapRecord
  - _...3 more_
- `apps/website/server/utils/testing/supabase-server-stub.ts` — function serverSupabaseClient: () => Promise<never>
- `apps/website/server/utils/urls/tmdb.ts` — function cleanCharacterName, const processMedia
- `apps/website/server/utils/voice-actor-claim.ts` — function isVoiceActorClaimed: (supabase, voiceActorId) => Promise<boolean>, function isLinkedToVoiceActor: (supabase, userId, voiceActorId) => Promise<boolean>
- `apps/website/server/utils/voice-actor-merge.ts` — function previewVoiceActorMerge: (event, keepId, duplicateIds) => void, function applyVoiceActorMerge: (event, userId, requestId, keepId, input, origin) => void
- `apps/website/server/utils/voice-actor-picture.ts`
  - function checkPictureFile: (data, declaredType) => void
  - function isActorPicturePath: (path, voiceActorId) => boolean
  - function removePictureBestEffort: (supabaseAdmin, path, logMessage) => Promise<void>
  - function createInMemoryUploadLimiter: (now) => void
  - function getUploadRateLimiter: (event) => UploadRateLimiter | undefined
  - function enforceUploadLimit: (limiter, key) => Promise<void>
  - _...8 more_
- `apps/website/server/utils/voice-actor-record.ts` — function isVoiceActorRecord: (value) => value is VoiceActorRecord, type VoiceActorRecord
- `apps/website/server/utils/wiki-check-disposition.ts`
  - function wikiCheckDisposition: (evidence, candidateSectionIndexes, requestedLanguage?) => WikiCheckDisposition
  - type WikiCheckArchiveReason
  - type WikiCheckSkippedResult
  - type WikiCheckDisposition
- `apps/website/server/utils/with-timeout.ts` — function withTimeout: (promise, timeoutMs, dependency) => Promise<T>
- `apps/website/server/utils/work-role-identity.ts` — function findUniqueWorkRoleMatch: (works, matchingWorkIds) => T | undefined
- `apps/website/shared/api-scopes.ts`
  - function isApiScope: (value) => value is ApiScope
  - type ApiScope
  - const API_SCOPES
- `apps/website/src/composables/getHydrationCachedData.ts` — function getHydrationCachedData: (key, nuxtApp) => T | undefined
- `apps/website/src/composables/useAdminAuditLogs.ts` — function useAdminAuditLogs, type AdminAuditLog
- `apps/website/src/composables/useAdminLookups.ts`
  - function useAdminLookups: () => void
  - function formatVoiceActorName
  - interface AdminLookupOption
  - type AdminLookups
- `apps/website/src/composables/useAdminReports.ts`
  - function useAdminReports
  - type UserReport
  - const ADMIN_REPORTS_PAGE_SIZE
- `apps/website/src/composables/useApiTokens.ts`
  - function useApiTokens: () => void
  - interface CreatedApiToken
  - interface CreateApiTokenInput
- `apps/website/src/composables/useCastCrewTabs.ts` — function useCastCrewTabs: (crew) => void, type CastCrewTab
- `apps/website/src/composables/useCharacterIdentity.ts`
  - function useCharacterIdentity: () => void
  - interface CharacterSearchResult
  - type RoleKind
- `apps/website/src/composables/useCharacterImageViewport.ts` — function useCharacterImageViewport: (requests) => void
- `apps/website/src/composables/useCharacterImages.ts`
  - function resetSharedCharacterImages: () => void
  - function characterImageKey: (request) => string | null
  - function useCharacterImages: (requests, options) => void
  - type CharacterImage
  - type CharacterImageRequest
- `apps/website/src/composables/useClientUser.ts` — function useClientUser: () => void
- `apps/website/src/composables/useContribute.ts`
  - function fetchRandomTask
  - function useContribute
  - interface ContributionTask
  - type ContributionCategory
  - type ClaimedCategory
  - type ContributionClaim
- `apps/website/src/composables/useCrewJobLabel.ts` — function useCrewJobLabel: () => void
- `apps/website/src/composables/useCrewRefs.ts` — function useCrewRefs
- `apps/website/src/composables/useDisplayLanguage.ts` — function useDisplayLanguage
- `apps/website/src/composables/useDubbingLanguageLabel.ts` — function useDubbingLanguageLabel: () => void
- `apps/website/src/composables/useDubbingProjectTabs.ts` — function useDubbingProjectTabs: () => void, type ProjectTabRow
- `apps/website/src/composables/useEditorFormState.ts`
  - function createEditorFormState: (options) => EditorFormState
  - function createUnsavedChangesLeaveGuard: (isDirty) => void
  - function useEditorFormState: (options) => void
  - function createEditorRowKey: () => string
  - interface EditorFormStateOptions
  - interface EditorFormState
  - _...2 more_
- `apps/website/src/composables/useEditorToast.ts`
  - function useEditorToast
  - interface EditorToastState
  - type EditorToastKind
- `apps/website/src/composables/useEntityHistory.ts`
  - function useEntityHistory: (type, id) => void
  - type HistoryEntityType
  - type HistoryKind
  - type HistoryChangeType
  - type HistoryChange
  - type HistoryEntry
  - _...2 more_
- `apps/website/src/composables/useFullCrewState.ts`
  - function useFullCrewState
  - type FullCrewKey
  - type FullCrewSnapshot
  - const FULL_CREW_JOBS
- `apps/website/src/composables/useKeyboardInset.ts` — function computeKeyboardInset, function useKeyboardInset
- `apps/website/src/composables/useLocalePathPrefix.ts` — function useLocalePathPrefix: () => (path: string) => string
- `apps/website/src/composables/useLocalePreference.ts` — function useLocalePreference: () => void
- `apps/website/src/composables/useMediaImage.ts` — function useMediaImage: () => void
- `apps/website/src/composables/useMetadataCreation.ts`
  - function isMetadataValidationError: (error) => boolean
  - function useMetadataCreation: () => void
  - type VoiceActorCreationPayload
- `apps/website/src/composables/useMovieCharacterRoles.ts` — function useMovieCharacterRoles: () => void
- `apps/website/src/composables/useReports.ts` — function useReports
- `apps/website/src/composables/useShowCharacterRoles.ts` — function useShowCharacterRoles: () => void
- `apps/website/src/composables/useShowPageData.ts` — function useShowPageData: (showId, locale) => void
- `apps/website/src/composables/useSimpleCastWorkspace.ts` — function useSimpleCastWorkspace
- `apps/website/src/composables/useSupabasePreconnect.ts` — function useSupabasePreconnect: () => void
- `apps/website/src/composables/useTheme.ts` — function useTheme: () => void
- `apps/website/src/composables/useUrlPagination.ts` — function readUrlPage: (value) => number, function useUrlPagination: (queryKey) => void
- `apps/website/src/composables/useVoiceActorOwnership.ts` — function useVoiceActorOwnership: () => void
- `apps/website/src/composables/useVoiceActorPageData.ts` — function fetchVoiceActorPageData: (id, lang?) => Promise<VoiceActorPageDataPayload | null>
- `apps/website/src/composables/useVoiceActorPictureCredit.ts` — function useVoiceActorPictureCredit: () => void
- `apps/website/src/composables/useVoiceActorProfileRecord.ts` — function useVoiceActorProfileRecord: () => void
- `apps/website/src/lib/media-editor-routes.ts` — function getMediaEditorRoute: ({...}, mediaId, projectId, }) => string | null
- `apps/website/src/lib/mediaQueue.ts` — function enqueueMedia: (params) => Promise<void>
- `apps/website/src/lib/realtime-stub.ts` — class RealtimeClient
- `apps/website/src/utils/access-token-cache.ts` — function createAccessTokenCache: (auth) => void, interface AccessTokenAuthClient
- `apps/website/src/utils/actor-ssr-data.ts` — function prepareActorSsrData: (payload) => void
- `apps/website/src/utils/cast-workspace.ts`
  - function filterCastRows
  - function summarizeCast
  - function getInitials
  - interface CastWorkspaceRow
  - type CastFilter
  - const ORIGINAL_CAST_SEED_LIMIT
  - _...1 more_
- `apps/website/src/utils/detail-dub-projects.ts` — function detailProjectVoiceActorCount: (project) => number, function toCrewCardMembers: (rows) => void
- `apps/website/src/utils/dubbing-project-save.ts`
  - function getEditableDubbingProjectStatus: (value) => DubbingProjectStatus
  - function serializeGameProjectCastRows: (rows) => DubbingProjectCastSaveRow[]
  - function createRequestId: () => string
  - function createStableRequestIdFactory: (randomUUID) => void
  - function createDubbingProjectSaveClient: (transport, randomUUID) => void
  - function isDubbingProjectSaveConflict: (error) => boolean
  - _...14 more_
- `apps/website/src/utils/duplicate-work.ts`
  - function duplicateWorkDraftHasChanges: (initial, current) => boolean
  - function canPrefetchDuplicateWorkPage: (requestSucceeded, currentIndex, groupCount, nextCursor) => boolean
  - function rankDuplicateWorks: (works) => DuplicateWorkEntry[]
  - function prefillDuplicateWork: (canonical, works) => void
  - interface DuplicateWorkGroup
  - interface DuplicateWorkPage
  - _...4 more_
- `apps/website/src/utils/entity-history-view.ts`
  - function isSafeHref: (href) => href is string
  - function matchesFilter: (entry, filter) => boolean
  - function filterEntries: (entries, filter) => HistoryEntry[]
  - function countByFilter: (entries) => Record<HistoryFilter, number>
  - function groupByDay: (entries) => HistoryDayGroup[]
  - function dayDifference: (date, now) => number
  - _...4 more_
- `apps/website/src/utils/error-message.ts` — function readErrorMessage: (err) => string | undefined
- `apps/website/src/utils/game-cast-order.ts` — function sortRowsByCastRank: (rows, rankOf) => void, function moveItem: (items, from, to) => T[]
- `apps/website/src/utils/legal-date.ts` — function formatLegalDate: (date) => void
- `apps/website/src/utils/locale-preference.ts` — function resolvePreferredLocale: (savedChoice, browserLanguages) => SupportedLocale | null, const LOCALE_PREFERENCE_COOKIE
- `apps/website/src/utils/media-cast.ts`
  - function hasOriginalVersion: (language, cast) => language is string
  - function isOriginalVersionQuery: (value) => boolean
  - function originalVersionCast: (actors) => DisplayCastActor[]
  - function sameMediaId: (left, right) => boolean
  - function matchCastWorks: (actors, works) => CastWorkMatchResult<Actor, Work>
  - interface CastActorReference
  - _...6 more_
- `apps/website/src/utils/movie-character-plan.ts`
  - function planMovieRoles: (rows, castIds, number>, existing, draftIdFor) => void
  - interface MovieRoleOption
  - interface MovieRolePlanRow
  - interface MovieRolePlan
- `apps/website/src/utils/route-param.ts` — function firstRouteParam: (value) => string | undefined
- `apps/website/src/utils/search-routes.ts` — function getSearchResultRoute: (result, "id" | "media_type">) => string, type SearchFilter
- `apps/website/src/utils/season-data.ts`
  - function fetchSeasonPageData: (showId, seasonNumber, locale?) => Promise<SeasonPageDataResponse>
  - function fetchEpisodePageData: (showId, seasonNumber, episodeNumber, locale?, projectId?) => Promise<EpisodePageDataResponse>
  - function fetchEpisodeProjectWorks: (showId, projectId, locale?) => Promise<EpisodePageProjectWorksResponse>
  - interface EpisodePageDubbingProject
  - interface EpisodePageVoiceActor
  - interface EpisodePageDataResponse
  - _...2 more_
- `apps/website/src/utils/share.ts`
  - function buildShareUrl: ({...}, path, dub, keepQuery }) => string
  - function shareUrl: (title, url, {...}, writeText }) => Promise<ShareOutcome>
  - type ShareDub
  - type ShareOutcome
- `apps/website/src/utils/show-character-plan.ts`
  - function planShowRoles: (rows, rolesByPerson, readonly TmdbShowRole[]>, existing, draftIdFor) => void
  - interface ShowRoleOption
  - interface TmdbShowRole
  - interface ShowRolePlanRow
  - interface ShowRolePlan
- `apps/website/src/utils/tmdb-project-editor.ts`
  - function tmdbEditorApiPath
  - function extractCastRoles
  - function parseTmdbMovie
  - function parseTmdbShow
  - function fetchTmdbMediaSummary
  - interface TmdbMediaSummary
  - _...2 more_
- `apps/website/src/utils/voice-actor-profile-save.ts`
  - function voiceActorProfilePayload: (profile) => VoiceActorCreationPayload
  - function changedVoiceActorProfileFields: (previous, current) => Record<string, Json>
  - function displayedSocialLinks: (value) => DisplayedSocialLinks
  - function mergeDisplayedSocialLinks: (original, displayed) => Json | null
  - function profileUnchangedExceptPicture: (before, after) => boolean
  - function refreshVoiceActorProfilePicture: (before, uploadedPath, getProfile) => void
  - _...10 more_
- `e2e/helpers/mock-api.ts`
  - function waitForVueHydration: (page) => Promise<void>
  - function mockSeasonPageResponse: (season) => void
  - function mockEpisodePageResponse: (episode) => void
  - function setupMockApi: (page, options) => void
  - interface MockApiOptions
- `packages/shared-logic/src/composables/useActorData.ts`
  - function fetchActorData: (id, options) => Promise<ActorDataPayload | null>
  - function useActorData: (initialData?, options) => void
  - type ActorResponse
  - type ActorDataPayload
- `packages/shared-logic/src/composables/useAdvertisementData.ts` — function fetchAdvertisementData: (id, locale?, options?) => Promise<AdvertisementResponse | null>
- `packages/shared-logic/src/composables/useAudiobookData.ts` — function fetchAudiobookData: (id, locale?, options) => Promise<AudiobookResponse | null>
- `packages/shared-logic/src/composables/useDetailCollections.ts`
  - function selectDetailCollectionProject: (projects, projectId) => T | undefined
  - function resolveDetailCollectionProject: (projects, projectId) => T | undefined
  - function formatMediaWorkCastCards: (project) => MediaWorkCastCard[]
  - function formatGameDetailCastCards: (characters, "id"> & {
    id) => void
  - function matchesDetailCollectionSearch: (item, query) => boolean
  - function filterDetailCollectionItems: (items, query) => T[]
  - _...7 more_
- `packages/shared-logic/src/composables/useEpisodeData.ts` — function fetchEpisodeData: (showId, seasonNumber, episodeNumber, locale?) => Promise<EpisodeDataResponse | null>, type EpisodeDataResponse
- `packages/shared-logic/src/composables/useGameData.ts` — function fetchGameData: (id, locale?, projection?) => Promise<GamePageData | null>
- `packages/shared-logic/src/composables/useHomeData.ts`
  - function fetchHomeData: (language) => Promise<HomeDataPayload>
  - function useHomeData: (initialData?) => void
  - type HomeDataPayload
  - type TrendingVoiceActorSummary
  - type TopContributorSummary
- `packages/shared-logic/src/composables/useMovieData.ts` — function fetchMovieData: (id, locale?, options) => Promise<MovieDetailResponse | null>
- `packages/shared-logic/src/composables/usePodcastData.ts` — function fetchPodcastData: (id, locale?, options) => Promise<PodcastResponse | null>
- `packages/shared-logic/src/composables/useSearchData.ts` — function fetchSearchData: (query, signal?, locale?) => Promise<SearchResult[]>, type SearchResult
- `packages/shared-logic/src/composables/useSeasonData.ts` — function fetchSeasonData: (showId, seasonNumber, locale?) => Promise<SeasonDataResponse | null>, type SeasonDataResponse
- `packages/shared-logic/src/composables/useShowData.ts` — function fetchShowData: (id, locale?, options) => Promise<ShowDetailResponse | null>
- `packages/shared-logic/src/composables/useStudioData.ts`
  - function fetchStudioDetails: (studioId, projection?) => Promise<StudioDetailsResponse | null>
  - function fetchStudiosData: () => Promise<Studio[]>
  - function useStudioData: (initialStudios?, initialStudioDetails?) => void
  - interface ProjectMediaRef
  - type Studio
  - type StudioDubbedProject
  - _...2 more_
- `packages/shared-logic/src/composables/useToyData.ts` — function fetchToyData: (id, locale?, projection?) => Promise<ToyResponse | null>
- `packages/shared-logic/src/composables/useVoiceActorData.ts`
  - function fetchVoiceActorData: (id, lang?) => Promise<VoiceActorDataPayload | null>
  - function useVoiceActorData: (initialData?) => void
  - type VoiceActorResponse
  - type EnhancedWorkItem
  - type VoiceActorDataPayload
- `packages/shared-logic/src/constants.ts`
  - function resolveLocaleLanguage: (value?) => string | null
  - interface LocaleConfig
  - type SupportedLocale
  - type NonDefaultLocale
  - type MediaType
  - type MediaRoutePrefix
  - _...9 more_
- `packages/shared-logic/src/dubbing-languages.ts`
  - function isDubbingLanguage: (value) => value is DubbingLanguage
  - function validateDubbingLanguage: (value) => DubbingLanguage
  - function displayDubbingLanguage: (code, locale) => string
  - type DubbingLanguage
  - const DUBBING_LANGUAGE_OPTIONS
  - const DEFAULT_DUBBING_LANGUAGE: DubbingLanguage
- `packages/shared-logic/src/media-ref.ts`
  - function isMediaKind: (value) => value is MediaKind
  - function mediaRefFromEmbed: (media) => MediaRef | null
  - function mediaRefFilters: (kind, contentId) => readonly (readonly [string, string | number])[]
  - interface MediaEmbed
  - interface MediaRef
  - type MediaKind
  - _...3 more_
- `packages/shared-logic/src/picture-credit.ts`
  - function isPictureLicense: (value) => value is PictureLicense
  - function parsePictureCredit: (input) => PictureCreditResult
  - interface PictureCredit
  - type PictureLicense
  - type PictureCreditResult
  - const PICTURE_LICENSES
  - _...3 more_
- `packages/shared-logic/src/utils/character-identity.ts`
  - function parseCharacterLabels: (value) => CharacterLabels
  - function resolveCharacterName: (character, locale?) => string
  - type CharacterLabels
- `packages/shared-logic/src/utils/character.ts`
  - function createCharacterMatcher: (roleName) => (characterName: string) => boolean
  - function selectTvdbCharacter: (names, characters) => void
  - function normalizeCharacterName
  - function findCharacter
- `packages/shared-logic/src/utils/media-image.ts`
  - function getTmdbImagePath: (image, source) => string | null
  - function resolveMediaImage: (image, options) => string | null
  - type MediaImageOptions
  - const VOICE_ACTOR_IMAGE_BUCKET
- `packages/shared-logic/src/utils/narrow.ts`
  - function isRecord: (value) => value is Record<string, unknown>
  - function readProperty: (value, key) => unknown
  - function readPath: (value, ...keys) => unknown
  - function isJson: (value) => value is Json
- `packages/shared-logic/src/utils/voice-actor-work-groups.ts`
  - function groupVoiceActorWorks: (works) => VoiceActorWorkGroup<T>[]
  - function paginateVoiceActorWorks: (works, view, page, pageSize) => void
  - function paginateVoiceActorWorkItems: (items, page, pageSize) => void
  - type VoiceActorWorkLike
  - type VoiceActorWorkGroup
  - type VoiceActorWorksPageItem
- `packages/shared-logic/src/wikipedia-language.ts` — function isWikipediaLanguage: (value) => value is string
- `scripts/local-supabase.mjs` — function localSupabaseStatus: () => void, function localDatabaseUrl: () => void

---

# Config

## Environment Variables

- `BENCH_CREDITS` (has default) — packages/database/benchmarks/bulk-extracted-credits.mjs
- `BENCH_REPETITIONS` (has default) — packages/database/benchmarks/bulk-extracted-credits.mjs
- `CACHE_SQLITE_PATH` (has default) — apps/website/server/utils/cache/sqlite-store.ts
- `CI` **required** — playwright.config.ts
- `DISCORD_ADMIN_WEBHOOK_LOG_URL` **required** — .env.example
- `DISCORD_CHECK_WEBHOOK_URL` **required** — apps/website/server/utils/notifications/discord.ts
- `DISCORD_DISCOVERY_WEBHOOK_URL` **required** — apps/website/server/utils/notifications/discord.ts
- `DISCORD_EXTRACT_WEBHOOK_URL` **required** — apps/website/server/utils/notifications/discord.ts
- `DISCORD_NOTIFY_ROUTINE` **required** — apps/website/server/utils/notifications/discord.ts
- `DISCORD_WEBHOOK_CHECK_URL` **required** — apps/website/server/utils/notifications/discord.ts
- `DISCORD_WEBHOOK_DISCOVERY_URL` **required** — apps/website/server/utils/notifications/discord.ts
- `DISCORD_WEBHOOK_EXTRACT_URL` **required** — apps/website/server/utils/notifications/discord.ts
- `DISCORD_WEBHOOK_URL` **required** — apps/website/server/utils/notifications/discord.ts
- `DISCORD_WEBHOOK_URL_1` **required** — apps/website/server/utils/notifications/discord.ts
- `DISCORD_WEBHOOK_URL_2` **required** — apps/website/server/utils/notifications/discord.ts
- `DISCORD_WEBHOOK_URL_3` **required** — apps/website/server/utils/notifications/discord.ts
- `E2E_TEST` **required** — apps/website/nuxt.config.ts
- `GEMINI_API_KEY` (has default) — apps/website/server/utils/llm.ts
- `GEMINI_MODELS` **required** — apps/website/server/utils/llm.ts
- `GOOGLE_AI_KEY` **required** — .env.example
- `IGDB_CLIENT_ID` **required** — .env.example
- `IGDB_CLIENT_SECRET` **required** — .env.example
- `LOCAL_API_URL` **required** — packages/database/scripts/sync-storage.mjs
- `LOCAL_SERVICE_ROLE_KEY` **required** — packages/database/scripts/sync-storage.mjs
- `NITRO_PRESET` (has default) — apps/website/nuxt.config.ts
- `NODE_ENV` (has default) — .env.example
- `NUXT_DISCORD_WEBHOOK_CHECK_URL` **required** — apps/website/server/utils/notifications/discord.ts
- `NUXT_DISCORD_WEBHOOK_DISCOVERY_URL` **required** — apps/website/server/utils/notifications/discord.ts
- `NUXT_DISCORD_WEBHOOK_EXTRACT_URL` **required** — apps/website/server/utils/notifications/discord.ts
- `NUXT_DISCORD_WEBHOOK_URL` **required** — apps/website/server/utils/notifications/discord.ts
- `NUXT_DISCORD_WEBHOOK_URL_1` **required** — apps/website/server/utils/notifications/discord.ts
- `NUXT_DISCORD_WEBHOOK_URL_2` **required** — apps/website/server/utils/notifications/discord.ts
- `NUXT_DISCORD_WEBHOOK_URL_3` **required** — apps/website/server/utils/notifications/discord.ts
- `NUXT_GEMINI_MODELS` (has default) — apps/website/server/utils/llm.ts
- `NUXT_GOOGLE_AI_KEY` **required** — .env.example
- `NUXT_SUPABASE_SECRET_KEY` (has default) — apps/website/server/api/prepare-trending-media.post.ts
- `NUXT_SUPABASE_URL` (has default) — apps/website/server/utils/db/client.ts
- `ROUTE_CPU_BASE_OUTPUT` (has default) — apps/website/scripts/route-cpu-ssr.mjs
- `ROUTE_CPU_BASE_WEBSITE_DIR` **required** — apps/website/scripts/route-cpu-ssr.mjs
- `ROUTE_CPU_BENCHMARK` **required** — apps/website/scripts/route-cpu-ssr.mjs
- `ROUTE_CPU_DATASET` **required** — apps/website/scripts/route-cpu-upstream.mjs
- `ROUTE_CPU_HEAD_OUTPUT` (has default) — apps/website/scripts/route-cpu-ssr.mjs
- `ROUTE_CPU_HEAD_WEBSITE_DIR` (has default) — apps/website/scripts/route-cpu-ssr.mjs
- `ROUTE_CPU_HOST_NETWORK_NAMESPACE` **required** — apps/website/scripts/route-cpu-ssr.mjs
- `ROUTE_CPU_METRICS_PATH` **required** — apps/website/scripts/route-cpu-ssr.mjs
- `ROUTE_CPU_METRICS_ROOT` (has default) — apps/website/scripts/route-cpu-ssr.mjs
- `ROUTE_CPU_PROFILE_DIR` **required** — apps/website/scripts/route-cpu-ssr.mjs
- `ROUTE_CPU_PROFILE_ROOT` (has default) — apps/website/scripts/route-cpu-ssr.mjs
- `ROUTE_CPU_ROUTES` **required** — apps/website/scripts/route-cpu-ssr.mjs
- `SUPABASE_ACCESS_TOKEN` **required** — packages/database/scripts/sync-storage.mjs
- `SUPABASE_PUBLISHABLE_KEY` (has default) — apps/website/vitest.config.ts
- `SUPABASE_SECRET_KEY` (has default) — apps/website/server/api/prepare-trending-media.post.ts
- `SUPABASE_URL` (has default) — apps/website/server/utils/db/client.ts
- `TMDB_API_KEY` **required** — .env.example
- `TVDB_API_KEY` **required** — .env.example
- `WIKI_LANG` (has default) — scripts/discover-media.ts

## Config Files

- `.env.example`

---

# Middleware

## custom
- 00-cache — `apps/website/server/middleware/00-cache.ts`
- 00-e2e-mock — `apps/website/server/middleware/00-e2e-mock.ts`
- admin — `apps/website/src/middleware/admin.ts`
- 20260618000000_migrate_to_pgmq — `packages/database/supabase/migrations/20260618000000_migrate_to_pgmq.sql`

## cors
- 01-cors — `apps/website/server/middleware/01-cors.ts`

## auth
- authenticate.test — `apps/website/server/utils/api-v1/authenticate.test.ts`
- auth-handlers.test — `apps/website/server/utils/auth-handlers.test.ts`
- auth-handlers — `apps/website/server/utils/auth-handlers.ts`
- auth-session.test — `apps/website/server/utils/auth-session.test.ts`
- auth-session — `apps/website/server/utils/auth-session.ts`
- auth-usage.test — `apps/website/server/utils/auth-usage.test.ts`
- auth.test — `apps/website/server/utils/auth.test.ts`
- auth — `apps/website/server/utils/auth.ts`
- auth — `apps/website/src/middleware/auth.ts`
- authenticated-fetch — `apps/website/src/plugins/authenticated-fetch.ts`

---

# Dependency Graph

## Most Imported Files (change these carefully)

- `apps/website/server/utils/db/client.ts` — imported by **99** files
- `apps/website/server/utils/auth-handlers.ts` — imported by **41** files
- `apps/website/server/utils/index.ts` — imported by **33** files
- `apps/website/server/utils/api-v1/define.ts` — imported by **33** files
- `apps/website/server/utils/api-v1/errors.ts` — imported by **30** files
- `apps/website/server/utils/api-v1/voice-actors.ts` — imported by **22** files
- `apps/website/server/utils/cache/index.ts` — imported by **21** files
- `apps/website/server/utils/api-v1/tokens.ts` — imported by **18** files
- `apps/website/server/utils/game-character-validation.ts` — imported by **17** files
- `apps/website/shared/api-scopes.ts` — imported by **17** files
- `apps/website/server/utils/api-v1/credits.ts` — imported by **17** files
- `apps/website/server/utils/api-v1/media.ts` — imported by **15** files
- `apps/website/server/utils/narrow.ts` — imported by **11** files
- `apps/website/server/utils/character-identity.ts` — imported by **11** files
- `packages/shared-logic/src/types/index.ts` — imported by **11** files
- `apps/website/server/utils/db/queries.ts` — imported by **10** files
- `apps/website/server/utils/media-request.ts` — imported by **10** files
- `apps/website/server/utils/services/media.ts` — imported by **10** files
- `apps/website/server/utils/auth.ts` — imported by **10** files
- `apps/website/server/utils/cache/http.ts` — imported by **9** files

## Import Map (who imports what)

- `apps/website/server/utils/db/client.ts` ← `apps/website/server/api/admin/queue/clear.post.ts`, `apps/website/server/api/admin/queue/item.delete.ts`, `apps/website/server/api/admin/queue.get.ts`, `apps/website/server/api/admin/work-duplicates/merge.post.ts`, `apps/website/server/api/admin/work-duplicates.get.ts` +94 more
- `apps/website/server/utils/auth-handlers.ts` ← `apps/website/server/api/admin/queue/clear.post.ts`, `apps/website/server/api/admin/queue/item.delete.ts`, `apps/website/server/api/admin/queue.get.ts`, `apps/website/server/api/admin/voice-actors/[id]/merge-preview.post.ts`, `apps/website/server/api/admin/voice-actors/[id]/merge.post.ts` +36 more
- `apps/website/server/utils/index.ts` ← `apps/website/server/api/actor/[id].get.ts`, `apps/website/server/api/advertisement/[id].get.ts`, `apps/website/server/api/audiobook/[id].get.ts`, `apps/website/server/api/career-grid.get.ts`, `apps/website/server/api/character/[source]/[id].get.ts` +28 more
- `apps/website/server/utils/api-v1/define.ts` ← `apps/website/server/api/v1/[type]/[id]/cast/[castId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.get.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.put.ts`, `apps/website/server/api/v1/[type]/[id]/characters/[characterId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/characters/[characterId].patch.ts` +28 more
- `apps/website/server/utils/api-v1/errors.ts` ← `apps/website/server/api/admin/voice-actors/[id]/merge-preview.post.ts`, `apps/website/server/api/admin/voice-actors/[id]/merge.post.ts`, `apps/website/server/api/v1/[type]/[id]/cast/[castId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.get.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.put.ts` +25 more
- `apps/website/server/utils/api-v1/voice-actors.ts` ← `apps/website/server/api/admin/voice-actors/[id]/merge-preview.post.ts`, `apps/website/server/api/admin/voice-actors/[id]/merge.post.ts`, `apps/website/server/api/v1/[type]/[id]/cast/[castId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.get.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.put.ts` +17 more
- `apps/website/server/utils/cache/index.ts` ← `apps/website/server/utils/api/igdb.test.ts`, `apps/website/server/utils/api/igdb.ts`, `apps/website/server/utils/api/openlibrary.test.ts`, `apps/website/server/utils/api/openlibrary.ts`, `apps/website/server/utils/api/podcast.test.ts` +16 more
- `apps/website/server/utils/api-v1/tokens.ts` ← `apps/website/server/api/tokens/index.post.ts`, `apps/website/server/utils/api-tests/cast-order.test.ts`, `apps/website/server/utils/api-tests/character-link-api.test.ts`, `apps/website/server/utils/api-tests/credits-sync-link.test.ts`, `apps/website/server/utils/api-tests/movie-characters-api.test.ts` +13 more
- `apps/website/server/utils/game-character-validation.ts` ← `apps/website/server/api/admin/voice-actors/[id]/merge.post.ts`, `apps/website/server/api/characters/[id].get.ts`, `apps/website/server/api/characters/[id].patch.ts`, `apps/website/server/api/characters.get.ts`, `apps/website/server/api/game-cast-order/[gameId].get.ts` +12 more
- `apps/website/shared/api-scopes.ts` ← `apps/website/server/api/tokens/index.post.ts`, `apps/website/server/utils/api-tests/cast-order.test.ts`, `apps/website/server/utils/api-tests/character-link-api.test.ts`, `apps/website/server/utils/api-tests/credits-sync-link.test.ts`, `apps/website/server/utils/api-tests/movie-characters-api.test.ts` +12 more

---

# Test Coverage

> **45%** of routes and models are covered by tests
> 233 test files found

## Covered Routes

- GET:/api/career-grid
- GET:/api/character-portraits
- GET:/api/characters
- POST:/api/count-voice-actor-works
- GET:/api/detail-collections
- GET:/api/entity-history
- GET:/api/find_duplicate_voice_actors
- POST:/api/game-characters
- GET:/api/get-random-task
- POST:/api/get-random-task
- GET:/api/get-studio-details
- POST:/api/internal-media-create
- GET:/api/internal-media-credits
- POST:/api/link-user-voice-actor
- POST:/api/link-voice-actor
- POST:/api/media-queue
- POST:/api/prepare_game
- POST:/api/process-media-queue
- POST:/api/revert-history-entry
- POST:/api/save-dubbing-project
- POST:/api/save-metadata
- POST:/api/save-studio
- POST:/api/save-toy-metadata
- POST:/api/submit-task
- POST:/api/submit-user-report
- GET:/api/top-contributors
- GET:/api/top-voice-actors
- GET:/api/trending/movies
- POST:/api/unlink-user-voice-actor
- POST:/api/update-voice-actor
- POST:/api/upload-profile-picture
- GET:/api/v1/:type/:id/characters
- POST:/api/voice-actor-picture-credit

## Covered Models

- voice_actors
- source
- work
- user_voice_actor_links
- votes
- dubbing_projects
- studios
- dubbing_project_crew
- jobs
- project_attachments
- voice_actor_subscriptions
- user_reports
- audit_logs
- gamification_task_locks
- dubbing_languages
- dubbing_language_reviews
- legacy_wiki_check_reprocesses
- metadata_write_requests
- voice_actor_write_requests
- regional_assignment_requests
- regional_assignment_request_audits
- toy_metadata
- gamification_task_submission_results
- admin_credit_import_requests
- user_voice_actor_link_requests
- game_characters
- api_tokens
- media
- characters
- movie_characters
- show_characters
- game_cast_orders
- game_cast_order_entries
- images
- api_token_credit_quota
- voice_actor_merge_requests

---

# CI/CD Pipelines

## GitHub Actions (2 workflows)

| Workflow | Triggers | Jobs | Deploy | Environments |
|---|---|---|---|---|
| codesight | push, workflow_dispatch | 1 | — | — |
| Release and Deployment Pipeline | push, workflow_dispatch | 14 | cloudflare | — |

### Release and Deployment Pipeline

> `.github/workflows/pipeline.yml`

> Concurrency: `${{ github.workflow }}-${{ github.ref }}`

- **detect** on `ubuntu-latest` — 2 steps
  - `actions/checkout@v4`
  - `dorny/paths-filter@v3`
- **database-checks** on `ubuntu-latest` — 13 steps (needs: detect)
  - `actions/checkout@v4`
  - `pnpm/action-setup@v4`
  - `actions/setup-node@v4`
  - `jdx/mise-action@v2`
- **e2e-tests** on `ubuntu-latest` — 7 steps (needs: detect)
  - `actions/checkout@v4`
  - `pnpm/action-setup@v4`
  - `actions/setup-node@v4`
- **frontend-tests** on `ubuntu-latest` — 5 steps (needs: detect)
  - `actions/checkout@v4`
  - `pnpm/action-setup@v4`
  - `actions/setup-node@v4`
- **typecheck-website** on `ubuntu-latest` — 5 steps (needs: detect)
  - `actions/checkout@v4`
  - `pnpm/action-setup@v4`
  - `actions/setup-node@v4`
- **lint-website** on `ubuntu-latest` — 6 steps (needs: detect)
  - `actions/checkout@v4`
  - `pnpm/action-setup@v4`
  - `actions/setup-node@v4`
- **diff-check** on `ubuntu-latest` — 2 steps (needs: detect)
  - `actions/checkout@v4`
- **i18n-check** on `ubuntu-latest` — 5 steps (needs: detect)
  - `actions/checkout@v4`
  - `pnpm/action-setup@v4`
  - `actions/setup-node@v4`
- **build-website** on `ubuntu-latest` — 9 steps (needs: detect)
  - `actions/checkout@v4`
  - `pnpm/action-setup@v4`
  - `actions/setup-node@v4`
  - `actions/upload-artifact@v4`
  - `actions/upload-artifact@v4`
- **manual-website-guard** on `ubuntu-latest` — 2 steps (needs: detect)
  - `actions/checkout@v4`
- **release-validation** on `ubuntu-latest` — 1 steps
- **deploy-supabase** on `ubuntu-latest` — 7 steps (needs: detect, release-validation)
  - `actions/checkout@v4`
  - `pnpm/action-setup@v4`
  - `actions/setup-node@v4`
  - `denoland/setup-deno@v2.0.5`
- **deploy-website** on `ubuntu-latest` — 6 steps (needs: detect, release-validation, deploy-supabase) → **cloudflare**
  - `actions/checkout@v4`
  - `pnpm/action-setup@v4`
  - `actions/setup-node@v4`
  - `actions/download-artifact@v4`
- **deploy-vps** on `ubuntu-latest` — 3 steps (needs: detect, release-validation, deploy-supabase)
  - `actions/download-artifact@v4`

### Secrets

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`
- `IGDB_CLIENT_ID`
- `IGDB_CLIENT_SECRET`
- `SUPABASE_ACCESS_TOKEN`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY`
- `SUPABASE_URL`
- `TMDB_API_KEY`
- `TVDB_API_KEY`
- `VPS_HOST`
- `VPS_SSH_KEY`
- `VPS_SSH_KNOWN_HOSTS`
- `VPS_USER`

---
_Source: .github/workflows/codesight.yml, .github/workflows/pipeline.yml_
_Generated by codesight-cicd-plugin_

---

# Git Hooks

> **Note for agents:** These hooks fire automatically on git operations and will block the operation if they fail.

## `pre-commit` — husky

- **mise**: `mise run format-staged`

_Source: .husky/pre-commit_

---

_Generated by [codesight](https://github.com/Houseofmvps/codesight) — see your codebase clearly_