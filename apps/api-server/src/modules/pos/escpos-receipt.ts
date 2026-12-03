const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function decodeEscPosPayload(value: string): Buffer | null {
  const base64 = value.replace(/\s+/g, '');
  if (!base64 || base64.length % 4 !== 0 || !BASE64.test(base64)) return null;
  const bytes = Buffer.from(base64, 'base64');
  return bytes.length > 0 ? bytes : null;
}

export function isReceiptCommandStream(bytes: Buffer): boolean {
  let offset = 0;
  while (offset < bytes.length) {
    const first = bytes[offset];
    const second = bytes[offset + 1];
    const third = bytes[offset + 2];
    if (first === 0x0a || first === 0x0d || (first >= 0x20 && first <= 0x7e)) {
      offset += 1;
    } else if (first === 0x1b && second === 0x40) {
      offset += 2;
    } else if (first === 0x1b && ((second === 0x61 && third === 0) || (second === 0x64 && third >= 0 && third <= 5))) {
      offset += 3;
    } else if (first === 0x1d && bytes[offset + 3] === 0
        && ((second === 0x4c && third === 0) || (second === 0x56 && third === 0x42))) {
      offset += 4;
    } else if (first === 0x1d && second === 0x76 && third === 0x30 && bytes[offset + 3] === 0) {
      if (offset + 8 > bytes.length) return false;
      const width = bytes.readUInt16LE(offset + 4);
      const height = bytes.readUInt16LE(offset + 6);
      if (width < 1 || width > 72 || height < 1 || height > 128) return false;
      offset += 8 + width * height;
    } else {
      return false;
    }
  }
  return offset === bytes.length;
}
