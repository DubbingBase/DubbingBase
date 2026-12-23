-- Run only against an isolated local database after applying all migrations.
-- Regression: the website claims and submits tasks as service_role, which has no
-- write privilege on public.companies (20261015124627). Everything rolls back.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  owner_id UUID := gen_random_uuid();
  studio_id BIGINT;
  studio_claim RECORD;
  submission RECORD;
  saved_city TEXT;
BEGIN
  INSERT INTO auth.users (id) VALUES (owner_id);
  INSERT INTO public.companies (name)
  VALUES ('Service role claim regression studio')
  RETURNING id INTO studio_id;

  -- Make this studio the only candidate so the claim is deterministic.
  UPDATE public.companies SET country = COALESCE(country, 'Testland'), city = COALESCE(city, 'Testville'),
      logo_url = COALESCE(logo_url, 'x'), website_url = COALESCE(website_url, 'x')
  WHERE id <> studio_id AND (logo_url IS NULL OR country IS NULL OR city IS NULL OR website_url IS NULL);

  SET LOCAL ROLE service_role;

  SELECT * INTO studio_claim
  FROM public.claim_gamification_task_retry_safe('enrich_studio', owner_id);
  IF studio_claim.category IS DISTINCT FROM 'enrich_studio'
     OR (studio_claim.task ->> 'id')::BIGINT IS DISTINCT FROM studio_id THEN
    RAISE EXCEPTION 'service_role could not claim the studio task: %', studio_claim;
  END IF;

  SELECT * INTO submission
  FROM public.submit_gamification_task_contribution_retry_safe(
    studio_claim.claim_id, owner_id, '{"city":"Paris"}'::JSONB, FALSE, repeat('c', 64)
  );
  IF submission.status IS DISTINCT FROM 'submitted' OR submission.points_awarded <> 5 THEN
    RAISE EXCEPTION 'service_role could not submit the studio task: %', submission;
  END IF;

  RESET ROLE;
  SELECT city INTO saved_city FROM public.companies WHERE id = studio_id;
  IF saved_city IS DISTINCT FROM 'Paris' THEN
    RAISE EXCEPTION 'studio contribution was not saved';
  END IF;

  -- The SECURITY DEFINER functions stay unreachable for other roles.
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.claim_gamification_task('enrich_studio', owner_id);
    RAISE EXCEPTION 'authenticated must not execute claim_gamification_task';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  RESET ROLE;
END;
$$;

ROLLBACK;
