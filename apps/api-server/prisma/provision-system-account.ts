import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { UnprocessableEntityException } from '@nestjs/common';
import { CreateUserSchema } from '@fnb/shared';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { requirePostgresTls } from '../src/common/prisma/postgres-tls';
import { hashNewPassword } from '../src/common/security/staff-password-policy';
import { generateShortName } from '../src/common/utils/short-name.util';
import { CLEAR_PENDING_MFA } from '../src/modules/iam/helpers/iam-mfa-session.helper';
import {
  encodeTotpSeed,
  encryptTotpSeed,
  generateTotpSeed,
  matchingTotpStep,
} from '../src/modules/iam/helpers/iam-totp';
import { readSecret } from './secret-prompt';

const SystemAccountIdentitySchema = z.object({
  username: CreateUserSchema.shape.username,
  fullName: z.string().trim().min(1).max(255),
});

type SystemAccountIdentity = z.infer<typeof SystemAccountIdentitySchema>;

export async function provisionSystemAccount(
  prisma: PrismaClient,
  identity: SystemAccountIdentity,
  password: string,
  mfa?: { seed: Buffer; code: string; encryptionKey: string },
): Promise<'created' | 'already-exists' | 'username-taken' | 'invalid-code'> {
  const { username, fullName } = SystemAccountIdentitySchema.parse(identity);
  if (mfa && matchingTotpStep(mfa.seed, mfa.code, Date.now()) === null) {
    return 'invalid-code';
  }
  const passwordHash = await hashNewPassword(prisma, password, 'password', [username, fullName]);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE`;
    if (await tx.user.findFirst({ where: { isSystemAccount: true }, select: { id: true } })) {
      return 'already-exists';
    }
    if (await tx.user.findUnique({ where: { username }, select: { id: true } })) {
      return 'username-taken';
    }

    let step: number | null = null;
    if (mfa) {
      step = matchingTotpStep(mfa.seed, mfa.code, Date.now());
      if (step === null) return 'invalid-code';
    }

    const existingEmployees = await tx.employee.findMany({ select: { id: true, shortName: true } });
    const employee = await tx.employee.create({ data: { fullName, shortName: '#pending' } });
    const shortName = Array.from(generateShortName(fullName, existingEmployees, employee.id)).slice(0, 64).join('');
    await tx.employee.update({ where: { id: employee.id }, data: { shortName } });

    const user = await tx.user.create({
      data: {
        employeeId: employee.id,
        username,
        passwordHash,
        isSuperAdmin: true,
        isSystemAccount: true,
        roleLabel: 'System',
      },
      select: { id: true },
    });

    if (mfa && step !== null) {
      await tx.user.update({
        where: { id: user.id },
        data: {
          mfaSecretEncrypted: encryptTotpSeed(mfa.seed, mfa.encryptionKey, user.id),
          mfaLastUsedStep: step,
        },
      });
    }

    return 'created';
  });
}

export async function resetSystemAccountPassword(
  prisma: PrismaClient,
  newPassword: string,
): Promise<'updated' | 'not-found'> {
  const existing = await prisma.user.findFirst({
    where: { isSystemAccount: true },
    select: {
      id: true,
      username: true,
      employee: { select: { fullName: true } },
    },
  });
  if (!existing) return 'not-found';

  const passwordHash = await hashNewPassword(prisma, newPassword, 'newPassword', [
    existing.username,
    existing.employee.fullName,
  ]);
  const at = new Date().toISOString();

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: existing.id },
      data: {
        passwordHash,
        activeSessionId: null,
        activeSessionRecoveryExpiresAt: null,
        ...CLEAR_PENDING_MFA,
        lastRevokedNotice: { reason: 'PASSWORD_CHANGED', at },
      },
    });
    await tx.pushSubscription.deleteMany({ where: { userId: existing.id } });
  });

  return 'updated';
}

export async function setSystemAccountActive(
  prisma: PrismaClient,
  isActive: boolean,
): Promise<'updated' | 'not-found'> {
  const existing = await prisma.user.findFirst({
    where: { isSystemAccount: true },
    select: { id: true },
  });
  if (!existing) return 'not-found';

  const at = new Date().toISOString();
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: existing.id },
      data: isActive
        ? { isActive: true }
        : {
            isActive: false,
            activeSessionId: null,
            activeSessionMfaVerified: false,
            activeSessionRecoveryExpiresAt: null,
            ...CLEAR_PENDING_MFA,
            lastRevokedNotice: { reason: 'ACCOUNT_DISABLED', at },
          },
    });
    if (!isActive) {
      await tx.pushSubscription.deleteMany({ where: { userId: existing.id } });
    }
  });

  return 'updated';
}

function printUsage(): void {
  process.stderr.write(
    [
      'Dùng terminal riêng:',
      '  Tạo mới:        node --import tsx prisma/provision-system-account.ts <username> "<họ tên>"',
      '  Đổi mật khẩu:   node --import tsx prisma/provision-system-account.ts --reset-password',
      '  Khoá tài khoản: node --import tsx prisma/provision-system-account.ts --deactivate',
      '  Mở khoá:        node --import tsx prisma/provision-system-account.ts --activate',
      '',
    ].join('\n'),
  );
}

async function promptConfirmedPassword(label: string): Promise<string | null> {
  const password = await readSecret(label);
  const confirmed = await readSecret('Nhập lại mật khẩu: ');
  if (password.normalize('NFC') !== confirmed.normalize('NFC')) {
    process.stderr.write('Mật khẩu xác nhận không khớp.\n');
    return null;
  }
  return password;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const databaseUrl = process.env.FNB_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    printUsage();
    process.exitCode = 1;
    return;
  }
  if (!databaseUrl) {
    process.stderr.write('Cần cấu hình kết nối PostgreSQL (FNB_DATABASE_URL hoặc DATABASE_URL).\n');
    process.exitCode = 1;
    return;
  }

  const singleFlag = args.length === 1 ? args[0] : undefined;
  const isActionFlag =
    singleFlag === '--reset-password' || singleFlag === '--deactivate' || singleFlag === '--activate';
  const identity = !isActionFlag && args.length === 2
    ? SystemAccountIdentitySchema.safeParse({ username: args[0], fullName: args[1] })
    : null;

  if (!isActionFlag && (!identity || !identity.success)) {
    printUsage();
    process.exitCode = 1;
    return;
  }

  const prisma = new PrismaClient({
    datasourceUrl: process.env.NODE_ENV === 'production' ? requirePostgresTls(databaseUrl) : databaseUrl,
  });

  try {
    if (singleFlag === '--deactivate' || singleFlag === '--activate') {
      const targetActive = singleFlag === '--activate';
      const outcome = await setSystemAccountActive(prisma, targetActive);
      if (outcome === 'not-found') {
        process.stderr.write('Chưa có tài khoản hệ thống nào trong cơ sở dữ liệu.\n');
        process.exitCode = 1;
        return;
      }
      process.stdout.write(targetActive ? 'Đã mở khoá tài khoản hệ thống.\n' : 'Đã khoá tài khoản hệ thống và thu hồi phiên.\n');
      return;
    }

    if (singleFlag === '--reset-password') {
      const password = await promptConfirmedPassword('Nhập mật khẩu mới cho tài khoản hệ thống (15–128 ký tự): ');
      if (!password) {
        process.exitCode = 1;
        return;
      }
      const outcome = await resetSystemAccountPassword(prisma, password);
      if (outcome === 'not-found') {
        process.stderr.write('Chưa có tài khoản hệ thống nào trong cơ sở dữ liệu.\n');
        process.exitCode = 1;
        return;
      }
      process.stdout.write('Đã đặt lại mật khẩu tài khoản hệ thống và thu hồi phiên cũ.\n');
      return;
    }

    if (await prisma.user.findFirst({ where: { isSystemAccount: true }, select: { id: true } })) {
      process.stderr.write('Đã tồn tại tài khoản hệ thống. Chỉ cho phép duy nhất 1 tài khoản.\n');
      process.exitCode = 1;
      return;
    }

    const encryptionKey = process.env.FNB_MFA_ENCRYPTION_KEY;
    const isProduction = process.env.NODE_ENV === 'production';
    if (isProduction && (!encryptionKey || !/^[0-9a-f]{64}$/i.test(encryptionKey))) {
      process.stderr.write('Production yêu cầu FNB_MFA_ENCRYPTION_KEY (64 ký tự hex) để thiết lập MFA.\n');
      process.exitCode = 1;
      return;
    }
    if (encryptionKey && !/^[0-9a-f]{64}$/i.test(encryptionKey)) {
      process.stderr.write('FNB_MFA_ENCRYPTION_KEY phải là chuỗi 64 ký tự hex.\n');
      process.exitCode = 1;
      return;
    }

    const password = await promptConfirmedPassword('Nhập mật khẩu tài khoản hệ thống (15–128 ký tự): ');
    if (!password) {
      process.exitCode = 1;
      return;
    }

    let mfaPayload: { seed: Buffer; code: string; encryptionKey: string } | undefined;
    if (encryptionKey) {
      const seed = generateTotpSeed();
      process.stdout.write('Nhập khóa vào ứng dụng TOTP: 6 chữ số, 30 giây, SHA-1.\n');
      process.stdout.write(`Khóa thiết lập MFA: ${encodeTotpSeed(seed)}\n`);
      const code = (await readSecret('Nhập mã TOTP hiện tại: ')).trim();
      mfaPayload = { seed, code, encryptionKey };
    } else {
      process.stdout.write('Không có FNB_MFA_ENCRYPTION_KEY (non-production): bỏ qua bước thiết lập MFA.\n');
    }

    if (!identity?.success) {
      printUsage();
      process.exitCode = 1;
      return;
    }

    const result = await provisionSystemAccount(prisma, identity.data, password, mfaPayload);
    if (result === 'created') {
      process.stdout.write(
        mfaPayload
          ? 'Đã tạo tài khoản hệ thống và bật MFA. Đợi mã tiếp theo để đăng nhập.\n'
          : 'Đã tạo tài khoản hệ thống thành công (chưa bật MFA).\n',
      );
      return;
    }

    process.stderr.write(
      result === 'invalid-code'
        ? 'Mã TOTP không hợp lệ hoặc đã hết hạn.\n'
        : result === 'username-taken'
          ? 'Tên đăng nhập đã tồn tại.\n'
          : 'Đã tồn tại tài khoản hệ thống.\n',
    );
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error: unknown) => {
    process.stderr.write(
      error instanceof UnprocessableEntityException
        ? `${error.message}\n`
        : 'Khởi tạo tài khoản hệ thống thất bại. Kiểm tra kết nối và cấu hình trong terminal quản trị.\n',
    );
    process.exitCode = 1;
  });
}
