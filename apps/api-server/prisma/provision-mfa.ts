import { PrismaClient } from '@prisma/client';
import { requirePostgresTls } from '../src/common/prisma/postgres-tls';
import { CLEAR_PENDING_MFA } from '../src/modules/iam/helpers/iam-mfa-session.helper';
import { encodeTotpSeed, encryptTotpSeed, generateTotpSeed, matchingTotpStep } from '../src/modules/iam/helpers/iam-totp';
import { readSecret } from './secret-prompt';

async function provisionMfa(): Promise<void> {
  const [username, replace, ...extra] = process.argv.slice(2);
  const key = process.env.FNB_MFA_ENCRYPTION_KEY;
  const databaseUrl = process.env.FNB_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!process.stdin.isTTY || !process.stdout.isTTY || !username || extra.length > 0
      || (replace !== undefined && replace !== '--replace')) {
    process.stderr.write('Dùng terminal riêng: node --import tsx prisma/provision-mfa.ts <username> [--replace]\n');
    process.exitCode = 1;
    return;
  }
  if (!key || !/^[0-9a-f]{64}$/i.test(key) || !databaseUrl) {
    process.stderr.write('Cần cấu hình khoá mã hoá MFA và kết nối PostgreSQL của môi trường đích.\n');
    process.exitCode = 1;
    return;
  }

  const prisma = new PrismaClient({
    datasourceUrl: process.env.NODE_ENV === 'production' ? requirePostgresTls(databaseUrl) : databaseUrl,
  });
  try {
    const user = await prisma.user.findUnique({
      where: { username }, select: { id: true, mfaSecretEncrypted: true },
    });
    if (!user || (user.mfaSecretEncrypted !== null && replace !== '--replace')) {
      process.stderr.write('Tài khoản không tồn tại hoặc đã có MFA. Chỉ dùng --replace sau khi xác minh danh tính ngoài ứng dụng.\n');
      process.exitCode = 1;
      return;
    }

    const seed = generateTotpSeed();
    process.stdout.write('Nhập khoá này vào ứng dụng xác thực dưới loại dựa trên thời gian, 6 chữ số, 30 giây, SHA-1.\n');
    process.stdout.write(`Khoá thiết lập cho ${username}: ${encodeTotpSeed(seed)}\n`);
    const code = await readSecret('Nhập mã xác thực hiện tại để xác nhận: ');
    const step = matchingTotpStep(seed, code.trim(), Date.now());
    if (step === null) {
      process.stderr.write('Mã xác nhận không hợp lệ. Chưa cập nhật tài khoản.\n');
      process.exitCode = 1;
      return;
    }

    const updated = await prisma.$transaction(async (transaction) => {
      const result = await transaction.user.updateMany({
        where: { id: user.id, mfaSecretEncrypted: user.mfaSecretEncrypted },
        data: {
          mfaSecretEncrypted: encryptTotpSeed(seed, key, user.id),
          mfaRecoveryCodeHashes: [],
          ...CLEAR_PENDING_MFA,
          mfaLastUsedStep: step,
          mfaAttemptWindowAt: null,
          mfaFailedAttempts: 0,
          activeSessionId: null,
          activeSessionMfaVerified: false,
          activeSessionRecoveryExpiresAt: null,
          lastRevokedNotice: { reason: 'ADMIN_REVOKED', at: new Date().toISOString() },
        },
      });
      if (result.count !== 1) return false;
      await transaction.pushSubscription.deleteMany({ where: { userId: user.id } });
      return true;
    });
    if (!updated) {
      process.stderr.write('Cấu hình MFA vừa thay đổi. Dừng và kiểm tra tài khoản trước khi thử lại.\n');
      process.exitCode = 1;
      return;
    }
    process.stdout.write('Đã thiết lập MFA và thu hồi phiên cũ. Đợi mã tiếp theo trước khi đăng nhập.\n');
  } finally {
    await prisma.$disconnect();
  }
}

void provisionMfa().catch(() => {
  process.stderr.write('Thiết lập MFA thất bại. Kiểm tra kết nối và cấu hình trong terminal quản trị.\n');
  process.exitCode = 1;
});
