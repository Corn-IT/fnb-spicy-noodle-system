import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Prisma, PrismaClient } from '@prisma/client';
import { isWellFormedPassword, LoginPasswordSchema, MdmCategory, ProductStation, type UserPermissions } from '@fnb/shared';
import { requirePostgresTls } from '../src/common/prisma/postgres-tls';
import { normalizeVietnameseString } from '../src/common/utils/normalized-string.util';
import { generateQrToken } from '../src/common/utils/qr-token.util';
import { hashPassword } from '../src/common/security/password-hash';
import { seedSampleDiscounts } from './seed-discounts';
import { assertDemoSeedAllowed } from './seed-mode';
import {
  adminPermissions,
  adminViewPermissions,
  cashierPermissions,
  defaultOpeningBudgetSeed,
  defaultPaymentAccountsSeed,
  defaultQrSecurityConfigSeed,
  defaultStoreSettingsSeed,
  masterDataSeed,
  productSeed,
  seedEmployees,
  tableNames,
  type SeedEmployeeDef,
  type SeedModifierDef,
} from './seed-data';

type SeedClient = Pick<PrismaClient, '$transaction'>;
type SeedOptions = { demo: true; reset?: 'menu' | 'all' };
const baselineCategories = new Set<MdmCategory>([
  MdmCategory.KITCHEN_STATION, MdmCategory.POSITION, MdmCategory.SPECIALTY, MdmCategory.UNIT,
]);

function resolveAccountPermissions(roleKey: NonNullable<SeedEmployeeDef['account']>['roleKey']): UserPermissions | Record<string, never> {
  if (roleKey === 'SUPERADMIN') return {};
  if (roleKey === 'ADMIN') return adminPermissions;
  if (roleKey === 'ADMIN_VIEW') return adminViewPermissions;
  return cashierPermissions;
}

export async function seedDatabase(prisma: SeedClient, options?: SeedOptions): Promise<void> {
  const demoHashes = new Map<string, string>();
  if (options?.demo) {
    assertDemoSeedAllowed();
    const password = process.env.FNB_SEED_INITIAL_PASSWORD || 'Password@123';
    if (!LoginPasswordSchema.safeParse(password).success || !isWellFormedPassword(password)) {
      throw new Error('FNB_SEED_INITIAL_PASSWORD is invalid for the demo seed.');
    }
    for (const { account } of seedEmployees) {
      if (account) demoHashes.set(account.username, await hashPassword(password));
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(20261202, 26)::text`;
    if (options?.reset === 'menu') await resetDemoMenu(tx);
    if (options?.reset === 'all') await resetDemoOperations(tx);
    const masterDataIds = new Map<string, number>();
    for (const entry of masterDataSeed) {
      if (!options?.demo && !baselineCategories.has(entry.category)) continue;
      const record = await tx.masterData.upsert({
        where: { category_normalizedName: { category: entry.category, normalizedName: entry.normalizedName } },
        update: {},
        create: {
          category: entry.category,
          name: entry.name,
          normalizedName: entry.normalizedName,
          metadata: entry.metadata as Prisma.InputJsonObject,
          isActive: true,
        },
      });
      masterDataIds.set(`${entry.category}:${entry.name}`, record.id);
      masterDataIds.set(`${entry.category}:${entry.normalizedName}`, record.id);
    }

    await tx.masterData.upsert({
      where: {
        category_normalizedName: {
          category: defaultStoreSettingsSeed.category,
          normalizedName: defaultStoreSettingsSeed.normalizedName,
        },
      },
      update: {},
      create: {
        category: defaultStoreSettingsSeed.category,
        name: defaultStoreSettingsSeed.name,
        normalizedName: defaultStoreSettingsSeed.normalizedName,
        metadata: {
          ...defaultStoreSettingsSeed.settings,
          updatedAt: new Date().toISOString(),
        } as Prisma.InputJsonObject,
        isActive: true,
      },
    });

    await tx.masterData.upsert({
      where: {
        category_normalizedName: {
          category: defaultQrSecurityConfigSeed.category,
          normalizedName: defaultQrSecurityConfigSeed.normalizedName,
        },
      },
      update: {},
      create: {
        category: defaultQrSecurityConfigSeed.category,
        name: defaultQrSecurityConfigSeed.name,
        normalizedName: defaultQrSecurityConfigSeed.normalizedName,
        metadata: {
          ...defaultQrSecurityConfigSeed.config,
          updatedAt: new Date().toISOString(),
        } as Prisma.InputJsonObject,
        isActive: true,
      },
    });

    await tx.masterData.upsert({
      where: {
        category_normalizedName: {
          category: defaultOpeningBudgetSeed.category,
          normalizedName: defaultOpeningBudgetSeed.normalizedName,
        },
      },
      update: {},
      create: {
        category: defaultOpeningBudgetSeed.category,
        name: defaultOpeningBudgetSeed.name,
        normalizedName: defaultOpeningBudgetSeed.normalizedName,
        metadata: {
          opening_budget: options?.demo ? defaultOpeningBudgetSeed.openingBudget : '0.00',
        } as Prisma.InputJsonObject,
        isActive: false,
      },
    });

    if (!options?.demo) return;

    for (const employee of seedEmployees) {
      const positionId =
        masterDataIds.get(`${MdmCategory.POSITION}:${employee.position}`) ??
        masterDataIds.get(`${MdmCategory.POSITION}:${normalizeVietnameseString(employee.position)}`);
      const specialtyId =
        masterDataIds.get(`${MdmCategory.SPECIALTY}:${employee.specialty}`) ??
        masterDataIds.get(`${MdmCategory.SPECIALTY}:${normalizeVietnameseString(employee.specialty)}`);
      if (!positionId || !specialtyId) {
        throw new Error(`Missing master data for ${employee.fullName}`);
      }

      const existingEmployee = await tx.employee.findFirst({ where: { fullName: employee.fullName } });
      const employeeRecord = existingEmployee ?? await tx.employee.create({
        data: {
          fullName: employee.fullName,
          shortName: employee.shortName,
          positionId,
          specialtyId,
          ...(employee.phone ? { phone: employee.phone } : {}),
          ...(employee.note ? { note: employee.note } : {}),
        },
      });

      if (employee.account) {
        const permissionsPayload = resolveAccountPermissions(employee.account.roleKey) as Prisma.InputJsonObject;
        await tx.user.createMany({
          data: {
            employeeId: employeeRecord.id,
            username: employee.account.username,
            passwordHash: demoHashes.get(employee.account.username)!,
            isSuperAdmin: employee.account.isSuperAdmin,
            permissions: permissionsPayload,
          },
          skipDuplicates: true,
        });
      }
    }

    for (const name of tableNames) {
      await tx.diningTable.upsert({
        where: { name },
        update: {},
        create: { name, qrToken: generateQrToken() },
      });
    }

    if ('paymentAccount' in tx && tx.paymentAccount) {
      for (const account of defaultPaymentAccountsSeed) {
        await tx.paymentAccount.upsert({
          where: {
            bankCode_accountNo: {
              bankCode: account.bankCode,
              accountNo: account.accountNo,
            },
          },
          update: {
            label: account.label,
            accountName: account.accountName,
            priority: account.priority,
            isActive: account.isActive,
          },
          create: {
            label: account.label,
            bankCode: account.bankCode,
            accountNo: account.accountNo,
            accountName: account.accountName,
            priority: account.priority,
            isActive: account.isActive,
          },
        });
      }
    }

    const productIds = new Map<string, number>();
    for (const product of productSeed) {
      const categoryId = product.categoryName
        ? masterDataIds.get(`${MdmCategory.MENU_CATEGORY}:${product.categoryName}`) ??
          masterDataIds.get(`${MdmCategory.MENU_CATEGORY}:${normalizeVietnameseString(product.categoryName)}`) ??
          null
        : null;
      const existingProduct = await tx.product.findFirst({ where: { name: product.name } });
      const productRecord = existingProduct
        ? await tx.product.update({
            where: { id: existingProduct.id },
            data: {
              subtitle: product.subtitle ?? null,
              categoryId,
              price: product.price,
              station: product.station,
              isAvailable: true,
              isHidden: false,
              sortOrder: product.sortOrder,
            },
          })
        : await tx.product.create({
            data: {
              name: product.name,
              subtitle: product.subtitle ?? null,
              categoryId,
              price: product.price,
              station: product.station,
              sortOrder: product.sortOrder,
            },
          });
      productIds.set(product.name, productRecord.id);

      for (const item of product.comboItems) {
        const childProductId = productIds.get(item.productName);
        if (product.station !== ProductStation.COMBO || !childProductId) {
          throw new Error(`Invalid combo component for ${product.name}`);
        }
        await tx.comboItem.upsert({
          where: {
            parentProductId_childProductId: {
              parentProductId: productRecord.id,
              childProductId,
            },
          },
          update: { quantity: item.quantity },
          create: { parentProductId: productRecord.id, childProductId, quantity: item.quantity },
        });
      }
    }

    for (const product of productSeed) {
      const groups = product.modifierGroups;
      if (!groups || groups.length === 0) continue;
      const productId = productIds.get(product.name);
      if (!productId) throw new Error(`Missing seeded product ${product.name}`);

      for (const [groupIndex, group] of groups.entries()) {
        await upsertModifierGroup(
          tx,
          productId,
          group.name,
          group.isRequired,
          group.maxSelect,
          group.modifiers,
          {
            isAutoSelect: group.isAutoSelect,
            allowSubstitution: group.allowSubstitution,
            allowQuantity: group.allowQuantity,
            sortOrder: groupIndex,
          },
        );
      }
    }
    await seedSampleDiscounts(tx);
  }, { maxWait: 15000, timeout: 120000 });
}

async function upsertModifierGroup(
  tx: Prisma.TransactionClient,
  productId: number,
  name: string,
  isRequired: boolean,
  maxSelect: number,
  modifiers: readonly SeedModifierDef[],
  options?: {
    isAutoSelect?: boolean;
    allowSubstitution?: boolean;
    allowQuantity?: boolean;
    sortOrder?: number;
  },
): Promise<void> {
  const isAutoSelect = options?.isAutoSelect ?? false;
  const allowSubstitution = options?.allowSubstitution ?? false;
  const allowQuantity = options?.allowQuantity ?? false;
  const sortOrder = options?.sortOrder ?? 0;
  const existingGroup = await tx.modifierGroup.findFirst({ where: { productId, name } });
  const group = existingGroup
    ? await tx.modifierGroup.update({
        where: { id: existingGroup.id },
        data: { isRequired, maxSelect, isAutoSelect, allowSubstitution, allowQuantity, sortOrder },
      })
    : await tx.modifierGroup.create({
        data: { productId, name, isRequired, maxSelect, isAutoSelect, allowSubstitution, allowQuantity, sortOrder },
      });

  for (const [modifierIndex, modifier] of modifiers.entries()) {
    const isDefaultChecked = modifier.isDefaultChecked ?? false;
    const defaultSubstituteName = modifier.defaultSubstituteName ?? null;
    const allowedSubstituteNames = Array.isArray(modifier.allowedSubstituteNames)
      ? [...modifier.allowedSubstituteNames]
      : Prisma.DbNull;
    const existingModifier = await tx.modifier.findFirst({ where: { groupId: group.id, name: modifier.name } });
    if (existingModifier) {
      await tx.modifier.update({
        where: { id: existingModifier.id },
        data: {
          extraPrice: modifier.extraPrice,
          isDefaultChecked,
          defaultSubstituteName,
          allowedSubstituteNames,
          sortOrder: modifierIndex,
        },
      });
    } else {
      await tx.modifier.create({
        data: {
          groupId: group.id,
          name: modifier.name,
          extraPrice: modifier.extraPrice,
          isDefaultChecked,
          defaultSubstituteName,
          allowedSubstituteNames,
          sortOrder: modifierIndex,
        },
      });
    }
  }
}

async function resetDemoMenu(tx: Prisma.TransactionClient): Promise<void> {
  await tx.orderItem.deleteMany({});
  await tx.comboItem.deleteMany({});
  await tx.modifier.deleteMany({});
  await tx.modifierGroup.deleteMany({});
  await tx.product.deleteMany({});
  await tx.masterData.deleteMany({ where: { category: MdmCategory.MENU_CATEGORY } });
}

async function resetDemoOperations(tx: Prisma.TransactionClient): Promise<void> {
  await tx.diningTable.updateMany({ data: { status: 'AVAILABLE', activeOrderId: null } });
  await tx.diningTable.deleteMany({ where: { name: { notIn: tableNames } } });
  await tx.pushSubscription.deleteMany({});
  await tx.posDraft.deleteMany({});
  await tx.takeawaySequence.deleteMany({});
  await tx.auditLog.deleteMany({});
  await tx.workSchedule.deleteMany({});
  await tx.salaryAdvance.deleteMany({});
  await tx.errorEvent.deleteMany({});
  await tx.errorIssue.deleteMany({});
  await tx.inventoryImport.deleteMany({});
  await tx.cashDrawerSettlement.deleteMany({});
  await tx.orderItem.deleteMany({});
  await tx.order.deleteMany({});
  await tx.paymentAccount.deleteMany({});
  await tx.discountTarget.deleteMany({});
  await tx.discount.deleteMany({});
  await tx.comboItem.deleteMany({});
  await tx.modifier.deleteMany({});
  await tx.modifierGroup.deleteMany({});
  await tx.product.deleteMany({});
  await tx.user.deleteMany({});
  await tx.employee.deleteMany({});
  await tx.masterData.deleteMany({
    where: {
      NOT: {
        category: 'SYSTEM_CONFIG',
        normalizedName: { in: ['store_settings', 'store_logo', 'store_favicon', 'store_qr_logo'] },
      },
    },
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const demo = args.includes('--demo');
  const resetMenu = args.includes('--reset-menu');
  const resetAll = args.includes('--reset-all');
  if (args.some((arg) => !['--demo', '--reset-menu', '--reset-all'].includes(arg))
      || (resetMenu && resetAll) || ((resetMenu || resetAll) && !demo)) {
    throw new Error('Use seed.ts for defaults, or seed.ts --demo [--reset-menu|--reset-all] on an isolated demo database.');
  }
  const databaseUrl = process.env.FNB_DATABASE_URL ?? process.env.DATABASE_URL;
  const prisma = new PrismaClient({
    datasourceUrl: process.env.NODE_ENV === 'production' ? requirePostgresTls(databaseUrl) : databaseUrl,
  });
  try {
    await seedDatabase(prisma, demo ? { demo, reset: resetAll ? 'all' : resetMenu ? 'menu' : undefined } : undefined);
    console.info(demo ? 'Isolated demo seed completed.' : 'Baseline seed completed.');
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((err) => {
    console.error('Database seed failed.', err);
    process.exitCode = 1;
  });
}
