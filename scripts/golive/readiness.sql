-- Go-Live Readiness Report (READ-ONLY)
-- Runs immediately after reset to verify clean state and flag pre-opening risks.

\echo '=========================================================================='
\echo 'READINESS 1. XAC NHAN BANG VAN HANH & LOG DA VE 0'
\echo '=========================================================================='
SELECT table_name, row_count,
  CASE WHEN row_count = 0 THEN 'OK' ELSE 'FAIL_NOT_EMPTY' END AS status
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
  UNION ALL SELECT 'dining_tables (non-AVAILABLE)', COUNT(*)::bigint, 14 FROM dining_tables WHERE status <> 'AVAILABLE' OR active_order_id IS NOT NULL
  UNION ALL SELECT 'discounts (used_count <> 0 or archived)', COUNT(*)::bigint, 15 FROM discounts WHERE used_count <> 0 OR is_archived = TRUE
) t
ORDER BY sort_ord;

\echo ''
\echo '=========================================================================='
\echo 'READINESS 2. NHAN SU & TAI KHOAN GIU LAI + TRANG THAI MFA / SESSION'
\echo '=========================================================================='
SELECT
  e.id AS employee_id,
  e.full_name,
  COALESCE(sp.name, '(Khong co chuyen mon)') AS specialty,
  u.username,
  COALESCE(u.is_super_admin, FALSE) AS is_super_admin,
  u.is_active,
  (u.mfa_secret_encrypted IS NOT NULL) AS mfa_enabled,
  (u.active_session_id IS NULL) AS session_cleared,
  u.role_label,
  CASE
    WHEN u.id IS NULL THEN 'NO_LOGIN_ACCOUNT'
    WHEN u.is_active = FALSE THEN 'WARN_INACTIVE_ACCOUNT'
    WHEN u.mfa_secret_encrypted IS NULL THEN 'WARN_MFA_NOT_ENABLED'
    WHEN u.active_session_id IS NOT NULL THEN 'FAIL_SESSION_NOT_CLEARED'
    ELSE 'OK'
  END AS readiness_flag
FROM employees e
LEFT JOIN users u ON u.employee_id = e.id
LEFT JOIN master_data sp ON sp.id = e.specialty_id
ORDER BY COALESCE(u.is_super_admin, FALSE) DESC, e.id ASC;

\echo ''
\echo '=========================================================================='
\echo 'READINESS 3. RA SOAT MA GIAM GIA CON LAI (CANH BAO MA TEST UAT)'
\echo '=========================================================================='
SELECT
  id,
  code,
  name,
  value_type,
  value,
  scope,
  is_active,
  starts_at,
  ends_at,
  used_count,
  CASE
    WHEN is_active = TRUE AND value_type = 'PERCENT' AND value >= 50 THEN 'WARN_CHECK_UAT_CODE_HIGH_PERCENT'
    WHEN is_active = TRUE AND ends_at IS NOT NULL AND ends_at < NOW() THEN 'WARN_EXPIRED_STILL_ACTIVE'
    WHEN is_active = TRUE THEN 'ACTIVE'
    ELSE 'INACTIVE'
  END AS readiness_flag
FROM discounts
ORDER BY is_active DESC, id ASC;

\echo ''
\echo '=========================================================================='
\echo 'READINESS 4. RA SOAT TAI KHOAN THANH TOAN VIETQR'
\echo '=========================================================================='
SELECT
  id,
  priority,
  label,
  bank_code,
  account_no,
  account_name,
  is_active,
  daily_limit,
  monthly_limit,
  yearly_limit
FROM payment_accounts
ORDER BY is_active DESC, priority ASC, id ASC;

\echo ''
\echo '=========================================================================='
\echo 'READINESS 5. RA SOAT BAN VAT LY, MA QR & THUC DON (HET HANG / TAM AN / GIA 0)'
\echo '=========================================================================='
SELECT
  (SELECT COUNT(*) FROM dining_tables) AS total_dining_tables,
  (SELECT COUNT(*) FROM dining_tables WHERE qr_token IS NOT NULL AND qr_token <> '') AS tables_with_qr_token,
  (SELECT COUNT(*) FROM products WHERE sort_order >= 0) AS total_real_menu_products,
  (SELECT COUNT(*) FROM products WHERE sort_order >= 0 AND is_hidden = FALSE AND is_available = TRUE) AS active_visible_products,
  (SELECT COUNT(*) FROM products WHERE sort_order >= 0 AND is_hidden = FALSE AND is_available = FALSE) AS unavailable_visible_products,
  (SELECT COUNT(*) FROM products WHERE sort_order >= 0 AND is_hidden = TRUE) AS temporarily_hidden_real_products,
  (SELECT COUNT(*) FROM products WHERE sort_order >= 0 AND price = 0) AS zero_price_real_products,
  (SELECT COUNT(*) FROM products WHERE sort_order < 0) AS remaining_historical_ghost_products;

SELECT
  id,
  name,
  station,
  price,
  is_available,
  is_hidden,
  sort_order,
  CASE
    WHEN sort_order < 0 THEN 'HISTORICAL_GHOST_REFERENCED_BY_COMBO'
    WHEN is_hidden = TRUE THEN 'TEMPORARILY_HIDDEN_REAL_ITEM'
    WHEN is_available = FALSE AND price = 0 THEN 'OUT_OF_STOCK_AND_ZERO_PRICE'
    WHEN is_available = FALSE THEN 'OUT_OF_STOCK'
    WHEN price = 0 THEN 'ZERO_PRICE'
    ELSE 'OK'
  END AS readiness_flag
FROM products
WHERE (sort_order >= 0 AND (is_available = FALSE OR is_hidden = TRUE OR price = 0))
   OR sort_order < 0
ORDER BY (sort_order < 0) DESC, is_hidden DESC, sort_order ASC, id ASC;

SELECT
  p.id AS product_id,
  p.name AS product_name,
  mg.name AS modifier_group,
  m.id AS modifier_id,
  m.name AS modifier_name,
  m.extra_price,
  m.is_available
FROM modifiers m
JOIN modifier_groups mg ON mg.id = m.group_id
JOIN products p ON p.id = mg.product_id
WHERE p.sort_order >= 0
  AND m.is_available = FALSE
ORDER BY p.sort_order ASC, mg.sort_order ASC, m.sort_order ASC;

\echo ''
\echo '=========================================================================='
\echo 'READINESS 6. CAU HINH CUA HANG, QUY MO CA & BAO MAT QR'
\echo '=========================================================================='
SELECT
  category,
  normalized_name,
  name,
  is_active,
  metadata
FROM master_data
WHERE (
  category = 'SYSTEM_CONFIG'
  AND normalized_name IN (
    'store_settings',
    'qr_security_config',
    'takeaway_qr_config',
    'payroll_config'
  )
)
OR (
  category = 'UNIT'
  AND normalized_name = '__internal_cashflow_default_opening_budget__'
)
ORDER BY category ASC, normalized_name ASC;
