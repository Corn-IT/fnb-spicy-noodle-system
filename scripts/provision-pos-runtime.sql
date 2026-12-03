\set ON_ERROR_STOP on
\getenv runtime_password FNB_RUNTIME_DB_PASSWORD
BEGIN;
SELECT length(:'runtime_password') >= 24 AS valid_password \gset
\if :valid_password
\else
\echo FNB_RUNTIME_DB_PASSWORD must contain at least 24 characters
SELECT 1 / 0;
\endif

SELECT 'CREATE ROLE fnb_runtime NOLOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fnb_runtime') \gexec
ALTER ROLE fnb_runtime WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD :'runtime_password';

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM fnb_runtime;
GRANT USAGE ON SCHEMA public TO fnb_runtime;
SELECT format('GRANT CONNECT ON DATABASE %I TO fnb_runtime', current_database()) \gexec
SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO fnb_runtime', schemaname, tablename)
FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('_prisma_migrations', 'audit_logs') \gexec
REVOKE ALL ON TABLE public._prisma_migrations FROM fnb_runtime;
REVOKE ALL ON TABLE public.audit_logs FROM fnb_runtime;
GRANT SELECT, INSERT ON TABLE public.audit_logs TO fnb_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO fnb_runtime;
COMMIT;
