-- Contribution tasks could not be claimed or submitted for studios.
--
-- 20261015124627_controlled_studio_writes.sql revoked every write privilege on
-- public.studios from service_role (studio writes now go through
-- controlled_save_studio and trusted-editor policies). The task functions below
-- were written before that change and run as SECURITY INVOKER, so under the
-- service_role the website uses they fail on studios:
--   * claim_gamification_task locks the candidate with SELECT ... FOR UPDATE,
--   * submit_gamification_task_contribution locks and UPDATEs the studio row.
-- The API therefore answered 500 "Unable to load a task" whenever the random
-- category was a studio (always with the studio filter, about half the time with
-- "any"). Voice-actor tasks were unaffected because service_role keeps UPDATE on
-- public.voice_actors.
--
-- Run the two functions as their owner instead of widening service_role on
-- studios. Their ACLs are unchanged (EXECUTE for service_role only, revoked from
-- PUBLIC, anon and authenticated), they already pin search_path to '' and take
-- the acting user as an argument, so no new caller can reach them. The studio
-- audit trigger still skips these writes (auth.uid() is NULL for service_role)
-- and the submission function records its own audit_logs row, as before.
--
-- Rollback: ALTER FUNCTION ... SECURITY INVOKER on both functions (studio tasks
-- fail again for service_role until studios privileges are granted another way).
ALTER FUNCTION public.claim_gamification_task(TEXT, UUID) SECURITY DEFINER;
ALTER FUNCTION public.submit_gamification_task_contribution(UUID, UUID, JSONB, BOOLEAN)
  SECURITY DEFINER;
