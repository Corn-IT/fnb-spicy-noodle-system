import type { QueryClient } from '@tanstack/react-query';

import { stopMobileAudioKeepAlive } from '@/lib/mobile-audio-keepalive';
import { useAiAssistantStore } from '@/stores/ai-assistant.store';
import { publishAuthSessionEvent, useAuthStore } from '@/stores/auth.store';

export function clearBrowserSession(queryClient: QueryClient): void {
  stopMobileAudioKeepAlive();
  queryClient.clear();
  useAiAssistantStore.getState().reset();
  useAuthStore.getState().clearAuth();
  publishAuthSessionEvent('signed-out');
}
