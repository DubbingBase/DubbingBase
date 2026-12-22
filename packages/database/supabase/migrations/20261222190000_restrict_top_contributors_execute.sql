-- get_top_contributors is SECURITY DEFINER and returns auth.users metadata, so only the server may call it.
-- PUBLIC must be revoked too: anon and authenticated inherit EXECUTE from it.
REVOKE ALL ON FUNCTION public.get_top_contributors(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_top_contributors(integer) TO service_role;

NOTIFY pgrst, 'reload schema';
