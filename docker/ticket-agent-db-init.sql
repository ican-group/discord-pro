-- The Zendesk ticket agent's database login (spec 066). Run by the ticket-agent-db-init service in docker-compose.yml:
--   psql -v ON_ERROR_STOP=1 -v pw="$TICKET_AGENT_DB_PASSWORD" -f ticket-agent-db-init.sql
-- Idempotent. The agent reads the two knowledge tables and kb_api_keys (to check each workspace's key; it holds only
-- key hashes) and writes its saved runs in a schema of its own. Tables BridgeBot hasn't created yet are granted by
-- BridgeBot itself at startup (init_paradedb), so the start order doesn't matter. Nothing else is granted.
SELECT format('CREATE ROLE bridgebot_ticket_agent LOGIN CONNECTION LIMIT 10')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'bridgebot_ticket_agent') \gexec
ALTER ROLE bridgebot_ticket_agent PASSWORD :'pw';
ALTER ROLE bridgebot_ticket_agent SET statement_timeout = '15s';
ALTER ROLE bridgebot_ticket_agent SET idle_in_transaction_session_timeout = '10s';
-- Its saved runs (ticket_agent_runs, created by the agent) land in its own schema, which no other login can read.
CREATE SCHEMA IF NOT EXISTS ticket_agent AUTHORIZATION bridgebot_ticket_agent;
REVOKE ALL ON SCHEMA ticket_agent FROM PUBLIC;
ALTER ROLE bridgebot_ticket_agent SET search_path = ticket_agent, public;
SELECT format('GRANT CONNECT ON DATABASE %I TO bridgebot_ticket_agent', current_database()) \gexec
GRANT USAGE ON SCHEMA public TO bridgebot_ticket_agent;
SELECT format('GRANT USAGE ON SCHEMA %I TO bridgebot_ticket_agent', s)
FROM unnest(ARRAY['paradedb', 'pdb']) AS s
WHERE EXISTS (SELECT FROM pg_namespace WHERE nspname = s) \gexec
SELECT format('GRANT SELECT ON public.%I TO bridgebot_ticket_agent', t)
FROM unnest(ARRAY['knowledge_sources_index', 'knowledge_chunks', 'kb_api_keys']) AS t
WHERE to_regclass('public.' || t) IS NOT NULL \gexec
