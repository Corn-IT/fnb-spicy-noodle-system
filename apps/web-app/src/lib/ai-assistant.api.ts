import {
  AiChatResponseSchema,
  AiResetResponseSchema,
  AiStatusResponseSchema,
  type AiChatRequest,
  type AiChatResponse,
  type AiModuleContext,
  type AiResetResponse,
  type AiStatusResponse,
} from '@fnb/shared';
import { apiClient } from '@/lib/api-client';

export const AI_STATUS_TIMEOUT_MS = 20_000;
export const AI_CHAT_TIMEOUT_MS = 65_000;

export async function fetchAiAssistantStatus(
  clientSessionId?: string,
  module?: AiModuleContext,
): Promise<AiStatusResponse> {
  const params: Record<string, string> = {};
  if (clientSessionId) params.clientSessionId = clientSessionId;
  if (module) params.module = module;

  const payload = await apiClient.get<unknown>('/api/v1/ai-assistant/status', {
    params: Object.keys(params).length > 0 ? params : undefined,
    timeoutMs: AI_STATUS_TIMEOUT_MS,
  });
  return AiStatusResponseSchema.parse(payload);
}

export async function sendAiAssistantMessage(
  request: AiChatRequest,
): Promise<AiChatResponse> {
  const payload = await apiClient.post<unknown>('/api/v1/ai-assistant/chat', request, {
    timeoutMs: AI_CHAT_TIMEOUT_MS,
  });
  return AiChatResponseSchema.parse(payload);
}

export async function resetAiAssistantSession(
  clientSessionId?: string,
): Promise<AiResetResponse> {
  const payload = await apiClient.post<unknown>(
    '/api/v1/ai-assistant/reset',
    clientSessionId ? { clientSessionId } : {},
  );
  return AiResetResponseSchema.parse(payload);
}
