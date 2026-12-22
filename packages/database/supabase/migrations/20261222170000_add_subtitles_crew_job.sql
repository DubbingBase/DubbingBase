-- Crew job catalog: add "Sous-titres", which French dubbing cartons credit and the catalog lacked.
-- As for the other catalog jobs, the id is fixed (the API, the editors and the site's translated
-- labels identify a job by id). Fail loudly if the id or the name is held by a different job.
INSERT INTO public.jobs (id, name)
VALUES (13, 'Sous-titres')
ON CONFLICT DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.jobs WHERE id = 13 AND name = 'Sous-titres') THEN
    RAISE EXCEPTION 'Crew job id 13 is not available for "Sous-titres"';
  END IF;
END;
$$;

-- Keep the identity sequence ahead of the explicit id.
SELECT pg_catalog.setval(
  pg_catalog.pg_get_serial_sequence('public.jobs', 'id'),
  (SELECT MAX(id) FROM public.jobs)
);
