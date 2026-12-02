-- A voice actor whose account an admin linked to their profile (user_voice_actor_links) is the
-- profile's owner. They may do everything on that profile that is otherwise held back for
-- admins and trusted accounts: replace the profile picture, change its credit, and set the
-- outreach status. Profile text and credit edits were already open to them.
--
-- The links themselves stop being public: they tie an account to a real person, so only the
-- linked user (their own rows) and admins can read them. The website exposes just a yes/no
-- "claimed" flag per voice actor, computed by the server.
--
-- Rollback: restore the previous policy and grants (public SELECT), and re-run the three
-- function patches below with old and new literals swapped.

-- 1. Is this account linked to this voice actor? Used inside the controlled write functions
-- (checked against the live table, like the admin and trusted flags), never exposed to clients.
CREATE FUNCTION private.is_linked_voice_actor(p_user_id UUID, p_voice_actor_id BIGINT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_voice_actor_links AS link
    WHERE link.user_id = p_user_id AND link.voice_actor_id = p_voice_actor_id
  );
$$;

REVOKE ALL ON FUNCTION private.is_linked_voice_actor(UUID, BIGINT)
  FROM PUBLIC, anon, authenticated, service_role;

-- 2. Links are no longer public.
DROP POLICY IF EXISTS "Allow public read access to user_voice_actor_links"
  ON public.user_voice_actor_links;

CREATE POLICY user_voice_actor_links_read_own_or_admin
  ON public.user_voice_actor_links
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  );

-- Anonymous visitors read nothing, and signed-in users never see which admin created a link.
-- The server reads the whole table as service_role.
REVOKE ALL ON TABLE public.user_voice_actor_links FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, user_id, voice_actor_id, created_at, updated_at)
  ON TABLE public.user_voice_actor_links TO authenticated;
GRANT SELECT ON TABLE public.user_voice_actor_links TO service_role;

-- 3. Linking requires an account whose email is confirmed: the admin matches the account to
-- the person by that email, which proves nothing if the account never confirmed it.
DO $migration$
DECLARE
  v_signature CONSTANT regprocedure :=
    'public.admin_link_user_voice_actor_controlled(uuid,uuid,uuid,integer)'::regprocedure;
  v_definition TEXT := pg_get_functiondef(v_signature);
  v_old CONSTANT TEXT := $old$    RAISE EXCEPTION 'Target user does not exist' USING ERRCODE = 'P0002';
  END IF;$old$;
  v_new CONSTANT TEXT := $new$    RAISE EXCEPTION 'Target user does not exist' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM auth.users AS target
    WHERE target.id = p_user_id AND target.email_confirmed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'The user must confirm their email before being linked'
      USING ERRCODE = 'P2002';
  END IF;$new$;
BEGIN
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'admin_link_user_voice_actor_controlled changed; review this migration';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END
$migration$;

-- 4. Picture replacement and picture credit changes: the linked voice actor counts as trusted
-- for their own profile only.
DO $migration$
DECLARE
  v_signature regprocedure;
  v_definition TEXT;
  v_old CONSTANT TEXT := $old$OR COALESCE(v_metadata ->> 'trusted' = 'true', FALSE);$old$;
  v_new CONSTANT TEXT := $new$OR COALESCE(v_metadata ->> 'trusted' = 'true', FALSE)
    OR private.is_linked_voice_actor(p_actor_id, p_voice_actor_id);$new$;
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[
    'public.controlled_set_voice_actor_picture(uuid,bigint,text,text,text,text,text)'::regprocedure,
    'public.controlled_set_voice_actor_picture_credit(uuid,bigint,text,text,text,text)'::regprocedure
  ]
  LOOP
    v_definition := pg_get_functiondef(v_signature);
    IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
      RAISE EXCEPTION '% changed; review this migration', v_signature;
    END IF;
    EXECUTE replace(v_definition, v_old, v_new);
  END LOOP;
END
$migration$;

-- 5. The outreach status is admin-only for everyone but the profile's linked voice actor.
-- profile_picture in the payload stays admin-only: it takes any string, and pictures go
-- through the audited upload that stores and credits the file.
DO $migration$
DECLARE
  v_signature CONSTANT regprocedure :=
    'public.controlled_update_voice_actor(uuid,bigint,jsonb,timestamptz,uuid)'::regprocedure;
  v_definition TEXT := pg_get_functiondef(v_signature);
  v_old CONSTANT TEXT := $old$ARRAY['profile_picture', 'status']::TEXT[]$old$;
  v_new CONSTANT TEXT := $new$ARRAY['profile_picture']::TEXT[]
      || CASE WHEN private.is_linked_voice_actor(p_actor_id, p_voice_actor_id)
              THEN ARRAY[]::TEXT[] ELSE ARRAY['status']::TEXT[] END$new$;
BEGIN
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'controlled_update_voice_actor changed; review this migration';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END
$migration$;

COMMENT ON FUNCTION public.controlled_update_voice_actor(UUID, BIGINT, JSONB, TIMESTAMPTZ, UUID) IS
  'Updates allowlisted voice actor fields for any confirmed, unblocked contributor (profile_picture stays admin-only, status needs an admin or the linked voice actor) and commits a full before/after audit snapshot atomically.';
