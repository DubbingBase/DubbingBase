ALTER TABLE public.api_tokens DROP CONSTRAINT api_tokens_scopes_check;

ALTER TABLE public.api_tokens ADD CONSTRAINT api_tokens_scopes_check CHECK (
  cardinality(scopes) > 0
  AND scopes <@ ARRAY[
    'voice-actors:read', 'voice-actors:create', 'voice-actors:update', 'voice-actors:merge',
    'projects:create', 'casting:contribute', 'credits:read', 'credits:create', 'credits:update', 'credits:merge', 'credits:delete',
    'characters:read', 'characters:create', 'characters:update'
  ]::text[]
);

ALTER TABLE public.api_tokens DROP CONSTRAINT api_tokens_trusted_project_check;
ALTER TABLE public.api_tokens ADD CONSTRAINT api_tokens_trusted_project_check CHECK (
  NOT trusted_issued OR (
    (scopes = ARRAY['projects:create']::text[] OR scopes = ARRAY['casting:contribute']::text[])
    AND expires_at IS NOT NULL
    AND expires_at > created_at
    AND expires_at <= created_at + interval '720 hours'
  )
);

-- Every editorial decision carries its source. Existing tokens gain no rights and SQL can
-- only be invoked by the application; there is no direct authenticated-client grant.
CREATE TABLE private.casting_contributions (
  actor uuid NOT NULL, request_id uuid NOT NULL, project_id bigint NOT NULL, work_id bigint NOT NULL,
  role_key text, audit_id uuid REFERENCES public.audit_logs(id), body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(actor,request_id)
);
CREATE INDEX casting_contributions_quota ON private.casting_contributions(actor,created_at);
REVOKE ALL ON private.casting_contributions FROM PUBLIC, anon, authenticated, service_role;
-- Keep normal editorial identities (including original-performer distinctions)
-- intact except where a sourced contribution has explicitly claimed a label.
CREATE INDEX casting_contributions_role ON private.casting_contributions(project_id,role_key,work_id) WHERE role_key IS NOT NULL;
CREATE FUNCTION private.casting_role_lock(project bigint, performer bigint, role_key text)
RETURNS bigint LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT hashtextextended('sourced-casting-role:'||project||':'||performer||':'||role_key,0)
$$;
CREATE FUNCTION private.guard_sourced_casting_role() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE role_key_ text := public.work_role_identity_key(NULL,public.character_name(NEW));
BEGIN
  IF role_key_ IS NULL OR NEW.voice_actor_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.dubbing_project_id IS NOT DISTINCT FROM OLD.dubbing_project_id
    AND NEW.voice_actor_id IS NOT DISTINCT FROM OLD.voice_actor_id
    AND role_key_ IS NOT DISTINCT FROM public.work_role_identity_key(NULL,public.character_name(OLD)) THEN RETURN NEW; END IF;
  -- Ordinary writers share a lock. A sourced decision exclusively reserves
  -- this label for its transaction. Never wait here while holding a work row.
  IF NOT pg_try_advisory_xact_lock_shared(private.casting_role_lock(NEW.dubbing_project_id,NEW.voice_actor_id,role_key_)) THEN
    RAISE EXCEPTION 'Role is being edited' USING ERRCODE='PT409';
  END IF;
  IF EXISTS (
    SELECT 1 FROM private.casting_contributions c JOIN public.work w ON w.id=c.work_id
    WHERE c.project_id=NEW.dubbing_project_id AND c.role_key=role_key_ AND w.id<>NEW.id
      AND w.dubbing_project_id=c.project_id AND w.voice_actor_id=NEW.voice_actor_id
      AND public.work_role_identity_key(NULL,public.character_name(w))=role_key_
  ) THEN RAISE EXCEPTION 'Role matches an existing sourced credit' USING ERRCODE='PT409'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_sourced_casting_role() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_sourced_casting_role BEFORE INSERT OR UPDATE OF dubbing_project_id,voice_actor_id,character_label_id,game_character_id,movie_character_id,show_character_id ON public.work
  FOR EACH ROW EXECUTE FUNCTION private.guard_sourced_casting_role();

CREATE FUNCTION public.api_contribute_casting(
  p_actor uuid, p_token uuid, p_project bigint, p_request uuid, p_body jsonb, p_preview boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  media_row record; old_work public.work%ROWTYPE; saved record; old_request private.casting_contributions%ROWTYPE;
  v_actor_id bigint; v_work_id bigint; label text; performance text; action text;
  source text := p_body->>'source_url'; is_trusted boolean; owner_metadata jsonb; expires timestamptz;
  prior_count integer; underlying_action text;
BEGIN
  SELECT t.trusted_issued, u.raw_app_meta_data, t.expires_at INTO is_trusted,owner_metadata,expires
    FROM public.api_tokens t JOIN auth.users u ON t.user_id=u.id
    WHERE t.id=p_token AND u.id=p_actor AND t.revoked_at IS NULL
      AND u.email_confirmed_at IS NOT NULL AND COALESCE(u.banned_until, '-infinity'::timestamptz)<=now()
      AND COALESCE(u.raw_app_meta_data->'blocked','false'::jsonb)='false'::jsonb
      AND 'casting:contribute'=ANY(t.scopes)
    FOR SHARE OF t,u;
  IF NOT FOUND OR expires<=now() OR
     (is_trusted AND (owner_metadata->>'role'='admin' OR owner_metadata->'trusted' IS DISTINCT FROM 'true'::jsonb))
     OR (NOT is_trusted AND owner_metadata->>'role' IS DISTINCT FROM 'admin') THEN
    RAISE EXCEPTION 'Editorial token not permitted' USING ERRCODE='42501';
  END IF;
  IF p_preview IS NULL OR p_request IS NULL OR jsonb_typeof(p_body) IS DISTINCT FROM 'object'
    OR source IS NULL OR source !~ '^https://[^/@[:space:]]+(/[^[:space:]]*)?$' OR length(source)>2048 THEN
    RAISE EXCEPTION 'Expected an HTTPS source and request ID' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sourced-casting:'||p_actor::text,0));
  SELECT * INTO old_request FROM private.casting_contributions a WHERE a.actor=p_actor AND a.request_id=p_request;
  IF FOUND AND NOT p_preview THEN
    IF old_request.body IS DISTINCT FROM p_body OR
       old_request.project_id IS DISTINCT FROM p_project THEN
      RAISE EXCEPTION 'Request already used' USING ERRCODE='23505';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.work WHERE id=old_request.work_id AND dubbing_project_id=p_project) THEN
      RAISE EXCEPTION 'Previously acknowledged credit no longer exists' USING ERRCODE='PT409';
    END IF;
    RETURN jsonb_build_object('action','unchanged','work_id',old_request.work_id,'preview',p_preview,'replayed',true);
  END IF;
  SELECT m.kind,m.content_id,p.language INTO media_row FROM public.dubbing_projects p JOIN public.media m ON m.id=p.media_id
    WHERE p.id=p_project;
  IF NOT FOUND THEN RAISE EXCEPTION 'Project not found' USING ERRCODE='P0002'; END IF;
  IF NOT p_preview THEN
    -- Share the resolver’s order: identity first, project row second.
    PERFORM pg_advisory_xact_lock(hashtextextended(media_row.kind::text||':'||media_row.content_id::text||':'||media_row.language,0));
    PERFORM 1 FROM public.dubbing_projects p JOIN public.media m ON m.id=p.media_id
      WHERE p.id=p_project AND m.kind=media_row.kind AND m.content_id=media_row.content_id AND p.language=media_row.language FOR UPDATE OF p;
    IF NOT FOUND THEN RAISE EXCEPTION 'Project changed' USING ERRCODE='PT409'; END IF;
  END IF;
  action:=p_body->>'operation'; performance:=p_body->>'performance'; label:=btrim(p_body->>'character_name');
  IF performance IS NOT NULL AND performance NOT IN ('dialogues','chant','dialogues & chant','bruitages','narration','ambiances','voice') THEN
    RAISE EXCEPTION 'Invalid performance' USING ERRCODE='22023';
  END IF;
  IF label IS NOT NULL AND length(label) NOT BETWEEN 1 AND 300 THEN RAISE EXCEPTION 'Invalid role label' USING ERRCODE='22023'; END IF;
  IF action='add' THEN
    IF p_body-ARRAY['operation','voice_actor_id','source_url','character_name','performance']<>'{}'::jsonb OR label IS NULL THEN
      RAISE EXCEPTION 'Invalid casting addition' USING ERRCODE='22023';
    END IF;
    v_actor_id:=(p_body->>'voice_actor_id')::bigint;
    PERFORM 1 FROM public.voice_actors WHERE id=v_actor_id FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Voice actor not found' USING ERRCODE='P0002'; END IF;
    IF NOT p_preview THEN
      PERFORM pg_advisory_xact_lock(private.casting_role_lock(p_project,v_actor_id,public.work_role_identity_key(NULL,label)));
    END IF;
    -- Never add a second role for the same actor/name just because its provider linkage differs.
    SELECT count(*),min(w.id) INTO prior_count,v_work_id FROM public.work w
      WHERE w.dubbing_project_id=p_project AND w.voice_actor_id=v_actor_id
        AND public.work_role_identity_key(NULL,public.character_name(w))=public.work_role_identity_key(NULL,label);
    IF prior_count>1 THEN RAISE EXCEPTION 'Multiple matching credits' USING ERRCODE='PT409'; END IF;
    IF prior_count=1 THEN
      -- A receipt must refer to a still-matching live row, not a row deleted
      -- or renamed between the initial aggregate and the acknowledgment.
      SELECT w.* INTO old_work FROM public.work w WHERE w.id=v_work_id AND w.dubbing_project_id=p_project
        AND w.voice_actor_id=v_actor_id AND public.work_role_identity_key(NULL,public.character_name(w))=public.work_role_identity_key(NULL,label)
        FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Matching credit changed' USING ERRCODE='PT409'; END IF;
      IF performance IS NOT NULL AND old_work.performance IS DISTINCT FROM performance THEN
        RAISE EXCEPTION 'Target the existing credit for correction' USING ERRCODE='PT409';
      END IF;
      IF NOT p_preview THEN
        IF (SELECT count(*) FROM private.casting_contributions WHERE actor=p_actor AND created_at>=now()-interval '1 hour')>=25 THEN
          RAISE EXCEPTION 'Editorial quota exceeded' USING ERRCODE='PT429';
        END IF;
        INSERT INTO private.casting_contributions(actor,request_id,project_id,work_id,role_key,body) VALUES(p_actor,p_request,p_project,v_work_id,public.work_role_identity_key(NULL,label),p_body);
      END IF;
      RETURN jsonb_build_object('action','unchanged','work_id',v_work_id,'preview',p_preview,'replayed',false);
    END IF;
  ELSIF action='correct' THEN
    IF p_body-ARRAY['operation','work_id','source_url','expected_updated_at','character_name','performance']<>'{}'::jsonb
      OR p_body->>'expected_updated_at' IS NULL OR (label IS NULL AND performance IS NULL)
      OR (p_body ? 'character_name' AND label IS NULL) OR (p_body ? 'performance' AND performance IS NULL) THEN
      RAISE EXCEPTION 'Invalid casting correction' USING ERRCODE='22023';
    END IF;
    SELECT w.* INTO old_work FROM public.work w WHERE w.id=(p_body->>'work_id')::bigint AND w.dubbing_project_id=p_project FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Credit not in this project' USING ERRCODE='P0002'; END IF;
    v_work_id:=old_work.id;
    IF old_work.updated_at IS DISTINCT FROM (p_body->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'Credit changed' USING ERRCODE='PT409'; END IF;
    IF label IS NOT NULL AND NOT p_preview THEN
      IF NOT pg_try_advisory_xact_lock(private.casting_role_lock(p_project,old_work.voice_actor_id,public.work_role_identity_key(NULL,label))) THEN
        RAISE EXCEPTION 'Role is being edited' USING ERRCODE='PT409';
      END IF;
    END IF;
    IF label IS NOT NULL AND (num_nonnulls(old_work.game_character_id,old_work.movie_character_id,old_work.show_character_id)>0 OR
      EXISTS(SELECT 1 FROM public.work w WHERE w.dubbing_project_id=p_project AND w.voice_actor_id=old_work.voice_actor_id AND w.id<>v_work_id AND public.work_role_identity_key(NULL,public.character_name(w))=public.work_role_identity_key(NULL,label))) THEN
      RAISE EXCEPTION 'Role is linked or ambiguous' USING ERRCODE='PT409';
    END IF;
  ELSE RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023'; END IF;
  IF p_preview THEN RETURN jsonb_build_object('action',action,'work_id',v_work_id,'preview',true,'replayed',false); END IF;
  IF (SELECT count(*) FROM private.casting_contributions WHERE actor=p_actor AND created_at>=now()-interval '1 hour')>=25 THEN
    RAISE EXCEPTION 'Editorial quota exceeded' USING ERRCODE='PT429';
  END IF;
  PERFORM set_config('app.mutation_origin','api',true);
  IF action='add' THEN
    SELECT * INTO STRICT saved FROM public.create_voice_actor_work_link(p_actor,p_request,v_actor_id,media_row.content_id,media_row.kind,media_row.language,
      NULL::bigint,NULL::uuid,NULL::uuid,label,coalesce(performance,'dialogues'),NULL::uuid);
    IF saved.project_id<>p_project THEN RAISE EXCEPTION 'Ambiguous project' USING ERRCODE='PT409'; END IF;
  ELSE
    SELECT * INTO STRICT saved FROM public.update_voice_actor_work_credit(p_actor,p_request,v_work_id,old_work.updated_at,
      jsonb_strip_nulls(jsonb_build_object('character_name',label,'performance',performance)));
  END IF;
  IF saved.replayed THEN RAISE EXCEPTION 'Request belongs to a different workflow' USING ERRCODE='23505'; END IF;
  SELECT a.action INTO STRICT underlying_action FROM public.audit_logs a
    WHERE a.id=saved.audit_log_id AND a.user_id=p_actor AND a.request_id=p_request;
  INSERT INTO private.casting_contributions(actor,request_id,project_id,work_id,audit_id,role_key,body) VALUES(p_actor,p_request,p_project,saved.work_id,saved.audit_log_id,public.work_role_identity_key(NULL,label),p_body);
  RETURN jsonb_build_object('action',CASE WHEN underlying_action='ensure_link' THEN 'unchanged' ELSE action END,'work_id',saved.work_id,'preview',false,'replayed',saved.replayed);
END $$;
REVOKE ALL ON FUNCTION public.api_contribute_casting(uuid,uuid,bigint,uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.api_contribute_casting(uuid,uuid,bigint,uuid,jsonb,boolean) TO service_role;
