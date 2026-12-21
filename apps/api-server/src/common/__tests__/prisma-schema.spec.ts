import { CashDrawerDriverSchema } from '@fnb/shared';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const prismaDirectory = resolve(import.meta.dirname, '../../../prisma');
const schema = readFileSync(resolve(prismaDirectory, 'schema.prisma'), 'utf8');
const migration = readFileSync(resolve(prismaDirectory, 'migrations/20261107000000_init_schema_and_constraints/migration.sql'), 'utf8');
const inventoryCashflowMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261108000000_inventory_cashflow_config_and_settlement_lock/migration.sql'),
  'utf8',
);
const discountsMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261115134905_add_discounts/migration.sql'),
  'utf8',
);
const posDraftsMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261126000000_add_pos_drafts_and_takeaway_sequence/migration.sql'),
  'utf8',
);
const takeawayFormatMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261127064542_add_order_takeaway_label_format/migration.sql'),
  'utf8',
);
const allowedSubstitutesMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261127074741_add_modifier_allowed_substitutes/migration.sql'),
  'utf8',
);
const allowQuantityMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261205221000_add_modifier_group_allow_quantity/migration.sql'),
  'utf8',
);
const modifierSortOrderMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261206124500_add_modifier_sort_order_and_group_guards/migration.sql'),
  'utf8',
);
const tableTurnoverMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261206200000_add_table_turnover_seat_state/migration.sql'),
  'utf8',
);
const productHiddenSortMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261209223000_add_product_is_hidden_and_normalize_sort_order/migration.sql'),
  'utf8',
);
const localBridgeCashDrawerMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261214160500_allow_local_bridge_cash_drawer_grant/migration.sql'),
  'utf8',
);
const systemErrorTrackingMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261214212000_add_system_error_tracking/migration.sql'),
  'utf8',
);
const takeawayPickupMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261217000000_add_takeaway_pickup_and_invoice_sort_index/migration.sql'),
  'utf8',
);
const qrSubmissionIdMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261218000000_add_order_item_client_submission_id/migration.sql'),
  'utf8',
);
const tableHoldMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261219000000_add_dine_in_table_hold/migration.sql'),
  'utf8',
);
const salaryAdvancesMigration = readFileSync(
  resolve(prismaDirectory, 'migrations/20261221233000_add_salary_advances/migration.sql'),
  'utf8',
);

describe('Prisma schema and initial migration', () => {
  it('should define all physical models including split payment quotes', () => {
    const tableNames = [
      'master_data', 'employees', 'users', 'dining_tables', 'products', 'combo_items',
      'modifier_groups', 'modifiers', 'payment_accounts', 'orders', 'cash_drawer_grants', 'split_payment_quotes', 'pos_drafts', 'takeaway_sequences', 'discounts', 'discount_targets',
      'order_items', 'inventory_imports', 'cash_drawer_settlements', 'work_schedules', 'salary_advances', 'audit_logs',
      'push_subscriptions', 'error_issues', 'error_events',
    ];

    expect([...schema.matchAll(/@@map\("([a-z_]+)"\)/g)].map((match) => match[1])).toEqual(tableNames);
    expect([...schema.matchAll(/^model\s+/gm)]).toHaveLength(tableNames.length);
    expect(posDraftsMigration).toContain('CREATE TABLE "pos_drafts"');
    expect(posDraftsMigration).toContain('CREATE TABLE "takeaway_sequences"');
    expect(takeawayFormatMigration).toContain('chk_order_takeaway_label_format');
    expect(allowedSubstitutesMigration).toContain('allowed_substitute_names');
    expect(allowQuantityMigration).toContain('allow_quantity');
    expect(allowQuantityMigration).toContain('chk_modifier_group_allow_quantity');
    expect(modifierSortOrderMigration).toContain('sort_order');
    expect(modifierSortOrderMigration).toContain('chk_modifier_group_substitution_requires_auto');
    expect(modifierSortOrderMigration).toContain('idx_modifier_groups_product_sort');
    expect(modifierSortOrderMigration).toContain('idx_modifiers_group_sort');
    expect(schema).toContain('tableSeatState');
    expect(schema).toContain('tableReleasedAt');
    expect(schema).toContain('provisionalPrintedAt');
    expect(tableTurnoverMigration).toContain('DROP INDEX IF EXISTS "idx_one_active_order_per_table"');
    expect(tableTurnoverMigration).toContain('chk_order_table_seat_state');
    expect(tableTurnoverMigration).toContain('idx_one_seated_order_per_table');
    expect(tableTurnoverMigration).toContain('idx_one_queued_order_per_table');
    expect(tableTurnoverMigration).toContain('idx_orders_counter_settling');
    expect(schema).toContain('isHidden');
    expect(productHiddenSortMigration).toContain('is_hidden');
    expect(productHiddenSortMigration).toContain('chk_products_hidden_unavailable');
    expect(productHiddenSortMigration).toContain('idx_products_visibility_sort');
    expect(productHiddenSortMigration).toContain('ROW_NUMBER() OVER (ORDER BY "sort_order" ASC, "id" ASC)');
    expect(schema).toContain('clientSubmissionId');
    expect(qrSubmissionIdMigration).toContain('client_submission_id');
    expect(qrSubmissionIdMigration).toContain('idx_order_items_client_submission');
    expect(schema).toContain('tableHoldStatus');
    expect(schema).toContain('tableHoldReleasedAt');
    expect(tableHoldMigration).toContain('chk_order_table_hold');
    expect(tableHoldMigration).toContain('idx_one_holding_order_per_table');
  });

  it('should keep every monetary column as Decimal(12, 2)', () => {
    const monetaryFields = [
      'price', 'extraPrice', 'cashAmount', 'transferAmount', 'subtotalAmount', 'discountAmount',
      'totalAmount', 'unitPrice', 'value', 'maxDiscountAmount', 'minOrderAmount',
      'totalCost', 'openingBudget', 'totalCashSales', 'totalTransferSales', 'totalCashImports',
      'expectedCashInDrawer', 'actualCountedCash', 'discrepancyAmount',
      'dailyLimit', 'monthlyLimit', 'yearlyLimit', 'amount',
    ];

    for (const field of monetaryFields) {
      const fieldDefinition = schema.split('\n').find((line) => new RegExp(`\\b${field}\\s+Decimal\\??\\b`).test(line));
      expect(fieldDefinition).toContain('@db.Decimal(12, 2)');
    }

    expect(schema.split('\n').filter((line) => /\bunitPrice\s+Decimal\b/.test(line))).toHaveLength(2);
    expect(schema).toMatch(/quantity\s+Decimal\s+@db\.Decimal\(10, 2\)/);
  });

  it('should enforce the required business constraints and indexes in SQL', () => {
    for (const identifier of [
      'chk_order_type_target', 'chk_order_payment_amounts', 'chk_combo_no_self_ref',
      'uq_mdm_category_normalized', 'uq_schedule_cell', 'idx_one_active_order_per_table',
      'idx_orders_created_status', 'idx_order_items_order_kitchen', 'idx_imports_date_mdm',
      'idx_settlements_date', 'chk_import_total_cost_matches', 'chk_settlement_status_amounts',
      'chk_settlement_note_required',
    ]) {
      expect(migration).toContain(identifier);
    }
    expect(migration).toContain('"payment_method" IS NOT NULL');
  });

  it('should prevent duplicate shift settlements and index cash import queries', () => {
    expect(inventoryCashflowMigration).toContain('uq_settlement_date_shift');
    expect(inventoryCashflowMigration).toContain('idx_imports_created_payment');
    expect(inventoryCashflowMigration).not.toContain('CREATE TABLE');
  });

  it('should enforce discount integrity constraints and indexes in SQL', () => {
    for (const identifier of [
      'chk_order_discount_amounts',
      'chk_discount_value',
      'chk_discount_usage',
      'chk_discount_target_one',
      'idx_orders_discount_id',
    ]) {
      expect(discountsMigration).toContain(identifier);
    }
  });

  it('should allow every CashDrawerDriverSchema value in chk_cash_drawer_grants_driver', () => {
    expect(localBridgeCashDrawerMigration).toContain('DROP CONSTRAINT IF EXISTS "chk_cash_drawer_grants_driver"');
    expect(localBridgeCashDrawerMigration).toContain('ADD CONSTRAINT "chk_cash_drawer_grants_driver"');
    for (const driver of CashDrawerDriverSchema.options) {
      expect(localBridgeCashDrawerMigration).toContain(`'${driver}'`);
    }
  });

  it('should define system error tracking tables, indexes, and check constraints', () => {
    expect(systemErrorTrackingMigration).toContain('CREATE TABLE "error_issues"');
    expect(systemErrorTrackingMigration).toContain('CREATE TABLE "error_events"');
    expect(systemErrorTrackingMigration).toContain('chk_error_issues_source');
    expect(systemErrorTrackingMigration).toContain('chk_error_issues_severity');
    expect(systemErrorTrackingMigration).toContain('chk_error_issues_status');
    expect(systemErrorTrackingMigration).toContain('chk_error_events_actor_type');
    expect(systemErrorTrackingMigration).toContain('idx_error_issues_status_last_seen');
    expect(systemErrorTrackingMigration).toContain('idx_error_events_request_id');
  });

  it('should define takeaway pickup state and invoice paidAt sort index constraints (Story 23)', () => {
    expect(schema).toContain('takeawayPickupStatus');
    expect(schema).toContain('handedOverAt');
    expect(schema).toContain('handedOverBy');
    expect(schema).toContain('idx_orders_status_paid_at');
    expect(takeawayPickupMigration).toContain('takeaway_pickup_status');
    expect(takeawayPickupMigration).toContain('chk_order_takeaway_pickup_status');
    expect(takeawayPickupMigration).toContain('idx_orders_takeaway_waiting_pickup');
    expect(takeawayPickupMigration).toContain('idx_orders_status_paid_at');
  });

  it('should define salary_advances table, monetary amount, constraints, and indexes', () => {
    expect(salaryAdvancesMigration).toContain('CREATE TABLE "salary_advances"');
    expect(salaryAdvancesMigration).toContain('"amount" DECIMAL(12,2) NOT NULL');
    expect(salaryAdvancesMigration).toContain('chk_salary_advances_amount');
    expect(salaryAdvancesMigration).toContain('chk_salary_advances_payment_method');
    expect(salaryAdvancesMigration).toContain('idx_salary_advances_emp_date');
    expect(salaryAdvancesMigration).toContain('idx_salary_advances_date_active');
  });
});
