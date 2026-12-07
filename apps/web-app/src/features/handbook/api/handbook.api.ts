import { HandbookArticlesSchema } from '@fnb/shared';

import { apiClient } from '@/lib/api-client';

const endpoint = '/api/v1/handbook';

export async function getHandbook(signal: AbortSignal) {
  return HandbookArticlesSchema.parse(await apiClient.get<unknown>(endpoint, { signal }));
}

export function getHandbookImage(file: string, signal: AbortSignal) {
  return apiClient.getBlob(`${endpoint}/images/${encodeURIComponent(file)}`, { signal });
}
