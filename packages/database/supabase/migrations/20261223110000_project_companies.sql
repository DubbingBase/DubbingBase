-- A dubbing project can involve several companies, each with the role it had on that project: the
-- studio that recorded it, the manufacturer of the toy, the publisher of the game or audiobook.
--
-- project_companies is the reference. dubbing_projects.studio_id stays as the project's main dubbing
-- studio, kept equal to one of its `studio` links, so the stored functions that set a studio and the
-- website running during the deploy keep working. Drop it, with the `studios` view, later.
--
-- Rollback: set studio_id back from project_companies where it is null, drop the triggers and the
-- table, and restore the previous function definitions. No row of dubbing_projects is deleted.

-- A surrogate key on purpose: with (project_id, company_id) as primary key, PostgREST would see a
-- many-to-many and refuse the existing `companies(...)` embeds through studio_id as ambiguous.
CREATE TABLE public.project_companies (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES public.dubbing_projects (id) ON DELETE CASCADE,
  company_id BIGINT NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('studio', 'manufacturer', 'publisher')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, company_id, role)
);
CREATE INDEX project_companies_company_id_idx ON public.project_companies (company_id);

-- Everyone reads; writes only go through the audited project save functions.
ALTER TABLE public.project_companies ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow public read access to project companies" ON public.project_companies
  FOR SELECT USING (true);
REVOKE ALL ON public.project_companies FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.project_companies TO anon, authenticated, service_role;

-- Every current studio_id becomes a link. A company that is not a studio (VTech) takes its own
-- role and stops being the project's studio.
INSERT INTO public.project_companies (project_id, company_id, role)
SELECT project.id, company.id,
  CASE WHEN 'studio' = ANY (company.roles) THEN 'studio' ELSE company.roles[1] END
FROM public.dubbing_projects AS project
JOIN public.companies AS company ON company.id = project.studio_id;

UPDATE public.dubbing_projects AS project SET studio_id = NULL
WHERE project.studio_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM public.project_companies AS link
  WHERE link.project_id = project.id AND link.company_id = project.studio_id
    AND link.role = 'studio'
);

-- Writers of studio_id replace the main studio's link; the project's other companies stay.
CREATE FUNCTION private.sync_project_studio_link()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.studio_id IS NOT DISTINCT FROM OLD.studio_id THEN
      RETURN NULL;
    END IF;
    DELETE FROM public.project_companies
    WHERE project_id = NEW.id AND company_id = OLD.studio_id AND role = 'studio';
  END IF;
  IF NEW.studio_id IS NOT NULL THEN
    INSERT INTO public.project_companies (project_id, company_id, role)
    VALUES (NEW.id, NEW.studio_id, 'studio')
    ON CONFLICT (project_id, company_id, role) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.sync_project_studio_link() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER sync_project_studio_link
  AFTER INSERT OR UPDATE OF studio_id ON public.dubbing_projects
  FOR EACH ROW EXECUTE FUNCTION private.sync_project_studio_link();

-- The studio a list of companies implies: its first `studio` entry.
CREATE FUNCTION private.first_studio_id(p_companies JSONB)
RETURNS BIGINT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT (entry.value ->> 'company_id')::BIGINT
  FROM pg_catalog.jsonb_array_elements(p_companies) WITH ORDINALITY AS entry(value, position)
  WHERE entry.value ->> 'role' = 'studio'
  ORDER BY entry.position
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION private.first_studio_id(JSONB) FROM PUBLIC, anon, authenticated, service_role;

-- Replace a project's companies with [{"company_id": 1, "role": "studio"}, ...], and audit it.
-- Callers check who the actor is. Returns whether anything changed.
CREATE FUNCTION private.set_project_companies(p_actor_id UUID, p_project_id BIGINT, p_companies JSONB)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_before JSONB;
  v_after JSONB;
BEGIN
  IF p_companies IS NULL OR pg_catalog.jsonb_typeof(p_companies) <> 'array'
     OR pg_catalog.jsonb_array_length(p_companies) > 20
     OR EXISTS (
       SELECT 1 FROM pg_catalog.jsonb_array_elements(p_companies) AS entry(value)
       WHERE pg_catalog.jsonb_typeof(entry.value) <> 'object'
         OR entry.value - 'company_id' - 'role' <> '{}'::JSONB
         OR pg_catalog.jsonb_typeof(entry.value -> 'company_id') IS DISTINCT FROM 'number'
         OR COALESCE(entry.value ->> 'company_id', '') !~ '^[1-9][0-9]{0,17}$'
         OR COALESCE(entry.value ->> 'role', '') NOT IN ('studio', 'manufacturer', 'publisher')
     ) THEN
    RAISE EXCEPTION 'Project companies are invalid' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements(p_companies) AS entry(value)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.companies AS company
      WHERE company.id = (entry.value ->> 'company_id')::BIGINT)
  ) THEN
    RAISE EXCEPTION 'Selected company does not exist' USING ERRCODE = '23503';
  END IF;

  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('company_id', link.company_id, 'role', link.role)
    ORDER BY link.company_id, link.role), '[]'::JSONB)
  INTO v_before
  FROM public.project_companies AS link WHERE link.project_id = p_project_id;

  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('company_id', wanted.company_id, 'role', wanted.role)
    ORDER BY wanted.company_id, wanted.role), '[]'::JSONB)
  INTO v_after
  FROM (
    SELECT DISTINCT (entry.value ->> 'company_id')::BIGINT AS company_id, entry.value ->> 'role' AS role
    FROM pg_catalog.jsonb_array_elements(p_companies) AS entry(value)
  ) AS wanted;

  IF v_before = v_after THEN
    RETURN FALSE;
  END IF;

  DELETE FROM public.project_companies WHERE project_id = p_project_id;
  -- Before the links: the studio_id trigger then adds or removes only what the list replaces.
  UPDATE public.dubbing_projects AS project
  SET studio_id = private.first_studio_id(p_companies),
      updated_at = pg_catalog.timezone('utc', pg_catalog.clock_timestamp())
  WHERE project.id = p_project_id;
  INSERT INTO public.project_companies (project_id, company_id, role)
  SELECT p_project_id, (entry.value ->> 'company_id')::BIGINT, entry.value ->> 'role'
  FROM pg_catalog.jsonb_array_elements(v_after) AS entry(value)
  ON CONFLICT (project_id, company_id, role) DO NOTHING;

  INSERT INTO public.audit_logs (
    user_id, entity_type, entity_id, action, previous_value, new_value, changed_fields, metadata
  ) VALUES (
    p_actor_id, 'dubbing_project', p_project_id::TEXT, 'update',
    pg_catalog.jsonb_build_object('companies', v_before),
    pg_catalog.jsonb_build_object('companies', v_after),
    ARRAY['companies']::TEXT[],
    pg_catalog.jsonb_build_object('source', 'set_project_companies', 'operation', 'update')
  );
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION private.set_project_companies(UUID, BIGINT, JSONB) FROM PUBLIC, anon, authenticated, service_role;

-- The editor save and the public API project update accept `companies`, inside their own
-- transaction, version check and replay receipt. Both are long functions, patched at fixed
-- anchors; a missing anchor aborts the migration.
CREATE FUNCTION pg_temp.patch_function(p_function REGPROC, p_anchor TEXT, p_replacement TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_definition TEXT := pg_catalog.pg_get_functiondef(p_function);
BEGIN
  IF (pg_catalog.length(v_definition) - pg_catalog.length(pg_catalog.replace(v_definition, p_anchor, '')))
     <> pg_catalog.length(p_anchor) THEN
    RAISE EXCEPTION 'Expected exactly one "%" in %', p_anchor, p_function;
  END IF;
  EXECUTE pg_catalog.replace(v_definition, p_anchor, p_replacement);
END;
$$;

-- Editor save: `project.companies` is optional. Changing it is a project setting, for admins.
SELECT pg_temp.patch_function(
  'public.save_dubbing_project_editor',
  $a$'studio_id', 'status'
       ]::TEXT[])$a$,
  $r$'studio_id', 'status', 'companies'
       ]::TEXT[])$r$
);
SELECT pg_temp.patch_function(
  'public.save_dubbing_project_editor',
  $a$IF v_studio_id IS NOT NULL AND NOT EXISTS ($a$,
  $r$IF p_project ? 'companies' THEN
    IF jsonb_typeof(p_project -> 'companies') <> 'array' THEN
      RAISE EXCEPTION 'Project companies are invalid' USING ERRCODE = '22023';
    END IF;
    v_studio_id := private.first_studio_id(p_project -> 'companies');
  END IF;

  IF v_studio_id IS NOT NULL AND NOT EXISTS ($r$
);
SELECT pg_temp.patch_function(
  'public.save_dubbing_project_editor',
  $a$PERFORM 1
  FROM public.dubbing_project_crew AS crew$a$,
  $r$IF p_project ? 'companies'
     AND private.set_project_companies(p_actor_id, v_project.id, p_project -> 'companies') THEN
    IF p_project_id IS NOT NULL AND COALESCE(v_actor_metadata ->> 'role', '') <> 'admin' THEN
      RAISE EXCEPTION 'Editing project settings requires an administrator' USING ERRCODE = '42501';
    END IF;
    SELECT project.* INTO v_project FROM public.dubbing_projects AS project WHERE project.id = v_project.id;
  END IF;

  PERFORM 1
  FROM public.dubbing_project_crew AS crew$r$
);

-- Public API: `companies` replaces the whole list and excludes `studio_id`.
SELECT pg_temp.patch_function(
  'public.api_update_dubbing_project',
  $a$ARRAY['status', 'studio_id']::TEXT[])
     )$a$,
  $r$ARRAY['status', 'studio_id', 'companies']::TEXT[])
     )
     OR (p_updates ? 'companies' AND p_updates ? 'studio_id')$r$
);
SELECT pg_temp.patch_function(
  'public.api_update_dubbing_project',
  $a$v_changed := pg_catalog.cardinality(v_changed_fields) > 0;$a$,
  $r$IF p_updates ? 'companies'
     AND private.set_project_companies(p_actor_id, p_project_id, p_updates -> 'companies') THEN
    v_changed_fields := pg_catalog.array_append(v_changed_fields, 'companies');
    SELECT project.* INTO v_project FROM public.dubbing_projects AS project WHERE project.id = p_project_id;
  END IF;
  v_changed := pg_catalog.cardinality(v_changed_fields) > 0;$r$
);
SELECT pg_temp.patch_function(
  'public.api_update_dubbing_project',
  $a$IF v_changed THEN
    UPDATE$a$,
  $r$IF v_changed_fields && ARRAY['status', 'studio_id']::TEXT[] THEN
    UPDATE$r$
);
DROP FUNCTION pg_temp.patch_function(REGPROC, TEXT, TEXT);

-- The public API update returns the project's companies, read in the same transaction.
CREATE FUNCTION private.project_companies_json(p_project_id BIGINT)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('company_id', link.company_id, 'role', link.role)
    ORDER BY link.id), '[]'::JSONB)
  FROM public.project_companies AS link WHERE link.project_id = p_project_id
$$;
REVOKE ALL ON FUNCTION private.project_companies_json(BIGINT) FROM PUBLIC, anon, authenticated, service_role;

-- Both of its result objects (first run and replay) get the list.
DO $$
DECLARE
  v_definition TEXT := pg_catalog.pg_get_functiondef('public.api_update_dubbing_project'::REGPROC);
  v_anchor CONSTANT TEXT := '''studio_id'', v_project.studio_id, ''status'', v_project.status,';
BEGIN
  IF (pg_catalog.length(v_definition) - pg_catalog.length(pg_catalog.replace(v_definition, v_anchor, '')))
     <> 2 * pg_catalog.length(v_anchor) THEN
    RAISE EXCEPTION 'api_update_dubbing_project no longer returns the project twice';
  END IF;
  EXECUTE pg_catalog.replace(v_definition, v_anchor,
    v_anchor || ' ''companies'', private.project_companies_json(v_project.id),');
END;
$$;

-- A toy whose maker is known is not offered for studio assignment: without this, a contributor
-- would be invited to enter the maker as its dubbing studio.
DO $$
DECLARE
  v_definition TEXT;
  v_function REGPROC;
BEGIN
  FOREACH v_function IN ARRAY ARRAY['private.task_pool', 'private.task_json']::REGPROC[]
  LOOP
    v_definition := pg_catalog.pg_get_functiondef(v_function);
    IF v_definition !~ 'dp\.studio_id IS NULL' THEN
      RAISE EXCEPTION '% no longer selects projects without a studio', v_function;
    END IF;
    EXECUTE pg_catalog.regexp_replace(
      v_definition, 'dp\.studio_id IS NULL',
      'dp.studio_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.project_companies AS maker WHERE maker.project_id = dp.id AND maker.role = ''manufacturer'')',
      'g'
    );
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
