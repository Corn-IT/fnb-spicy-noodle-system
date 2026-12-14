-- Go-Live Reset Dry-Run / Preview (READ-ONLY)
-- Displays exact counts and lists of records to be wiped, reset, or preserved.

\echo '=========================================================================='
\echo '1. BANG VAN HANH & LOG SE BI XOA SACH (13 bang)'
\echo '=========================================================================='
SELECT table_name, row_count
FROM (
  SELECT 'orders' AS table_name, COUNT(*)::bigint AS row_count, 1 AS sort_ord FROM orders
  UNION ALL SELECT 'order_items', COUNT(*)::bigint, 2 FROM order_items
  UNION ALL SELECT 'pos_drafts', COUNT(*)::bigint, 3 FROM pos_drafts
  UNION ALL SELECT 'cash_drawer_grants', COUNT(*)::bigint, 4 FROM cash_drawer_grants
  UNION ALL SELECT 'split_payment_quotes', COUNT(*)::bigint, 5 FROM split_payment_quotes
  UNION ALL SELECT 'takeaway_sequences', COUNT(*)::bigint, 6 FROM takeaway_sequences
  UNION ALL SELECT 'inventory_imports', COUNT(*)::bigint, 7 FROM inventory_imports
  UNION ALL SELECT 'cash_drawer_settlements', COUNT(*)::bigint, 8 FROM cash_drawer_settlements
  UNION ALL SELECT 'work_schedules', COUNT(*)::bigint, 9 FROM work_schedules
  UNION ALL SELECT 'audit_logs', COUNT(*)::bigint, 10 FROM audit_logs
  UNION ALL SELECT 'error_issues', COUNT(*)::bigint, 11 FROM error_issues
  UNION ALL SELECT 'error_events', COUNT(*)::bigint, 12 FROM error_events
  UNION ALL SELECT 'push_subscriptions', COUNT(*)::bigint, 13 FROM push_subscriptions
) t
ORDER BY sort_ord;

\echo ''
\echo '=========================================================================='
\echo '2. NHAN SU & TAI KHOAN SE DUOC GIU LAI (Super Admin + Quan ly & Thu ngan dang hoat dong)'
\echo '=========================================================================='
SELECT
  e.id AS employee_id,
  e.full_name,
  COALESCE(sp.name, '(Khong co chuyen mon)') AS specialty,
  e.is_deleted,
  u.id AS user_id,
  u.username,
  COALESCE(u.is_super_admin, FALSE) AS is_super_admin,
  u.is_active,
  u.role_label
FROM employees e
LEFT JOIN users u ON u.employee_id = e.id
LEFT JOIN master_data sp ON sp.id = e.specialty_id
WHERE COALESCE(u.is_super_admin, FALSE) = TRUE
   OR (
     e.is_deleted = FALSE
     AND sp.category = 'SPECIALTY'
     AND sp.normalized_name IN ('quan ly', 'thu ngan')
   )
ORDER BY COALESCE(u.is_super_admin, FALSE) DESC, e.id ASC;

\echo ''
\echo '=========================================================================='
\echo '3. NHAN SU & TAI KHOAN SE BI XOA VINH VIEN'
\echo '=========================================================================='
SELECT
  e.id AS employee_id,
  e.full_name,
  COALESCE(sp.name, '(Khong co chuyen mon)') AS specialty,
  e.is_deleted,
  u.id AS user_id,
  u.username,
  u.is_active,
  u.role_label
FROM employees e
LEFT JOIN users u ON u.employee_id = e.id
LEFT JOIN master_data sp ON sp.id = e.specialty_id
WHERE NOT (
  COALESCE(u.is_super_admin, FALSE) = TRUE
  OR (
    e.is_deleted = FALSE
    AND sp.category = 'SPECIALTY'
    AND sp.normalized_name IN ('quan ly', 'thu ngan')
  )
)
ORDER BY e.id ASC;

\echo ''
\echo '=========================================================================='
\echo '4. SYSTEM_CONFIG (LUONG KY / LUONG NHAN SU BI XOA / AVATAR BI XOA)'
\echo '=========================================================================='
WITH kept_employees AS (
  SELECT e.id
  FROM employees e
  LEFT JOIN users u ON u.employee_id = e.id
  LEFT JOIN master_data sp ON sp.id = e.specialty_id
  WHERE COALESCE(u.is_super_admin, FALSE) = TRUE
     OR (
       e.is_deleted = FALSE
       AND sp.category = 'SPECIALTY'
       AND sp.normalized_name IN ('quan ly', 'thu ngan')
     )
)
SELECT md.id, md.normalized_name, md.name
FROM master_data md
WHERE md.category = 'SYSTEM_CONFIG'
  AND (
    md.normalized_name LIKE 'payroll_period_%'
    OR (
      md.normalized_name LIKE 'payroll_emp_profile_%'
      AND NOT EXISTS (
        SELECT 1 FROM kept_employees ke
        WHERE md.normalized_name = 'payroll_emp_profile_' || ke.id::text
      )
    )
    OR (
      md.normalized_name LIKE 'user avatar %'
      AND NOT EXISTS (
        SELECT 1 FROM kept_employees ke
        WHERE md.normalized_name = 'user avatar ' || ke.id::text
      )
    )
  )
ORDER BY md.normalized_name;

\echo ''
\echo '=========================================================================='
\echo '5. MON AN DA XOA LICH SU (sort_order < 0) SE BI DON & CANH BAO COMBO THAT'
\echo '=========================================================================='
SELECT
  p.id,
  p.name,
  p.station,
  p.sort_order,
  CASE
    WHEN EXISTS (
      SELECT 1
      FROM combo_items ci
      JOIN products parent_p ON parent_p.id = ci.parent_product_id
      WHERE ci.child_product_id = p.id
        AND parent_p.sort_order >= 0
    )
    THEN 'PRESERVE_REFERENCED_BY_REAL_COMBO'
    ELSE 'WILL_DELETE'
  END AS action
FROM products p
WHERE p.sort_order < 0
ORDER BY p.id ASC;

\echo ''
\echo '=========================================================================='
\echo '6. MA GIAM GIA (XOA LUU TRU, RESET used_count, CHUYEN NGUOI TAO)'
\echo '=========================================================================='
WITH kept_users AS (
  SELECT u.id
  FROM users u
  JOIN employees e ON e.id = u.employee_id
  LEFT JOIN master_data sp ON sp.id = e.specialty_id
  WHERE u.is_super_admin = TRUE
     OR (
       e.is_deleted = FALSE
       AND sp.category = 'SPECIALTY'
       AND sp.normalized_name IN ('quan ly', 'thu ngan')
     )
)
SELECT
  d.id,
  d.code,
  d.name,
  d.is_archived,
  d.used_count,
  d.created_by,
  CASE
    WHEN d.is_archived = TRUE THEN 'DELETE_ARCHIVED'
    WHEN d.used_count > 0 AND d.created_by NOT IN (SELECT id FROM kept_users) THEN 'RESET_COUNT_AND_REASSIGN_CREATOR'
    WHEN d.used_count > 0 THEN 'RESET_USED_COUNT_TO_0'
    WHEN d.created_by NOT IN (SELECT id FROM kept_users) THEN 'REASSIGN_CREATOR_TO_SUPERADMIN'
    ELSE 'KEEP_UNCHANGED'
  END AS action
FROM discounts d
WHERE d.is_archived = TRUE
   OR d.used_count <> 0
   OR d.created_by NOT IN (SELECT id FROM kept_users)
ORDER BY d.id ASC;

\echo ''
\echo '=========================================================================='
\echo '7. BAN VAT LY CAN RESET VE AVAILABLE (GIU NGUYEN qr_token & qr_revision)'
\echo '=========================================================================='
SELECT id, name, status, active_order_id, qr_revision
FROM dining_tables
WHERE status <> 'AVAILABLE' OR active_order_id IS NOT NULL
ORDER BY id ASC;

\echo ''
\echo '=========================================================================='
\echo '8. TONG QUAN DU LIEU CHINH SE DUOC GIU LAI (BAO GOM TOAN BO QR & THUC DON)'
\echo '=========================================================================='
SELECT 'dining_tables (with valid qr_token)' AS item, COUNT(*)::bigint AS total FROM dining_tables WHERE qr_token IS NOT NULL AND qr_token <> ''
UNION ALL SELECT 'products (sort_order >= 0, active/tam-an)', COUNT(*)::bigint FROM products WHERE sort_order >= 0
UNION ALL SELECT 'combo_items (on real combos)', COUNT(*)::bigint FROM combo_items ci JOIN products p ON p.id = ci.parent_product_id WHERE p.sort_order >= 0
UNION ALL SELECT 'modifier_groups (on real menu)', COUNT(*)::bigint FROM modifier_groups mg JOIN products p ON p.id = mg.product_id WHERE p.sort_order >= 0
UNION ALL SELECT 'modifiers (on real menu)', COUNT(*)::bigint FROM modifiers m JOIN modifier_groups mg ON mg.id = m.group_id JOIN products p ON p.id = mg.product_id WHERE p.sort_order >= 0
UNION ALL SELECT 'discounts (is_archived = FALSE)', COUNT(*)::bigint FROM discounts WHERE is_archived = FALSE
UNION ALL SELECT 'payment_accounts', COUNT(*)::bigint FROM payment_accounts;

SELECT category, COUNT(*)::bigint AS total
FROM master_data
GROUP BY category
ORDER BY category ASC;
