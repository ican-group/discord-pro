-- bridgebot-kb-api's read-only login (spec 064). Run by the kb-api-db-init service in docker-compose.yml:
--   psql -v ON_ERROR_STOP=1 -v pw="$KB_API_DB_PASSWORD" -f kb-api-db-init.sql
-- Idempotent. Grants only what bridgebot-kb-api reads (same as its sql/read_only_role.sql). Tables BridgeBot hasn't
-- created yet are granted by BridgeBot itself at startup (init_paradedb), so the start order doesn't matter.
SELECT format('CREATE ROLE bridgebot_kb_api LOGIN CONNECTION LIMIT 20')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'bridgebot_kb_api') \gexec
ALTER ROLE bridgebot_kb_api PASSWORD :'pw';
ALTER ROLE bridgebot_kb_api SET default_transaction_read_only = on;
ALTER ROLE bridgebot_kb_api SET statement_timeout = '5s';
ALTER ROLE bridgebot_kb_api SET idle_in_transaction_session_timeout = '10s';
SELECT format('GRANT CONNECT ON DATABASE %I TO bridgebot_kb_api', current_database()) \gexec
GRANT USAGE ON SCHEMA public TO bridgebot_kb_api;
SELECT 'GRANT USAGE ON SCHEMA paradedb TO bridgebot_kb_api'
WHERE EXISTS (SELECT FROM pg_namespace WHERE nspname = 'paradedb') \gexec
SELECT format('GRANT SELECT ON public.%I TO bridgebot_kb_api', t)
FROM unnest(ARRAY['knowledge_sources_index', 'knowledge_chunks', 'kb_api_keys']) AS t
WHERE to_regclass('public.' || t) IS NOT NULL \gexec
