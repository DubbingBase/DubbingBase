-- Lets an admin undo a contributor's direct write from the audit log.
--
-- public.revert_contribution_audit(admin, audit log) restores what the contribution changed
-- (only when the field still holds the contributed value, so later edits are never
-- overwritten), marks the audit row as reverted and writes the negative points row the existing
-- revert route writes. Votes (voted_*) have no data of their own: reverting one only removes
-- its points. Credits and Wikipedia reviews decided by votes are reverted with the existing
-- admin tools; their decision stays in public.contribution_decisions.
--
-- Rollback: DROP FUNCTION public.revert_contribution_audit(UUID, UUID).

CREATE FUNCTION public.revert_contribution_audit(p_admin_id UUID, p_audit_log_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_log public.audit_logs%ROWTYPE;
  v_rows INTEGER := 0;
BEGIN
  PERFORM private.assert_character_admin(p_admin_id);

  SELECT log.* INTO v_log FROM public.audit_logs AS log
  WHERE log.id = p_audit_log_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF v_log.reverted_at IS NOT NULL THEN
    RETURN 'already_reverted';
  END IF;

  IF v_log.action = 'assigned_studio' THEN
    UPDATE public.dubbing_projects AS dp SET studio_id = NULL
    WHERE dp.id = v_log.entity_id::BIGINT
      AND dp.studio_id = (v_log.new_value ->> 'studio_id')::BIGINT;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
  ELSIF v_log.action = 'added_localized_name' THEN
    UPDATE public.characters AS c SET localized_names = '{}'::JSONB
    WHERE c.id = v_log.entity_id::UUID AND c.localized_names = v_log.new_value;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
  ELSIF v_log.action = 'added_external_id' THEN
    IF v_log.new_value ? 'tmdb_id' THEN
      UPDATE public.voice_actors AS va SET tmdb_id = NULL
      WHERE va.id = v_log.entity_id::BIGINT AND va.tmdb_id = (v_log.new_value ->> 'tmdb_id')::BIGINT;
    ELSE
      UPDATE public.voice_actors AS va SET wikidata_id = NULL
      WHERE va.id = v_log.entity_id::BIGINT AND va.wikidata_id = v_log.new_value ->> 'wikidata_id';
    END IF;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
  ELSIF v_log.action = 'created_studio' OR v_log.action LIKE 'voted\_%' THEN
    v_rows := 1;  -- nothing to restore: a created studio stays, a vote only carries points
  ELSE
    RETURN 'unsupported';
  END IF;

  IF v_rows = 0 THEN
    RETURN 'state_changed';
  END IF;

  UPDATE public.audit_logs SET reverted_at = clock_timestamp() WHERE id = v_log.id;
  INSERT INTO public.audit_logs (user_id, entity_type, entity_id, action, points_awarded)
  VALUES (v_log.user_id, 'penalty', v_log.id::TEXT, 'reverted_contribution',
    -COALESCE(v_log.points_awarded, 0));
  RETURN 'reverted';
END;
$$;

REVOKE ALL ON FUNCTION public.revert_contribution_audit(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revert_contribution_audit(UUID, UUID) TO service_role;
