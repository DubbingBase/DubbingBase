-- pgmq.read selects the next rows with `ORDER BY msg_id LIMIT n FOR UPDATE SKIP LOCKED`.
-- The row lock sits between the sort and the limit, so the sort cannot be bounded to the
-- first n rows: with a large ready backlog every pop sorts the whole backlog. At the
-- project's ~2 MB default work_mem that sort spilled to disk (a past backlog wrote ~132 GB
-- of temp files through pop_media_queue_message). Give the pop functions enough sort
-- memory to stay in RAM. The setting is scoped to these two functions, takes effect
-- immediately without a restart, and is reverted with
-- `ALTER FUNCTION ... RESET work_mem`.
ALTER FUNCTION public.pop_media_queue_message(text, integer) SET work_mem = '16MB';
ALTER FUNCTION public.pop_media_queue_batch(text, integer, integer) SET work_mem = '16MB';
