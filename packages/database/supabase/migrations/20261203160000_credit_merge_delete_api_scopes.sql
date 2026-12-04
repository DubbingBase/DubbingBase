-- Existing tokens retain their scopes. Merging duplicate credits and deleting a credit remove credits,
-- so both must be granted explicitly.
ALTER TABLE public.api_tokens DROP CONSTRAINT api_tokens_scopes_check;

ALTER TABLE public.api_tokens ADD CONSTRAINT api_tokens_scopes_check CHECK (
  cardinality(scopes) > 0
  AND scopes <@ ARRAY[
    'voice-actors:read', 'voice-actors:create', 'voice-actors:update', 'voice-actors:merge',
    'credits:read', 'credits:create', 'credits:update', 'credits:merge', 'credits:delete',
    'characters:read', 'characters:create', 'characters:update'
  ]::text[]
);
