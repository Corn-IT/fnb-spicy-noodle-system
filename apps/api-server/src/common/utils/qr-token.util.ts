import { randomBytes } from 'node:crypto';
import { normalizeQrToken } from '@fnb/shared';

type TableTokenLookupClient = {
  diningTable?: {
    findUnique?: (args: {
      where: { qrToken: string };
      select?: { id?: boolean };
    }) => Promise<{ id: number } | null>;
  };
};

export function generateQrToken(previousToken?: string | null): string {
  const previous = previousToken ? normalizeQrToken(previousToken) : null;
  let candidate: string;
  do {
    candidate = randomBytes(32).toString('hex');
  } while (candidate === previous);
  return candidate;
}

export async function generateUniqueTableQrToken(
  prisma: TableTokenLookupClient,
  previousToken?: string | null,
): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = generateQrToken(previousToken);
    const existing = await prisma.diningTable?.findUnique?.({
      where: { qrToken: candidate },
      select: { id: true },
    });
    if (!existing) {
      return candidate;
    }
  }

  throw new Error('Unable to allocate a unique table QR token');
}
