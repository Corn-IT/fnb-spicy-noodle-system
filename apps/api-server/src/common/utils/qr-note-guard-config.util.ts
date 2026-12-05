import {
  QrNoteGuardSettingsSchema,
  cloneDefaultQrNoteGuardSettings,
  type QrNoteGuardSettings,
} from '@fnb/shared';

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

/**
 * Loads `qr.noteGuard` configuration from `SYSTEM_CONFIG / store_settings` outside of row-locked transactions,
 * falling back cleanly to defaults when unconfigured or running under minimal Prisma unit-test mocks.
 */
export async function resolveStoreQrNoteGuardConfig(
  client: unknown,
): Promise<QrNoteGuardSettings> {
  const db = client as MasterDataReader | null | undefined;
  if (typeof db?.masterData?.findUnique !== 'function') {
    return cloneDefaultQrNoteGuardSettings();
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
      return cloneDefaultQrNoteGuardSettings();
    }
    const qrField = (row.metadata as { qr?: unknown }).qr;
    if (!qrField || typeof qrField !== 'object' || Array.isArray(qrField)) {
      return cloneDefaultQrNoteGuardSettings();
    }
    const rawGuard = (qrField as { noteGuard?: unknown }).noteGuard;
    const parsed = QrNoteGuardSettingsSchema.safeParse(rawGuard);
    return parsed.success ? parsed.data : cloneDefaultQrNoteGuardSettings();
  } catch {
    return cloneDefaultQrNoteGuardSettings();
  }
}
