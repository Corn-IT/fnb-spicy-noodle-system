import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { ErrorCodes } from '@fnb/shared';
import sharp from 'sharp';
import { verifyImageIsClean } from '../security/image-scan';

export type SupportedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';
export const IMAGE_ENCODING_VERSION = 1;
export const PUBLIC_IMAGE_CACHE_CONTROL = 'public, max-age=300, must-revalidate';
const MAX_IMAGE_EDGE = 4096;
const imageFormats = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp' } as const;

function detectImageMimeFromMagicBytes(buf: Buffer): SupportedImageMime | null {
  if (
    buf.byteLength >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (buf.byteLength >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  if (
    buf.byteLength >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

function checkByteLimit(buffer: Buffer, maxBytes: number, label: string): void {
  if (buffer.byteLength > maxBytes) {
    const limitKb = Math.round(maxBytes / 1024);
    throw new PayloadTooLargeException({
      code: ErrorCodes.STORE_ASSET_TOO_LARGE,
      message: `${label} vượt quá giới hạn dung lượng (${limitKb}KB)`,
    });
  }
}

async function normalizeImage(buffer: Buffer, mime: SupportedImageMime): Promise<Buffer> {
  try {
    const image = sharp(buffer, { limitInputPixels: MAX_IMAGE_EDGE ** 2, failOn: 'warning' });
    const info = await image.metadata();
    if (info.format !== imageFormats[mime] || info.width > MAX_IMAGE_EDGE || info.height > MAX_IMAGE_EDGE ||
        (info.pages ?? 1) > 1) {
      throw new Error('Unexpected image format, dimensions or frame count');
    }
    return await image.autoOrient().toFormat(imageFormats[mime]).timeout({ seconds: 3 }).toBuffer();
  } catch {
    throw new BadRequestException({
      code: ErrorCodes.STORE_ASSET_INVALID_TYPE,
      message: 'Ảnh không hợp lệ hoặc vượt quá kích thước 4096 × 4096 pixel.',
    });
  }
}

async function validateImageBase64(
  rawBase64: string,
  maxBytes: number,
  label: string,
  alreadyNormalized: boolean,
): Promise<{ buffer: Buffer; mime: SupportedImageMime }> {
  const strippedBase64 = rawBase64
    .replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '')
    .replace(/\s+/g, '');

  if (!strippedBase64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(strippedBase64)) {
    throw new BadRequestException({
      code: ErrorCodes.STORE_ASSET_INVALID_TYPE,
      message: 'Dữ liệu ảnh base64 không hợp lệ',
    });
  }

  const buffer = Buffer.from(strippedBase64, 'base64');
  const detectedMime = detectImageMimeFromMagicBytes(buffer);
  if (!detectedMime) {
    throw new BadRequestException({
      code: ErrorCodes.STORE_ASSET_INVALID_TYPE,
      message: 'Định dạng ảnh không được hỗ trợ (chỉ nhận PNG, JPEG hoặc WebP)',
    });
  }

  checkByteLimit(buffer, maxBytes, label);
  await verifyImageIsClean(buffer);
  const cleaned = alreadyNormalized ? buffer : await normalizeImage(buffer, detectedMime);
  checkByteLimit(cleaned, maxBytes, label);
  return { buffer: cleaned, mime: detectedMime };
}

export async function decodeValidatedImageBase64(rawBase64: string, maxBytes: number, label: string) {
  const image = await validateImageBase64(rawBase64, maxBytes, label, false);
  return { ...image, canonicalBase64: image.buffer.toString('base64') };
}

export async function readStoredImageBase64(rawBase64: string, maxBytes: number, label: string, encodingVersion: unknown) {
  try {
    return await validateImageBase64(rawBase64, maxBytes, label, encodingVersion === IMAGE_ENCODING_VERSION);
  } catch (error) {
    if (!(error instanceof BadRequestException) && !(error instanceof PayloadTooLargeException)) throw error;
    throw new NotFoundException(`Không tìm thấy ${label.toLowerCase()} đã được kiểm tra.`);
  }
}
