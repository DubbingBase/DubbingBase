-- Permissive search over DubbingBase's own names (voice actors and characters).
--
-- The previous lookups used `ILIKE %text%` on one column at a time, so they missed accents ("jose" for
-- "José"), punctuation ("spider man" for "Spider-Man"), a full name spread over two columns
-- ("Hayden Christensen") or typed in the other order, and any typo. The two search functions below fold
-- case, accents and punctuation, accept a row when the name is trigram-similar to the query (pg_trgm, GIN-indexed: this covers
-- substrings, reversed word order and typos), then rank the candidates, preferring those where each word is
-- within a small Levenshtein distance of a name word (fuzzystrmatch: 1 edit from 4 letters, 2 from 8), and rank exact > prefix > contains > Levenshtein > trigram only.
--
-- Additive only: no existing table, column, row or policy changes; the previous website keeps working.
-- Rollback: DROP FUNCTION public.search_voice_actors(text, integer),
-- public.search_characters(text, integer); DROP INDEX voice_actors_search_trgm_idx, characters_search_trgm_idx;
-- DROP FUNCTION public.voice_actor_search_text(text, text), public.character_search_text(text, jsonb),
-- public.search_words_match(text, text[], boolean), public.search_fold(text). The pg_trgm and fuzzystrmatch
-- extensions are harmless to leave installed.

CREATE EXTENSION IF NOT EXISTS "pg_trgm" WITH SCHEMA "public";
CREATE EXTENSION IF NOT EXISTS "fuzzystrmatch" WITH SCHEMA "public";

-- The four helpers below are pure and index-backing: every object they use is schema-qualified (or in
-- pg_catalog) and they carry no `SET search_path`, which would stop them being inlined and make each call
-- several times slower.
--
-- Lower case, accent-free, letters and digits separated by single spaces. `unaccent(regdictionary, text)` is
-- immutable (the one-argument form is not), which lets the result back an index.
CREATE FUNCTION public.search_fold(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT btrim(regexp_replace(
    lower(public.unaccent('public.unaccent'::regdictionary, p_text)),
    '[^[:alnum:]]+', ' ', 'g'
  ));
$$;

-- True when every word is inside the folded text (p_fuzzy = false), or, with p_fuzzy, is inside it or within
-- a small Levenshtein distance of one of its words: no typo for 1-3 letters, one for 4-7, two from 8.
CREATE FUNCTION public.search_words_match(p_text text, p_words text[], p_fuzzy boolean)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM unnest(p_words) AS w(word)
    WHERE p_text NOT LIKE '%' || w.word || '%'
      AND NOT (
        p_fuzzy
        AND length(w.word) >= 4
        AND EXISTS (
          SELECT 1 FROM unnest(string_to_array(p_text, ' ')) AS t(token)
          WHERE public.levenshtein_less_equal(
            left(t.token, 40), left(w.word, 40), CASE WHEN length(w.word) >= 8 THEN 2 ELSE 1 END
          ) <= CASE WHEN length(w.word) >= 8 THEN 2 ELSE 1 END
        )
      )
  );
$$;

CREATE FUNCTION public.voice_actor_search_text(p_firstname text, p_lastname text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT public.search_fold(concat_ws(' ', p_firstname, p_lastname));
$$;

-- The default name plus every localized label, so a character is found under any of its names.
CREATE FUNCTION public.character_search_text(p_name text, p_labels jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT public.search_fold(concat_ws(
    ' ',
    p_name,
    (SELECT string_agg(label.value, ' ') FROM jsonb_each_text(p_labels) AS label)
  ));
$$;

CREATE INDEX voice_actors_search_trgm_idx
  ON public.voice_actors
  USING gin (public.voice_actor_search_text(firstname, lastname) public.gin_trgm_ops);

CREATE INDEX characters_search_trgm_idx
  ON public.characters
  USING gin (public.character_search_text(name, localized_names) public.gin_trgm_ops);

-- Loads the pg_trgm library, so the `pg_trgm.*` setting in the functions below is a known parameter.
SELECT public.similarity('a', 'b');

-- Voice actors matching the text, best first. Never more than 100 rows. The folded name is computed once per
-- candidate (MATERIALIZED): recomputing it in every ranking expression made a broad query several times slower.
CREATE FUNCTION public.search_voice_actors(p_query text, p_limit integer DEFAULT 20)
RETURNS SETOF public.voice_actors
LANGUAGE sql
STABLE
SET search_path = public
SET pg_trgm.word_similarity_threshold = '0.5'
AS $$
  WITH q AS (
    SELECT folded, string_to_array(folded, ' ') AS words
    FROM (SELECT public.search_fold(p_query) AS folded) AS f
    WHERE f.folded <> ''
  ),
  candidates AS MATERIALIZED (
    SELECT va.id, va.lastname, va.firstname,
      public.voice_actor_search_text(va.firstname, va.lastname) AS folded
    FROM public.voice_actors AS va
    CROSS JOIN q
    WHERE q.folded <% public.voice_actor_search_text(va.firstname, va.lastname)
  ),
  ranked AS (
    SELECT
      c.id, c.lastname, c.firstname,
      CASE
        WHEN c.folded = q.folded THEN 0
        WHEN NOT EXISTS (
          SELECT 1 FROM unnest(q.words) AS w(word) WHERE c.folded !~ ('(^| )' || w.word)
        ) THEN 1
        WHEN public.search_words_match(c.folded, q.words, false) THEN 2
        WHEN public.search_words_match(c.folded, q.words, true) THEN 3
        ELSE 4
      END AS tier,
      word_similarity(q.folded, c.folded) AS similarity
    FROM candidates AS c
    CROSS JOIN q
    ORDER BY 4, 5 DESC, c.lastname, c.firstname, c.id
    LIMIT least(greatest(coalesce(p_limit, 20), 1), 100)
  )
  SELECT va.*
  FROM ranked AS r
  JOIN public.voice_actors AS va ON va.id = r.id
  ORDER BY r.tier, r.similarity DESC, va.lastname, va.firstname, va.id;
$$;

-- Characters matching the text under their default name or any label, best first, with the number of
-- titles (games, films, shows) they appear in. Never more than 100 rows.
CREATE FUNCTION public.search_characters(p_query text, p_limit integer DEFAULT 20)
RETURNS TABLE (id uuid, name text, localized_names jsonb, role_count bigint)
LANGUAGE sql
STABLE
SET search_path = public
SET pg_trgm.word_similarity_threshold = '0.5'
AS $$
  WITH q AS (
    SELECT folded, string_to_array(folded, ' ') AS words
    FROM (SELECT public.search_fold(p_query) AS folded) AS f
    WHERE f.folded <> ''
  ),
  candidates AS MATERIALIZED (
    SELECT c.id, c.name, c.localized_names,
      public.character_search_text(c.name, c.localized_names) AS folded
    FROM public.characters AS c
    CROSS JOIN q
    WHERE q.folded <% public.character_search_text(c.name, c.localized_names)
  ),
  ranked AS (
    SELECT
      c.id, c.name, c.localized_names,
      CASE
        WHEN c.folded = q.folded THEN 0
        WHEN NOT EXISTS (
          SELECT 1 FROM unnest(q.words) AS w(word) WHERE c.folded !~ ('(^| )' || w.word)
        ) THEN 1
        WHEN public.search_words_match(c.folded, q.words, false) THEN 2
        WHEN public.search_words_match(c.folded, q.words, true) THEN 3
        ELSE 4
      END AS tier,
      word_similarity(q.folded, c.folded) AS similarity
    FROM candidates AS c
    CROSS JOIN q
    ORDER BY 4, 5 DESC, c.name, c.id
    LIMIT least(greatest(coalesce(p_limit, 20), 1), 100)
  )
  SELECT
    r.id,
    r.name,
    r.localized_names,
    (
      (SELECT count(*) FROM public.game_characters AS gc WHERE gc.character_id = r.id)
      + (SELECT count(*) FROM public.movie_characters AS mc WHERE mc.character_id = r.id)
      + (SELECT count(*) FROM public.show_characters AS sc WHERE sc.character_id = r.id)
    ) AS role_count
  FROM ranked AS r
  ORDER BY r.tier, r.similarity DESC, r.name, r.id;
$$;

-- Only the server (service role) searches; the helpers stay callable because index maintenance uses them.
REVOKE ALL ON FUNCTION public.search_voice_actors(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.search_characters(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_voice_actors(text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.search_characters(text, integer) TO service_role;
