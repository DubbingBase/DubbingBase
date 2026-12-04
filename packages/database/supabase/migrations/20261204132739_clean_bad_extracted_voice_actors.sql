-- One-time cleanup of voice actors the credit extraction created from table cells that were not a
-- person: placeholders ("null", "Inconnu", "不明", "?"), a character or role written where the name
-- goes ("Batman / Batman", "de marabouts / voix"), cells cut at the wrong place ("7723 / Proyecto",
-- "/ Minus"), and a character copied into both name fields. The extraction now rejects these
-- (sanitizeExtractedCredit); this removes the ones already imported, and decodes the HTML entities
-- left in names ("Aur&eacute;lia").
--
-- Only untouched automatic imports are deleted: every credit of the voice actor must be a
-- never-reviewed suggestion with no creator, and the voice actor must have no enrichment (TMDB or
-- Wikidata id, bio, picture) and no subscription, user link or crew role. Anything a person edited,
-- reviewed or linked is left in place. Re-running the migration finds nothing more to do.

CREATE FUNCTION pg_temp.decode_html_entities(input text) RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  result text := input;
  entity text[];
  code integer;
  decoded text;
BEGIN
  FOR entity IN
    SELECT m FROM regexp_matches(input, '&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]*);', 'g') AS m
  LOOP
    decoded := NULL;
    IF entity[1] ~* '^#x' THEN
      code := ('x' || lpad(substr(entity[1], 3), 8, '0'))::bit(32)::integer;
    ELSIF entity[1] ~ '^#' THEN
      code := substr(entity[1], 2)::integer;
    ELSE
      code := NULL;
      decoded := CASE entity[1]
        WHEN 'amp' THEN '&' WHEN 'nbsp' THEN ' ' WHEN 'quot' THEN '"' WHEN 'apos' THEN ''''
        WHEN 'agrave' THEN 'à' WHEN 'aacute' THEN 'á' WHEN 'acirc' THEN 'â' WHEN 'atilde' THEN 'ã'
        WHEN 'auml' THEN 'ä' WHEN 'aring' THEN 'å' WHEN 'aelig' THEN 'æ' WHEN 'ccedil' THEN 'ç'
        WHEN 'egrave' THEN 'è' WHEN 'eacute' THEN 'é' WHEN 'ecirc' THEN 'ê' WHEN 'euml' THEN 'ë'
        WHEN 'igrave' THEN 'ì' WHEN 'iacute' THEN 'í' WHEN 'icirc' THEN 'î' WHEN 'iuml' THEN 'ï'
        WHEN 'ntilde' THEN 'ñ' WHEN 'ograve' THEN 'ò' WHEN 'oacute' THEN 'ó' WHEN 'ocirc' THEN 'ô'
        WHEN 'otilde' THEN 'õ' WHEN 'ouml' THEN 'ö' WHEN 'oslash' THEN 'ø' WHEN 'ugrave' THEN 'ù'
        WHEN 'uacute' THEN 'ú' WHEN 'ucirc' THEN 'û' WHEN 'uuml' THEN 'ü' WHEN 'yacute' THEN 'ý'
        WHEN 'Agrave' THEN 'À' WHEN 'Aacute' THEN 'Á' WHEN 'Acirc' THEN 'Â' WHEN 'Atilde' THEN 'Ã'
        WHEN 'Auml' THEN 'Ä' WHEN 'Aring' THEN 'Å' WHEN 'AElig' THEN 'Æ' WHEN 'Ccedil' THEN 'Ç'
        WHEN 'Egrave' THEN 'È' WHEN 'Eacute' THEN 'É' WHEN 'Ecirc' THEN 'Ê' WHEN 'Euml' THEN 'Ë'
        WHEN 'Igrave' THEN 'Ì' WHEN 'Iacute' THEN 'Í' WHEN 'Icirc' THEN 'Î' WHEN 'Iuml' THEN 'Ï'
        WHEN 'Ntilde' THEN 'Ñ' WHEN 'Ograve' THEN 'Ò' WHEN 'Oacute' THEN 'Ó' WHEN 'Ocirc' THEN 'Ô'
        WHEN 'Otilde' THEN 'Õ' WHEN 'Ouml' THEN 'Ö' WHEN 'Oslash' THEN 'Ø' WHEN 'Ugrave' THEN 'Ù'
        WHEN 'Uacute' THEN 'Ú' WHEN 'Ucirc' THEN 'Û' WHEN 'Uuml' THEN 'Ü' WHEN 'Yacute' THEN 'Ý'
        WHEN 'szlig' THEN 'ß'
        ELSE NULL
      END;
    END IF;
    -- Only Latin letters (up to U+024F): a name that decodes to another script is a damaged cell.
    IF code IS NOT NULL AND code BETWEEN 1 AND 591 THEN
      decoded := chr(code);
    END IF;
    IF decoded IS NOT NULL THEN
      result := replace(result, '&' || entity[1] || ';', decoded);
    END IF;
  END LOOP;
  RETURN result;
END;
$$;

-- 1. Names with HTML entities. When the decoded name already belongs to a voice actor, that voice
-- actor is the real one: move the credits over (except one it already has) and let step 3 delete
-- the leftover. Otherwise decode the name in place. The unique firstname/lastname index would
-- refuse a duplicate.
UPDATE public.work AS w
SET voice_actor_id = real.id
FROM public.voice_actors AS v
JOIN public.voice_actors AS real
  ON real.id <> v.id
 AND real.firstname = pg_temp.decode_html_entities(v.firstname)
 AND real.lastname = pg_temp.decode_html_entities(v.lastname)
WHERE w.voice_actor_id = v.id
  AND (v.firstname ~ '&#?[A-Za-z0-9]+;' OR v.lastname ~ '&#?[A-Za-z0-9]+;')
  AND NOT EXISTS (
    SELECT 1
    FROM public.work AS existing
    WHERE existing.dubbing_project_id = w.dubbing_project_id
      AND existing.actor_id IS NOT DISTINCT FROM w.actor_id
      AND existing.voice_actor_id = real.id
  );

UPDATE public.voice_actors AS v
SET firstname = pg_temp.decode_html_entities(v.firstname),
    lastname = pg_temp.decode_html_entities(v.lastname)
WHERE (v.firstname ~ '&#?[A-Za-z0-9]+;' OR v.lastname ~ '&#?[A-Za-z0-9]+;')
  AND (
    pg_temp.decode_html_entities(v.firstname) <> v.firstname
    OR pg_temp.decode_html_entities(v.lastname) <> v.lastname
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.voice_actors AS other
    WHERE other.id <> v.id
      AND other.firstname = pg_temp.decode_html_entities(v.firstname)
      AND other.lastname = pg_temp.decode_html_entities(v.lastname)
  );

-- 2. Voice actors that are not a person, matched the way sanitizeExtractedCredit rejects them (a name
-- whose entity could not be decoded keeps its "&" and is one of them).
CREATE TEMP TABLE junk_voice_actors ON COMMIT DROP AS
WITH name_parts AS (
  SELECT v.id, v.firstname, v.lastname, part
  FROM public.voice_actors AS v
  CROSS JOIN LATERAL (VALUES (v.firstname), (v.lastname)) AS p(part)
),
bad_name AS (
  SELECT DISTINCT id
  FROM name_parts
  WHERE btrim(part) = ''
     OR btrim(part) ~ '^[[:punct:][:space:]]*$'
     OR lower(btrim(part)) IN (
       'null', 'undefined', 'unknown', 'inconnu', 'inconnue', 'n/a', 'n a', 'na', 'none', 'aucun',
       'uncredited', 'anonymous', 'anonyme', 'tba', 'tbd', 'unbekannt', 'desconocido',
       'desconocida', 'desconhecido', 'sconosciuto', 'onbekend', 'nieznany', 'неизвестно', '不明',
       '未知'
     )
     OR part ~ '[0-9/\\()\[\]{}|<>=*_;:,@#&]'
     OR part LIKE '%...%'
     OR part LIKE '%…%'
     OR part ~* '(^|\s)(voix|voice|voz|stimme)(\s|$)'
     OR char_length(part) > 40
     OR array_length(regexp_split_to_array(btrim(part), '\s+'), 1) > 5
),
character_copied AS (
  -- The same text in both name fields that is also every credit's character.
  SELECT v.id
  FROM public.voice_actors AS v
  WHERE lower(btrim(v.firstname)) = lower(btrim(v.lastname))
    AND EXISTS (SELECT 1 FROM public.work AS w WHERE w.voice_actor_id = v.id)
    AND NOT EXISTS (
      SELECT 1
      FROM public.work AS w
      WHERE w.voice_actor_id = v.id
        AND lower(btrim(coalesce(w.performance, ''))) <> lower(btrim(v.firstname))
    )
),
candidate AS (
  SELECT id FROM bad_name
  UNION
  SELECT id FROM character_copied
)
SELECT v.id
FROM public.voice_actors AS v
JOIN candidate AS c ON c.id = v.id
WHERE v.tmdb_id IS NULL
  AND v.wikidata_id IS NULL
  AND v.bio IS NULL
  AND v.profile_picture IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.user_voice_actor_links AS l WHERE l.voice_actor_id = v.id)
  AND NOT EXISTS (SELECT 1 FROM public.voice_actor_subscriptions AS s WHERE s.voice_actor_id = v.id)
  AND NOT EXISTS (SELECT 1 FROM public.dubbing_project_crew AS crew WHERE crew.person_id = v.id)
  AND NOT EXISTS (
    SELECT 1
    FROM public.work AS w
    WHERE w.voice_actor_id = v.id
      AND NOT (w.created_by IS NULL AND w.status = 'suggestion' AND w.reviewed_status = 'waiting')
  );

-- 3. Delete them with their credits.
DELETE FROM public.work WHERE voice_actor_id IN (SELECT id FROM junk_voice_actors);
DELETE FROM public.voice_actors WHERE id IN (SELECT id FROM junk_voice_actors);
