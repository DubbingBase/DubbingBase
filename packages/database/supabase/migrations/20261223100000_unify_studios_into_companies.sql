-- Studios become companies with roles. A dubbing studio, a toy maker and a publisher are the same
-- kind of record, and any of them can be the company of a dubbing project.
--
-- The table is renamed, so ids, foreign keys, grants, policies and triggers carry over:
-- dubbing_projects.studio_id keeps its name and now references any company, and /studio/{id} keeps
-- resolving. Every existing studio gets the role `studio`; VTech, which only makes the toy its
-- voices are in, becomes a `manufacturer` and keeps its project and credits.
--
-- A `studios` view stays for readers and writers of the old name (the running website, while this
-- migration is applied before the new one is deployed). Drop it in a later migration.
--
-- Rollback: drop the view, rename companies back to studios, drop the roles column, and restore the
-- previous function definitions. No row is deleted here.

ALTER TABLE public.studios RENAME TO companies;
ALTER SEQUENCE public.studios_id_seq RENAME TO companies_id_seq;
ALTER TABLE public.companies RENAME CONSTRAINT studios_pkey TO companies_pkey;
ALTER TABLE public.companies RENAME CONSTRAINT studios_name_key TO companies_name_key;
ALTER POLICY "Allow public read access to studios" ON public.companies
  RENAME TO "Allow public read access to companies";
ALTER POLICY "Allow trusted editor writes to studios" ON public.companies
  RENAME TO "Allow trusted editor writes to companies";
ALTER POLICY "Allow admin/editor delete to studios" ON public.companies
  RENAME TO "Allow admin/editor delete to companies";

ALTER TABLE public.companies
  ADD COLUMN roles TEXT[] NOT NULL DEFAULT ARRAY['studio']::TEXT[]
  CONSTRAINT companies_roles_check CHECK (
    cardinality(roles) > 0
    AND roles <@ ARRAY['studio', 'manufacturer', 'publisher']::TEXT[]
  );
CREATE INDEX companies_roles_idx ON public.companies USING gin (roles);

-- Before the audit trigger learns about roles; a migration has no actor, so nothing is logged anyway.
UPDATE public.companies SET roles = ARRAY['manufacturer']::TEXT[] WHERE name = 'VTech';

GRANT INSERT (roles), UPDATE (roles) ON public.companies TO authenticated;

CREATE VIEW public.studios WITH (security_invoker = true) AS
  SELECT * FROM public.companies;
REVOKE ALL ON public.studios FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.studios TO anon, authenticated, service_role;
GRANT INSERT (name, description, country, city, website_url, logo_url, social_media_links),
  UPDATE (name, description, country, city, website_url, logo_url, social_media_links),
  DELETE ON public.studios TO authenticated;

-- Point every stored function at the table. They differ only by that name; search_path is empty in
-- all of them, so each reference is schema-qualified. Audit entity types stay `studio`.
DO $$
DECLARE
  v_function RECORD;
BEGIN
  FOR v_function IN
    SELECT procedure.oid
    FROM pg_catalog.pg_proc AS procedure
    JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = procedure.pronamespace
    WHERE namespace.nspname IN ('public', 'private')
      AND procedure.prosrc ~ '\mpublic\.studios\M'
  LOOP
    EXECUTE pg_catalog.regexp_replace(
      pg_catalog.pg_get_functiondef(v_function.oid), '\mpublic\.studios\M', 'public.companies', 'g'
    );
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc AS procedure
    JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = procedure.pronamespace
    WHERE namespace.nspname IN ('public', 'private') AND procedure.prosrc ~ '\mstudios\M\s*(AS\M|%|WHERE\M)'
  ) THEN
    RAISE EXCEPTION 'A function still reads the studios table';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.touch_studio_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF ROW(NEW.name, NEW.description, NEW.country, NEW.city, NEW.website_url, NEW.logo_url, NEW.social_media_links, NEW.roles)
     IS DISTINCT FROM
     ROW(OLD.name, OLD.description, OLD.country, OLD.city, OLD.website_url, OLD.logo_url, OLD.social_media_links, OLD.roles) THEN
    NEW.updated_at := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

-- The audit trigger only compares listed fields on update: add roles to the list.
DO $$
DECLARE
  v_definition TEXT := pg_catalog.pg_get_functiondef('public.audit_studio_mutation()'::regprocedure);
BEGIN
  IF pg_catalog.strpos(v_definition, '''social_media_links''') = 0 THEN
    RAISE EXCEPTION 'audit_studio_mutation no longer lists its fields as expected';
  END IF;
  EXECUTE pg_catalog.replace(v_definition, '''social_media_links''', '''social_media_links'', ''roles''');
END;
$$;

-- Set a company's roles, with its audit event. Callers check who the actor is.
CREATE FUNCTION private.set_company_roles(p_actor_id UUID, p_company_id BIGINT, p_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_roles TEXT[];
  v_previous TEXT[];
  v_prior_skip_audit TEXT;
BEGIN
  SELECT COALESCE(pg_catalog.array_agg(DISTINCT role ORDER BY role), ARRAY[]::TEXT[])
  INTO v_roles FROM pg_catalog.unnest(p_roles) AS role;
  IF cardinality(v_roles) = 0
     OR NOT v_roles <@ ARRAY['studio', 'manufacturer', 'publisher']::TEXT[] THEN
    RAISE EXCEPTION 'Company roles are invalid' USING ERRCODE = '22023';
  END IF;

  SELECT company.roles INTO v_previous FROM public.companies AS company
  WHERE company.id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Company not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_previous <@ v_roles AND v_roles <@ v_previous THEN
    RETURN FALSE;
  END IF;

  v_prior_skip_audit := pg_catalog.current_setting('app.skip_studio_audit', TRUE);
  PERFORM pg_catalog.set_config('app.skip_studio_audit', 'true', TRUE);
  UPDATE public.companies AS company
  SET roles = v_roles, updated_at = pg_catalog.clock_timestamp()
  WHERE company.id = p_company_id;
  PERFORM pg_catalog.set_config('app.skip_studio_audit', COALESCE(v_prior_skip_audit, 'false'), TRUE);

  INSERT INTO public.audit_logs (
    user_id, entity_type, entity_id, action, previous_value, new_value, changed_fields, metadata
  ) VALUES (
    p_actor_id, 'studio', p_company_id::TEXT, 'update',
    pg_catalog.jsonb_build_object('roles', v_previous),
    pg_catalog.jsonb_build_object('roles', v_roles),
    ARRAY['roles']::TEXT[],
    pg_catalog.jsonb_build_object('source', 'set_company_roles', 'operation', 'update')
  );
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION private.set_company_roles(UUID, BIGINT, TEXT[]) FROM PUBLIC, anon, authenticated, service_role;

-- The website's role editor: administrators and editors only.
CREATE FUNCTION public.controlled_set_company_roles(p_actor_id UUID, p_company_id BIGINT, p_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT;
BEGIN
  SELECT users.raw_app_meta_data ->> 'role' INTO v_role FROM auth.users AS users
  WHERE users.id = p_actor_id;
  IF v_role IS NULL OR v_role NOT IN ('admin', 'editor') THEN
    RAISE EXCEPTION 'Only an admin or editor can change company roles' USING ERRCODE = '42501';
  END IF;
  PERFORM private.assert_contributor(p_actor_id);
  RETURN private.set_company_roles(p_actor_id, p_company_id, p_roles);
END;
$$;

-- Public API: api_create_studio and api_update_studio plus roles, in the same transaction.
CREATE FUNCTION public.api_create_company(p_actor_id UUID, p_request_id UUID, p_updates JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF pg_catalog.jsonb_typeof(p_updates -> 'roles') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Company roles are invalid' USING ERRCODE = '22023';
  END IF;
  -- Checks that the actor is an administrator and that the name is free.
  v_result := public.api_create_studio(p_actor_id, p_request_id, p_updates - 'roles');
  IF (v_result ->> 'created')::BOOLEAN THEN
    PERFORM private.set_company_roles(
      p_actor_id, (v_result ->> 'studio_id')::BIGINT,
      ARRAY(SELECT pg_catalog.jsonb_array_elements_text(p_updates -> 'roles'))
    );
  END IF;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.api_update_company(
  p_actor_id UUID, p_company_id BIGINT, p_request_id UUID, p_updates JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT;
  v_result JSONB := pg_catalog.jsonb_build_object(
    'changed', FALSE, 'replayed', FALSE, 'duplicates', '[]'::JSONB);
  v_changed BOOLEAN := FALSE;
BEGIN
  SELECT users.raw_app_meta_data ->> 'role' INTO v_role FROM auth.users AS users
  WHERE users.id = p_actor_id;
  IF p_actor_id IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can update a company' USING ERRCODE = '42501';
  END IF;
  IF p_updates ? 'roles' AND pg_catalog.jsonb_typeof(p_updates -> 'roles') <> 'array' THEN
    RAISE EXCEPTION 'Company roles are invalid' USING ERRCODE = '22023';
  END IF;

  IF (p_updates - 'roles') <> '{}'::JSONB THEN
    v_result := public.api_update_studio(p_actor_id, p_company_id, p_request_id, p_updates - 'roles');
    -- A refused rename writes nothing, roles included.
    IF pg_catalog.jsonb_typeof(v_result -> 'record') IS DISTINCT FROM 'object' THEN
      RETURN v_result;
    END IF;
  END IF;

  IF p_updates ? 'roles' AND NOT (v_result ->> 'replayed')::BOOLEAN THEN
    v_changed := private.set_company_roles(
      p_actor_id, p_company_id, ARRAY(SELECT pg_catalog.jsonb_array_elements_text(p_updates -> 'roles'))
    );
  END IF;

  RETURN v_result || pg_catalog.jsonb_build_object(
    'changed', (v_result ->> 'changed')::BOOLEAN OR v_changed,
    'record', (
      SELECT pg_catalog.to_jsonb(company) FROM public.companies AS company
      WHERE company.id = p_company_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.controlled_set_company_roles(UUID, BIGINT, TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.api_create_company(UUID, UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.api_update_company(UUID, BIGINT, UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.controlled_set_company_roles(UUID, BIGINT, TEXT[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.api_create_company(UUID, UUID, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.api_update_company(UUID, BIGINT, UUID, JSONB) TO service_role;

-- Scopes for the company routes. Tokens that may write studios may write companies.
ALTER TABLE public.api_tokens DROP CONSTRAINT api_tokens_scopes_check;
ALTER TABLE public.api_tokens ADD CONSTRAINT api_tokens_scopes_check CHECK (
  cardinality(scopes) > 0
  AND scopes <@ ARRAY[
    'voice-actors:read', 'voice-actors:create', 'voice-actors:update', 'voice-actors:merge',
    'projects:create', 'casting:contribute', 'credits:read', 'credits:create', 'credits:update', 'credits:merge', 'credits:delete',
    'characters:read', 'characters:create', 'characters:update',
    'studios:create', 'studios:update', 'companies:create', 'companies:update'
  ]::text[]
);
UPDATE public.api_tokens SET scopes = scopes || ARRAY['companies:create']::text[]
WHERE 'studios:create' = ANY (scopes) AND NOT trusted_issued;
UPDATE public.api_tokens SET scopes = scopes || ARRAY['companies:update']::text[]
WHERE 'studios:update' = ANY (scopes) AND NOT trusted_issued;

NOTIFY pgrst, 'reload schema';
