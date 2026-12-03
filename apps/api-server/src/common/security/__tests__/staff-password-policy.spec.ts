import { NewPasswordSchema } from '@fnb/shared';
import { dictionary } from '@zxcvbn-ts/language-common';
import bcrypt from 'bcryptjs';
import { describe, expect, it, vi } from 'vitest';
import { hashPassword, verifyPassword } from '../password-hash';
import { hashNewPassword } from '../staff-password-policy';

describe('staff password policy', () => {
  const account = ['fixture.op', 'Nhân Viên Mẫu'];
  const setup = () => ({
    masterData: { findUnique: vi.fn().mockResolvedValue({ metadata: { storeName: 'Quán Hương Tràm' } }) },
  });

  it.each(['mười bốn', 'a'.repeat(14), '\uD800' + ' bốn chiếc đèn', 'a'.repeat(129)])(
    'rejects a malformed or out-of-range password before lookup',
    async (password) => {
      const prisma = setup();
      await expect(hashNewPassword(prisma as never, password, 'password', account)).rejects.toMatchObject({
        status: 422, response: { details: { fieldErrors: { password: expect.any(Array) } } },
      });
      expect(prisma.masterData.findUnique).not.toHaveBeenCalled();
    },
  );

  it('rejects a long entry from the offline common-password corpus', async () => {
    const corpusEntry = dictionary['passwords-common'].find((entry) => /^[a-z0-9]{15,32}$/.test(entry));
    expect(corpusEntry).toBeDefined();
    await expect(hashNewPassword(setup() as never, corpusEntry!, 'newPassword', account)).rejects.toMatchObject({
      status: 422, response: { details: { fieldErrors: { newPassword: expect.any(Array) } } },
    });
  });

  it.each(['QUAN HUONG TRAM-2026!', 'fixture.op_20261202', 'Nhan Vien Mau 20261202', 'POS Mì Cay@20261202'])(
    'rejects expected passwords derived from store, account, employee or application',
    async (password) => {
      await expect(hashNewPassword(setup() as never, password, 'account.password', account)).rejects.toMatchObject({
        status: 422, response: { details: { fieldErrors: { 'account.password': expect.any(Array) } } },
      });
    },
  );

  it('verifies the entire new Unicode passphrase and accepts its canonical equivalent', async () => {
    const password = `  Đèn ${'🌿'.repeat(100)} tím rơi ở mép mái  `;
    expect(NewPasswordSchema.safeParse(password).success).toBe(true);
    const hash = await hashPassword(password);
    await expect(verifyPassword(password.normalize('NFD'), hash)).resolves.toBe(true);
    await expect(verifyPassword(password.replace('mái', 'đồi'), hash)).resolves.toBe(false);
    await expect(verifyPassword(password.trim(), hash)).resolves.toBe(false);
    await expect(hashPassword(password)).resolves.not.toBe(hash);
  });

  it('preserves bcrypt verification for existing accounts', async () => {
    const legacy = 'legacy';
    const hash = await bcrypt.hash(legacy, 4);
    await expect(verifyPassword(legacy, hash)).resolves.toBe(true);
    await expect(verifyPassword('other-legacy', hash)).resolves.toBe(false);
  });

  it('rejects unknown and malformed versioned hashes', async () => {
    await expect(verifyPassword('cobalt hills at midday', '$scrypt$v2$invalid')).resolves.toBe(false);
    await expect(verifyPassword('cobalt hills at midday', '$scrypt$v1$incomplete')).resolves.toBe(false);
  });
});
