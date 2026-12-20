-- Preserve the audited resolver, its service-only grants and existing replay/locking flow.
DO $migration$
DECLARE
  def text := pg_get_functiondef('public.find_or_create_dubbing_project(uuid,bigint,uuid,bigint,text,text)'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($old$  v_actor_role TEXT;$old$,
     $new$  v_actor_role TEXT;
  v_trusted BOOLEAN;$new$),
    ($old$SELECT users.raw_app_meta_data ->> 'role'
  INTO v_actor_role$old$,
     $new$SELECT users.raw_app_meta_data ->> 'role', users.raw_app_meta_data -> 'trusted' = 'true'::jsonb
  INTO v_actor_role, v_trusted$new$),
    ($old$IF v_actor_role IS DISTINCT FROM 'admin' AND p_voice_actor_id IS NULL THEN$old$,
     $new$IF v_actor_role IS DISTINCT FROM 'admin' AND p_voice_actor_id IS NULL AND v_trusted IS NOT TRUE THEN$new$),
    ($old$v_media_id := private.resolve_media(p_content_type, p_content_id);$old$,
     $new$IF v_actor_role IS DISTINCT FROM 'admin' AND p_voice_actor_id IS NULL THEN
    -- This path may add a language, never create a media identity.
    SELECT media.id INTO v_media_id FROM public.media AS media
    WHERE media.kind = p_content_type AND media.content_id = p_content_id
    FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Existing media required to create a regional dubbing project' USING ERRCODE = '23503';
    END IF;
  ELSE
    v_media_id := private.resolve_media(p_content_type, p_content_id);
  END IF;$new$),
    ($old$  INSERT INTO public.dubbing_projects(media_id, language)$old$,
     $new$  IF v_actor_role IS DISTINCT FROM 'admin' AND p_voice_actor_id IS NULL THEN
    -- Per actor, not per key: multiple credentials cannot multiply this allowance.
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('regional-project-quota:' || p_actor_id::text, 0)
    );
    IF (SELECT count(*) FROM public.audit_logs AS audit
        WHERE audit.user_id = p_actor_id
          AND audit.entity_type = 'dubbing_project'
          AND audit.action = 'create'
          AND audit.created_at >= now() - interval '1 hour'
          AND audit.metadata ->> 'source' = 'find_or_create_dubbing_project'
          AND audit.metadata -> 'voice_actor_id' = 'null'::jsonb) >= 25 THEN
      RAISE EXCEPTION 'Regional project creation allowance exceeded' USING ERRCODE = 'PT429';
    END IF;
  END IF;

  INSERT INTO public.dubbing_projects(media_id, language)$new$)
  ) AS changes(old_text, new_text) LOOP
    IF cardinality(string_to_array(def, change.old_text)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected regional project resolver definition: %', change.old_text;
    END IF;
    def := replace(def, change.old_text, change.new_text);
  END LOOP;
  EXECUTE def;
END
$migration$;

ALTER TABLE public.api_tokens DROP CONSTRAINT api_tokens_scopes_check;

ALTER TABLE public.api_tokens ADD CONSTRAINT api_tokens_scopes_check CHECK (
  cardinality(scopes) > 0
  AND scopes <@ ARRAY[
    'voice-actors:read', 'voice-actors:create', 'voice-actors:update', 'voice-actors:merge',
    'projects:create', 'credits:read', 'credits:create', 'credits:update', 'credits:merge', 'credits:delete',
    'characters:read', 'characters:create', 'characters:update'
  ]::text[]
);

-- Existing rows were issued by the administrator-only endpoint.
ALTER TABLE public.api_tokens ADD COLUMN trusted_issued boolean NOT NULL DEFAULT false;
ALTER TABLE public.api_tokens ADD CONSTRAINT api_tokens_trusted_project_check CHECK (
  NOT trusted_issued OR (
    scopes = ARRAY['projects:create']::text[]
    AND expires_at IS NOT NULL
    AND expires_at > created_at
    AND expires_at <= created_at + interval '720 hours'
  )
);
