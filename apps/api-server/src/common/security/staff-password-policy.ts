import { UnprocessableEntityException } from '@nestjs/common';
import { DEFAULT_STORE_SETTINGS, ErrorCodes, NewPasswordSchema } from '@fnb/shared';
import { dictionary } from '@zxcvbn-ts/language-common';
import type { PrismaClient } from '@prisma/client';
import { hashPassword } from './password-hash';

const commonPasswords = new Set(dictionary['passwords-common'].map((value) => value.normalize('NFC').toLowerCase()));
const applicationTerms = ['POS', 'FNB', 'POS Mì Cay', 'Mì Cay', 'Super Admin', 'Admin', 'Mật khẩu', 'password'];

function contextForm(value: string): string {
  return value.normalize('NFKD').toLowerCase().replace(/đ/g, 'd')
    .replace(/[^\p{L}\p{N}]/gu, '').replace(/^\p{N}+|\p{N}+$/gu, '');
}

export async function hashNewPassword(
  prisma: Pick<PrismaClient, 'masterData'>,
  password: string,
  field: 'password' | 'newPassword' | 'account.password',
  accountTerms: readonly string[],
): Promise<string> {
  const parsed = NewPasswordSchema.safeParse(password);
  const rejectPassword = (message: string): never => {
    throw new UnprocessableEntityException({
      code: ErrorCodes.VALIDATION_FAILED,
      message,
      details: { fieldErrors: { [field]: [message] } },
    });
  };
  if (!parsed.success) return rejectPassword(parsed.error.issues[0]!.message);
  if (!password.trim() || /^(?:([\s\S]{1,4})\1+)$/u.test(password) ||
      commonPasswords.has(password.normalize('NFC').toLowerCase())) {
    return rejectPassword('Mật khẩu này phổ biến hoặc từng bị lộ. Hãy chọn một cụm mật khẩu khác.');
  }
  const storeRow = await prisma.masterData.findUnique({
    where: { category_normalizedName: { category: 'SYSTEM_CONFIG', normalizedName: 'store_settings' } },
    select: { metadata: true },
  });
  const metadata = storeRow?.metadata;
  const storeName = metadata && typeof metadata === 'object' && !Array.isArray(metadata) &&
    typeof metadata.storeName === 'string' ? metadata.storeName : DEFAULT_STORE_SETTINGS.storeName;
  const candidate = contextForm(password);
  const contextual = [...applicationTerms, storeName, ...accountTerms].some((term) => {
    const normalized = contextForm(term);
    return normalized.length >= 3 && normalized === candidate;
  });
  if (contextual) {
    return rejectPassword('Hãy chọn một cụm mật khẩu khác tên tài khoản, cửa hàng hoặc tên hệ thống.');
  }
  return hashPassword(password);
}
