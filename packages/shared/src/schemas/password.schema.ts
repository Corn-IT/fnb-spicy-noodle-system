import { z } from 'zod';

export const MIN_NEW_PASSWORD_LENGTH = 15;
export const MAX_NEW_PASSWORD_LENGTH = 128;
export const TotpCodeSchema = z.string().regex(/^\d{6}$/, 'Mã xác thực phải có 6 chữ số');

export function isWellFormedPassword(value: string): boolean {
  return !/[\uD800-\uDFFF]/u.test(value);
}

export const LoginPasswordSchema = z.string()
  .min(6, 'Mật khẩu phải có ít nhất 6 ký tự')
  .max(MAX_NEW_PASSWORD_LENGTH * 2, `Mật khẩu tối đa ${MAX_NEW_PASSWORD_LENGTH} ký tự`);

export const NewPasswordSchema = z.string()
  .max(MAX_NEW_PASSWORD_LENGTH * 2, `Mật khẩu mới tối đa ${MAX_NEW_PASSWORD_LENGTH} ký tự`)
  .superRefine((value, context) => {
    if (!isWellFormedPassword(value)) {
      context.addIssue({ code: 'custom', message: 'Mật khẩu mới chứa ký tự Unicode không hợp lệ' });
      return;
    }
    const length = Array.from(value.normalize('NFC')).length;
    if (length < MIN_NEW_PASSWORD_LENGTH || length > MAX_NEW_PASSWORD_LENGTH) {
      context.addIssue({
        code: 'custom',
        message: `Mật khẩu mới phải có từ ${MIN_NEW_PASSWORD_LENGTH} đến ${MAX_NEW_PASSWORD_LENGTH} ký tự`,
      });
    }
  });
