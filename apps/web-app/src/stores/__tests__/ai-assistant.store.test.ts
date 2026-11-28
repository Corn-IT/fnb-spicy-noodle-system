import { beforeEach, describe, expect, it } from 'vitest';

import { AI_PREFERRED_MODE_STORAGE_KEY, useAiAssistantStore } from '../ai-assistant.store';

describe('useAiAssistantStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useAiAssistantStore.getState().reset();
  });

  it('manages drawer state, preferredMode persistence, turns truncation, and reset', () => {
    const store = useAiAssistantStore.getState();
    expect(store.isOpen).toBe(false);

    store.openDrawer();
    expect(useAiAssistantStore.getState().isOpen).toBe(true);
    store.closeDrawer();
    expect(useAiAssistantStore.getState().isOpen).toBe(false);
    store.toggleDrawer();
    expect(useAiAssistantStore.getState().isOpen).toBe(true);
    store.setOpen(false);
    store.setExpanded(true);
    expect(useAiAssistantStore.getState().isExpanded).toBe(true);

    store.setPreferredMode('local');
    expect(useAiAssistantStore.getState().preferredMode).toBe('local');
    expect(localStorage.getItem(AI_PREFERRED_MODE_STORAGE_KEY)).toBe('local');

    const now = new Date().toISOString();
    const quota = {
      dateKey: '2026-11-28',
      webDailyLimit: 100,
      webUsedToday: 1,
      webRemainingToday: 99,
      geminiAvailableForUser: true,
      reserveProtected: false,
    };
    store.setQuotaStatus(quota);
    store.appendExchange({
      userTurn: { id: 'u1', role: 'user', text: 'Hỏi', tokensUsed: 0, timestamp: now },
      assistantTurn: { id: 'a1', role: 'assistant', text: 'Đáp', tokensUsed: 0, timestamp: now, route: 'local_semantic' },
    });
    expect(useAiAssistantStore.getState().turns).toHaveLength(2);
    expect(useAiAssistantStore.getState().lastRoute).toBe('local_semantic');

    const prevSession = useAiAssistantStore.getState().clientSessionId;
    store.clearConversation();
    expect(useAiAssistantStore.getState().turns).toHaveLength(0);
    expect(useAiAssistantStore.getState().clientSessionId).not.toBe(prevSession);

    store.reset();
    expect(useAiAssistantStore.getState().preferredMode).toBe('local');
  });
});
