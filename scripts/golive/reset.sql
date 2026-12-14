-- Go-Live Atomic Reset Script
-- Executes inside a single transaction with explicit lock timeout and safety guards.

BEGIN;

SET LOCAL lock_timeout = '15s';

-- 1. Materialize kept employees & users
CREATE TEMP TABLE _golive_kept_employees ON COMMIT DROP AS
SELECT DISTINCT e.id
FROM employees e
LEFT JOIN users u ON u.employee_id = e.id
LEFT JOIN master_data sp ON sp.id = e.specialty_id
WHERE COALESCE(u.is_super_admin, FALSE) = TRUE
   OR (
     e.is_deleted = FALSE
     AND sp.category = 'SPECIALTY'
     AND sp.normalized_name IN ('quan ly', 'thu ngan')
   );

CREATE TEMP TABLE _golive_kept_users ON COMMIT DROP AS
SELECT u.id, u.is_super_admin, u.is_active
FROM users u
WHERE u.employee_id IN (SELECT id FROM _golive_kept_employees);

-- 2. Safety guards: never wipe all users or lose Super Admin; resolve fallback creator for discounts
DO $$
DECLARE
  v_total_users BIGINT;
  v_total_super_admins BIGINT;
  v_kept_active_users BIGINT;
  v_kept_super_admins BIGINT;
  v_fallback_user_id INT;
BEGIN
  SELECT COUNT(*) INTO v_total_users FROM users;
  SELECT COUNT(*) INTO v_total_super_admins FROM users WHERE is_super_admin = TRUE;
  SELECT COUNT(*) INTO v_kept_active_users FROM _golive_kept_users WHERE is_active = TRUE;
  SELECT COUNT(*) INTO v_kept_super_admins FROM _golive_kept_users WHERE is_super_admin = TRUE;

  IF v_total_users > 0 AND v_kept_active_users = 0 THEN
    RAISE EXCEPTION 'Go-Live safety abort: no active user would remain after filtering.';
  END IF;

  IF v_total_super_admins > 0 AND v_kept_super_admins = 0 THEN
    RAISE EXCEPTION 'Go-Live safety abort: no Super Admin would remain after filtering.';
  END IF;

  SELECT id
  INTO v_fallback_user_id
  FROM _golive_kept_users
  ORDER BY is_super_admin DESC, is_active DESC, id ASC
  LIMIT 1;

  IF v_fallback_user_id IS NOT NULL THEN
    UPDATE discounts
    SET created_by = v_fallback_user_id
    WHERE created_by NOT IN (SELECT id FROM _golive_kept_users);
  END IF;
END $$;

-- 3. Reset physical dining tables to AVAILABLE (preserve qr_token & qr_revision)
UPDATE dining_tables
SET status = 'AVAILABLE',
    active_order_id = NULL
WHERE status <> 'AVAILABLE'
   OR active_order_id IS NOT NULL;

-- 4. Wipe operational, transaction, schedule & log tables in FK-safe order
DELETE FROM cash_drawer_grants;
DELETE FROM split_payment_quotes;
DELETE FROM pos_drafts;
DELETE FROM order_items;
UPDATE orders
SET merged_into_order_id = NULL
WHERE merged_into_order_id IS NOT NULL;
DELETE FROM orders;
DELETE FROM takeaway_sequences;
DELETE FROM inventory_imports;
DELETE FROM cash_drawer_settlements;
DELETE FROM work_schedules;
DELETE FROM audit_logs;
DELETE FROM error_events;
DELETE FROM error_issues;
DELETE FROM push_subscriptions;

-- 5. Clean archived discounts and reset usage counters
DELETE FROM discounts
WHERE is_archived = TRUE;

UPDATE discounts
SET used_count = 0
WHERE used_count <> 0;

-- 6. Clean deleted-historical product ghosts (sort_order < 0) safely;
--    preserve ALL real menu items (sort_order >= 0, including is_hidden = TRUE)
--    and any child item still referenced by a real combo.
DELETE FROM combo_items
WHERE parent_product_id IN (
  SELECT id FROM products WHERE sort_order < 0
);

DELETE FROM products
WHERE sort_order < 0
  AND id NOT IN (
    SELECT ci.child_product_id
    FROM combo_items ci
    JOIN products parent_p ON parent_p.id = ci.parent_product_id
    WHERE parent_p.sort_order >= 0
  );

-- 7. Remove non-kept users and employees, then clear active sessions on kept users
DELETE FROM users
WHERE id NOT IN (SELECT id FROM _golive_kept_users);

DELETE FROM employees
WHERE id NOT IN (SELECT id FROM _golive_kept_employees);

UPDATE users
SET active_session_id = NULL,
    active_session_ip = NULL,
    active_session_device = NULL,
    active_session_agent = NULL,
    active_session_at = NULL,
    active_session_activity_at = NULL,
    active_session_mfa_verified = FALSE,
    active_session_recovery_expires_at = NULL,
    mfa_pending_secret_encrypted = NULL,
    mfa_pending_session_id = NULL,
    mfa_pending_expires_at = NULL,
    mfa_failed_attempts = 0,
    mfa_attempt_window_at = NULL,
    last_revoked_notice = NULL;

-- 8. Clean operational payroll period overrides & orphaned employee payroll/avatar records in SYSTEM_CONFIG
DELETE FROM master_data
WHERE category = 'SYSTEM_CONFIG'
  AND (
    normalized_name LIKE 'payroll_period_%'
    OR (
      normalized_name LIKE 'payroll_emp_profile_%'
      AND NOT EXISTS (
        SELECT 1 FROM employees e
        WHERE master_data.normalized_name = 'payroll_emp_profile_' || e.id::text
      )
    )
    OR (
      normalized_name LIKE 'user avatar %'
      AND NOT EXISTS (
        SELECT 1 FROM employees e
        WHERE master_data.normalized_name = 'user avatar ' || e.id::text
      )
    )
  );

-- 9. Reset serial sequences for wiped operational tables to 1
DO $$
DECLARE
  v_table TEXT;
  v_seq TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'orders',
    'order_items',
    'inventory_imports',
    'cash_drawer_settlements',
    'work_schedules',
    'audit_logs',
    'push_subscriptions'
  ]
  LOOP
    v_seq := pg_get_serial_sequence(v_table, 'id');
    IF v_seq IS NOT NULL THEN
      PERFORM setval(v_seq, 1, false);
    END IF;
  END LOOP;
END $$;

COMMIT;
