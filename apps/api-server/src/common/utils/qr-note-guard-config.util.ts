import {
  DEFAULT_STORE_SETTINGS,
  QrNoteGuardSettingsSchema,
  cloneDefaultQrNoteGuardSettings,
  type QrNoteGuardSettings,
} from '@fnb/shared';
import { z } from 'zod';

const GroupJoinWindowMinutesSchema = z.number().int().min(0).max(60);

export interface StoreQrRuntimeConfig {
  noteGuard: QrNoteGuardSettings;
  groupJoinWindowMinutes: number;
}

type MasterDataReader = {
  masterData?: {
    findUnique?: (args: {
      where: {
        category_normalizedName: {
          category: string;
          normalizedName: string;
        };
      };
      select?: { metadata?: boolean; isActive?: boolean };
    }) => Promise<{ metadata?: unknown; isActive?: boolean } | null>;
  };
};

function defaultQrRuntimeConfig(): StoreQrRuntimeConfig {
  return {
    noteGuard: cloneDefaultQrNoteGuardSettings(),
    groupJoinWindowMinutes: DEFAULT_STORE_SETTINGS.qr.groupJoinWindowMinutes,
  };
}

/**
 * Loads `qr.noteGuard` and `qr.groupJoinWindowMinutes` from `SYSTEM_CONFIG / store_settings`
 * outside of row-locked transactions, falling back cleanly to defaults when unconfigured or under mocks.
 */
export async function resolveStoreQrRuntimeConfig(
  client: unknown,
): Promise<StoreQrRuntimeConfig> {
  const db = client as MasterDataReader | null | undefined;
  if (typeof db?.masterData?.findUnique !== 'function') {
    return defaultQrRuntimeConfig();
  }
  try {
    const row = await db.masterData.findUnique({
      where: {
        category_normalizedName: {
          category: 'SYSTEM_CONFIG',
          normalizedName: 'store_settings',
        },
      },
      select: { metadata: true, isActive: true },
    });
    if (!row || row.isActive === false || !row.metadata || typeof row.metadata !== 'object' || Array.isArray(row.metadata)) {
      return defaultQrRuntimeConfig();
    }
    const qrField = (row.metadata as { qr?: unknown }).qr;
    if (!qrField || typeof qrField !== 'object' || Array.isArray(qrField)) {
      return defaultQrRuntimeConfig();
    }
    const rawGuard = (qrField as { noteGuard?: unknown }).noteGuard;
    const parsedGuard = QrNoteGuardSettingsSchema.safeParse(rawGuard);
    const rawWindow = (qrField as { groupJoinWindowMinutes?: unknown }).groupJoinWindowMinutes;
    const parsedWindow = GroupJoinWindowMinutesSchema.safeParse(rawWindow);
    return {
      noteGuard: parsedGuard.success ? parsedGuard.data : cloneDefaultQrNoteGuardSettings(),
      groupJoinWindowMinutes: parsedWindow.success
        ? parsedWindow.data
        : DEFAULT_STORE_SETTINGS.qr.groupJoinWindowMinutes,
    };
  } catch {
    return defaultQrRuntimeConfig();
  }
}

/**
 * Loads `qr.noteGuard` configuration from `SYSTEM_CONFIG / store_settings` outside of row-locked transactions,
 * falling back cleanly to defaults when unconfigured or running under minimal Prisma unit-test mocks.
 */
export async function resolveStoreQrNoteGuardConfig(
  client: unknown,
): Promise<QrNoteGuardSettings> {
  const runtime = await resolveStoreQrRuntimeConfig(client);
  return runtime.noteGuard;
}
