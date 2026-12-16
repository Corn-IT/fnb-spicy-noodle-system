import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { UnprocessableEntityException } from '@nestjs/common';
import { CreateUserSchema } from '@fnb/shared';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { requirePostgresTls } from '../src/common/prisma/postgres-tls';
import { hashNewPassword } from '../src/common/security/staff-password-policy';
import { generateShortName } from '../src/common/utils/short-name.util';
import { encodeTotpSeed, encryptTotpSeed, generateTotpSeed, matchingTotpStep } from '../src/modules/iam/helpers/iam-totp';
import { readSecret } from './secret-prompt';

const BootstrapIdentitySchema = z.object({
  username: CreateUserSchema.shape.username,
  fullName: z.string().trim().min(1).max(255),
});

type BootstrapIdentity = z.infer<typeof BootstrapIdentitySchema>;

export async function createInitialSuperAdmin(
  prisma: PrismaClient,
  identity: BootstrapIdentity,
  password: string,
  mfa: { seed: Buffer; code: string; encryptionKey: string },
): Promise<'created' | 'already-initialized' | 'invalid-code'> {
  const { username, fullName } = BootstrapIdentitySchema.parse(identity);
  if (matchingTotpStep(mfa.seed, mfa.code, Date.now()) === null) return 'invalid-code';
  const passwordHash = await hashNewPassword(prisma, password, 'password', [username, fullName]);
  return prisma.$transaction(async (tx) => {
    // Block concurrent account creation for the duration of the empty-database check.
    await tx.$executeRaw`LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE`;
    if (await tx.user.findFirst({ where: { isSystemAccount: false }, select: { id: true } })) return 'already-initialized';
    const step = matchingTotpStep(mfa.seed, mfa.code, Date.now());
    if (step === null) return 'invalid-code';

    const existingEmployees = await tx.employee.findMany({ select: { id: true, shortName: true } });
    const employee = await tx.employee.create({ data: { fullName, shortName: '#pending' } });
    const shortName = Array.from(generateShortName(fullName, existingEmployees, employee.id)).slice(0, 64).join('');
    await tx.employee.update({ where: { id: employee.id }, data: { shortName } });
    const user = await tx.user.create({
      data: { employeeId: employee.id, username, passwordHash, isSuperAdmin: true },
      select: { id: true },
    });
    await tx.user.update({
      where: { id: user.id },
      data: { mfaSecretEncrypted: encryptTotpSeed(mfa.seed, mfa.encryptionKey, user.id), mfaLastUsedStep: step },
    });
    return 'created';
  });
}

async function main(): Promise<void> {
  const [username, fullName, ...extra] = process.argv.slice(2);
  const identity = BootstrapIdentitySchema.safeParse({ username, fullName });
  if (!process.stdin.isTTY || !process.stdout.isTTY || !identity.success || extra.length > 0) {
    process.stderr.write('Dùng terminal riêng: node --import tsx prisma/bootstrap-superadmin.ts <username> "<họ tên>"\n');
    process.exitCode = 1;
    return;
  }
  const databaseUrl = process.env.FNB_DATABASE_URL ?? process.env.DATABASE_URL;
  const encryptionKey = process.env.FNB_MFA_ENCRYPTION_KEY;
  if (!databaseUrl || !encryptionKey || !/^[0-9a-f]{64}$/i.test(encryptionKey)) {
    process.stderr.write('Cần kết nối DB bảo trì và khóa mã hóa MFA của API đích.\n');
    process.exitCode = 1;
    return;
  }
  const prisma = new PrismaClient({
    datasourceUrl: process.env.NODE_ENV === 'production' ? requirePostgresTls(databaseUrl) : databaseUrl,
  });
  try {
    if (await prisma.user.findFirst({ where: { isSystemAccount: false }, select: { id: true } })) {
      process.stderr.write('DB đã có tài khoản. Bootstrap chỉ dùng khi chưa có tài khoản nào.\n');
      process.exitCode = 1;
      return;
    }
    const password = await readSecret('Nhập mật khẩu Super Admin (15–128 ký tự): ');
    const confirmed = await readSecret('Nhập lại mật khẩu: ');
    if (password.normalize('NFC') !== confirmed.normalize('NFC')) {
      process.stderr.write('Mật khẩu xác nhận không khớp.\n');
      process.exitCode = 1;
      return;
    }
    const seed = generateTotpSeed();
    process.stdout.write('Nhập khóa vào ứng dụng TOTP: 6 chữ số, 30 giây, SHA-1.\n');
    process.stdout.write(`Khóa thiết lập MFA: ${encodeTotpSeed(seed)}\n`);
    const code = (await readSecret('Nhập mã TOTP hiện tại: ')).trim();
    const result = await createInitialSuperAdmin(prisma, identity.data, password, { seed, code, encryptionKey });
    if (result === 'created') {
      process.stdout.write('Đã tạo Super Admin và bật MFA. Đợi mã tiếp theo để đăng nhập.\n');
    } else {
      process.stderr.write(result === 'invalid-code' ? 'Mã TOTP không hợp lệ hoặc đã hết hạn.\n' : 'DB đã có tài khoản.\n');
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error: unknown) => {
    process.stderr.write(error instanceof UnprocessableEntityException
      ? `${error.message}\n`
      : 'Bootstrap dừng. Kiểm tra kết nối và cấu hình trong terminal quản trị.\n');
    process.exitCode = 1;
  });
}
