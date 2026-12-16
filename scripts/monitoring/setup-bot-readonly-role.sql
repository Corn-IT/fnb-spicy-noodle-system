-- Run as the database owner after migrations. The password is passed in the installer environment.
\set ON_ERROR_STOP on
\getenv report_password FNB_BIZ_DB_PASSWORD
BEGIN;
SELECT :'report_password' ~ '^[a-f0-9]{64}$' AS valid_password \gset
\if :valid_password
\else
\echo FNB_BIZ_DB_PASSWORD must contain 32 random bytes encoded as lowercase hex
SELECT 1 / 0;
\endif

SET LOCAL password_encryption = 'scram-sha-256';
SELECT 'CREATE ROLE fnb_bot_ro NOLOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fnb_bot_ro') \gexec
ALTER ROLE fnb_bot_ro WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD :'report_password';
ALTER ROLE fnb_bot_ro SET default_transaction_read_only = on;
ALTER ROLE fnb_bot_ro SET statement_timeout = '3000ms';
ALTER ROLE fnb_bot_ro SET lock_timeout = '1000ms';
SELECT format('GRANT CONNECT ON DATABASE %I TO fnb_bot_ro', current_database()) \gexec
REVOKE ALL ON SCHEMA public FROM fnb_bot_ro;
GRANT USAGE ON SCHEMA public TO fnb_bot_ro;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM fnb_bot_ro;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM fnb_bot_ro;
-- Explicitly revoke column grants from previous installations.
REVOKE SELECT (
  id, employee_id, username, is_super_admin, is_system_account, role_label, permissions, ui_preferences,
  is_active, active_session_id, active_session_ip, active_session_device, active_session_agent,
  active_session_at, last_revoked_notice, created_at
) ON public.users FROM fnb_bot_ro;
REVOKE SELECT (
  id, user_id, session_id, endpoint, user_agent, device_label, created_at, updated_at, last_notified_at
) ON public.push_subscriptions FROM fnb_bot_ro;

CREATE OR REPLACE VIEW public.v_bot_lookup AS
SELECT id, name FROM public.master_data
WHERE category IN ('POSITION', 'SPECIALTY', 'MENU_CATEGORY');

CREATE OR REPLACE VIEW public.v_bot_ai_settings AS
SELECT jsonb_strip_nulls(jsonb_build_object(
  'enabled', metadata->'aiAssistant'->'enabled',
  'localEnabled', metadata->'aiAssistant'->'localEnabled',
  'geminiEnabled', metadata->'aiAssistant'->'geminiEnabled',
  'syncToTelegramBot', metadata->'aiAssistant'->'syncToTelegramBot'
)) AS ai_cfg
FROM public.master_data
WHERE category = 'SYSTEM_CONFIG' AND normalized_name = 'store_settings';

GRANT SELECT ON public.v_bot_lookup, public.v_bot_ai_settings TO fnb_bot_ro;
GRANT SELECT (id, employee_id, username, role_label, is_active, is_system_account, active_session_ip, active_session_device, active_session_at)
ON public.users TO fnb_bot_ro;
GRANT SELECT (id, full_name, short_name, position_id, specialty_id, is_deleted, phone, bank_name, bank_account_no, start_date)
ON public.employees TO fnb_bot_ro;
GRANT SELECT (id, name, status, active_order_id) ON public.dining_tables TO fnb_bot_ro;
GRANT SELECT (id, name, category_id, price, station, is_available, sort_order) ON public.products TO fnb_bot_ro;
GRANT SELECT (
  id, order_code, order_type, order_source, table_seat_state, table_released_at, provisional_printed_at,
  status, payment_method, subtotal_amount, discount_amount,
  total_amount, cash_amount, transfer_amount, void_reason, note, takeaway_number, table_id, cashier_id,
  created_at, paid_at, pending_payment_edit
) ON public.orders TO fnb_bot_ro;
GRANT SELECT (id, order_id, product_id, quantity, unit_price, kitchen_status, item_note, batch_no, created_at)
ON public.order_items TO fnb_bot_ro;
GRANT SELECT (submitted_at) ON public.pos_drafts TO fnb_bot_ro;
GRANT SELECT (id, code, name, value_type, value, used_count, usage_limit, is_archived, is_active)
ON public.discounts TO fnb_bot_ro;
GRANT SELECT (item_name_snapshot, unit_name, quantity, total_cost, is_deleted, import_date)
ON public.inventory_imports TO fnb_bot_ro;
GRANT SELECT (id, module, action, summary, ip_address, device_label, actor_full_name, actor_username, created_at)
ON public.audit_logs TO fnb_bot_ro;
COMMIT;
