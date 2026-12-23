-- Drop the `studios` view that kept the previous website working while companies replaced studios
-- (20261223100000). Apply only once the website reading `companies` is deployed: migrations run
-- before the website in the pipeline, and a website older than that release stops working here.
--
-- Rollback: CREATE VIEW public.studios WITH (security_invoker = true) AS
--   SELECT * FROM public.companies; and restore the grants from 20261223100000.

-- No CASCADE: a view or SQL function still depending on it aborts the migration.
DROP VIEW public.studios;

NOTIFY pgrst, 'reload schema';
