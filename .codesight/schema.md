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
