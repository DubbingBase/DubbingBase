-- Existing credits can carry a localized label even when they share one title
-- role. Store each distinct label once per title. A missing title scope is
-- reserved for pre-existing credits without a dubbing project.
CREATE TABLE public.media_role_labels (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  media_id bigint REFERENCES public.media(id) ON DELETE CASCADE,
  name text NOT NULL,
  UNIQUE NULLS NOT DISTINCT (media_id, name)
);

ALTER TABLE public.media_role_labels ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public can read title role labels" ON public.media_role_labels
  FOR SELECT TO anon, authenticated USING (true);
REVOKE ALL ON public.media_role_labels FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.media_role_labels TO anon, authenticated, service_role;

CREATE FUNCTION private.resolve_work_character_label(p_project_id bigint, p_name text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_media_id bigint;
  v_label_id bigint;
BEGIN
  IF p_name IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT media_id INTO v_media_id FROM public.dubbing_projects WHERE id = p_project_id;
  INSERT INTO public.media_role_labels (media_id, name)
  VALUES (v_media_id, p_name) ON CONFLICT (media_id, name) DO NOTHING
  RETURNING id INTO v_label_id;

  IF v_label_id IS NULL THEN
    IF v_media_id IS NULL THEN
      SELECT id INTO STRICT v_label_id FROM public.media_role_labels WHERE media_id IS NULL AND name = p_name;
    ELSE
      SELECT id INTO STRICT v_label_id FROM public.media_role_labels WHERE media_id = v_media_id AND name = p_name;
    END IF;
  END IF;
  RETURN v_label_id;
END;
$$;

REVOKE ALL ON FUNCTION private.resolve_work_character_label(bigint, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.sync_legacy_work_character_label()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.character_label_id := private.resolve_work_character_label(NEW.dubbing_project_id, NEW.character_name);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.sync_legacy_work_character_label() FROM PUBLIC, anon, authenticated, service_role;

-- The existing v1 and website writers can continue sending a character label
-- during rollout. Copy current data and install the write bridge atomically.
-- To roll back the bridge, remove its trigger and the additive column/table.
DO $$
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);

  ALTER TABLE public.work ADD COLUMN character_label_id bigint
    REFERENCES public.media_role_labels(id) ON DELETE RESTRICT;

  ALTER TABLE public.work DISABLE TRIGGER set_updated_columns_work;

  WITH labels AS (
    SELECT DISTINCT project.media_id, work.character_name
    FROM public.work LEFT JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    WHERE work.character_name IS NOT NULL
  )
  INSERT INTO public.media_role_labels (media_id, name)
  SELECT media_id, character_name FROM labels
  ON CONFLICT (media_id, name) DO NOTHING;

  WITH assignments AS (
    SELECT work.id, label.id AS label_id
    FROM public.work LEFT JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    JOIN public.media_role_labels AS label ON label.name = work.character_name
      AND label.media_id IS NOT DISTINCT FROM project.media_id
  )
  UPDATE public.work SET character_label_id = assignments.label_id
  FROM assignments WHERE work.id = assignments.id;

  ALTER TABLE public.work ENABLE TRIGGER set_updated_columns_work;

  CREATE INDEX work_character_label_id_idx ON public.work (character_label_id)
    WHERE character_label_id IS NOT NULL;

  CREATE TRIGGER sync_legacy_work_character_label
    BEFORE INSERT OR UPDATE OF character_name, dubbing_project_id ON public.work
    FOR EACH ROW EXECUTE FUNCTION private.sync_legacy_work_character_label();
END;
$$;

CREATE FUNCTION public.saved_credit_character_name(credit public.work)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT name FROM public.media_role_labels WHERE id = credit.character_label_id;
$$;

REVOKE ALL ON FUNCTION public.saved_credit_character_name(public.work) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.saved_credit_character_name(public.work) TO anon, authenticated, service_role;
