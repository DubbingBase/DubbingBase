-- Cap writes made through the public credit sync/PATCH API per bearer token. One row per token is
-- retained; the hour bucket rolls over atomically on the next write.
CREATE TABLE private.api_token_credit_quota (
  token_id UUID NOT NULL REFERENCES public.api_tokens(id) ON DELETE CASCADE,
  hour_start TIMESTAMPTZ NOT NULL,
  write_count INTEGER NOT NULL CHECK (write_count BETWEEN 0 AND 25),
  PRIMARY KEY (token_id)
);

REVOKE ALL ON private.api_token_credit_quota FROM PUBLIC, anon, authenticated;

-- The four-argument overload is used by v1 sync/PATCH. Calling the existing function first keeps
-- its validation and all credit writes in one transaction; a quota failure rolls the whole call back.
CREATE OR REPLACE FUNCTION public.api_mutate_credits(
  p_user_id UUID,
  p_token_id UUID,
  p_operation TEXT,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_results JSONB;
  v_admin BOOLEAN;
  v_hour_start TIMESTAMPTZ;
  v_write_count INTEGER;
BEGIN
  -- Serialize writers for this token before choosing their hour, including across UTC rollover.
  SELECT owner.raw_app_meta_data ->> 'role' = 'admin' INTO v_admin
  FROM public.api_tokens AS token
  JOIN auth.users AS owner ON owner.id = token.user_id
  WHERE token.id = p_token_id AND token.user_id = p_user_id
  FOR UPDATE OF token;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid credit quota token' USING ERRCODE = '42501';
  END IF;
  IF v_admin THEN
    RETURN public.api_mutate_credits(p_user_id, p_operation, p_items);
  END IF;
  v_hour_start := pg_catalog.date_trunc('hour', pg_catalog.clock_timestamp(), 'UTC');
  v_results := public.api_mutate_credits(p_user_id, p_operation, p_items);
  -- A concurrent sync that found the same new credit returns created=false and is free. Updates,
  -- including explicitly requested rank placements, count once per credit.
  SELECT count(*)::INTEGER INTO v_write_count
  FROM pg_catalog.jsonb_array_elements(v_results) WITH ORDINALITY AS result(value, position)
  JOIN pg_catalog.jsonb_array_elements(p_items) WITH ORDINALITY AS item(value, position)
    ON item.position = result.position
  WHERE COALESCE((result.value ->> 'created')::BOOLEAN, FALSE) OR item.value ? 'work_id' OR item.value ? 'cast_rank';

  IF v_write_count > 25 THEN
    RAISE EXCEPTION 'Hourly credit write quota exceeded' USING ERRCODE = 'PT429';
  END IF;

  IF v_write_count > 0 THEN
    INSERT INTO private.api_token_credit_quota (token_id, hour_start, write_count)
    VALUES (p_token_id, v_hour_start, v_write_count)
    ON CONFLICT (token_id) DO UPDATE
      SET hour_start = EXCLUDED.hour_start,
          write_count = CASE
            WHEN EXCLUDED.hour_start <> private.api_token_credit_quota.hour_start
              THEN EXCLUDED.write_count
            ELSE private.api_token_credit_quota.write_count + EXCLUDED.write_count
          END
      WHERE EXCLUDED.hour_start <> private.api_token_credit_quota.hour_start
         OR private.api_token_credit_quota.write_count + EXCLUDED.write_count <= 25;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Hourly credit write quota exceeded' USING ERRCODE = 'PT429';
    END IF;
  END IF;
  RETURN v_results;
END;
$function$;

REVOKE ALL ON FUNCTION public.api_mutate_credits(UUID, UUID, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_mutate_credits(UUID, UUID, TEXT, JSONB) TO service_role;
