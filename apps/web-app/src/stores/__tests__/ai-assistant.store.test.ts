import { beforeEach, describe, expect, it } from 'vitest';

import {
  AI_PET_CORNER_STORAGE_KEY,
  AI_PET_DISMISSED_UNTIL_STORAGE_KEY,
  AI_PET_SNOOZE_MS,
  AI_PREFERRED_MODE_STORAGE_KEY,
  useAiAssistantStore,
} from '../ai-assistant.store';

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

  it('persists pet corner and 2-hour snooze across reset and consumes pending prompt cleanly', () => {
    const store = useAiAssistantStore.getState();
    expect(store.petCorner).toBe('bottom-right');
    expect(store.petDismissedUntil).toBeNull();

    store.setPetCorner('top-left');
    expect(useAiAssistantStore.getState().petCorner).toBe('top-left');
    expect(localStorage.getItem(AI_PET_CORNER_STORAGE_KEY)).toBe('top-left');

    const nowMs = Date.now();
    store.dismissPetForTwoHours(nowMs);
    const expectedUntil = nowMs + AI_PET_SNOOZE_MS;
    expect(useAiAssistantStore.getState().petDismissedUntil).toBe(expectedUntil);
    expect(localStorage.getItem(AI_PET_DISMISSED_UNTIL_STORAGE_KEY)).toBe(String(expectedUntil));

    store.openDrawerWithPrompt('  Doanh thu hôm nay?  ');
    expect(useAiAssistantStore.getState().isOpen).toBe(true);
    expect(useAiAssistantStore.getState().pendingPrompt).toBe('Doanh thu hôm nay?');

    expect(store.consumePendingPrompt()).toBe('Doanh thu hôm nay?');
    expect(store.consumePendingPrompt()).toBeNull();

    // Preserves pet preferences across logout reset
    store.reset();
    expect(useAiAssistantStore.getState().petCorner).toBe('top-left');
    expect(useAiAssistantStore.getState().petDismissedUntil).toBe(expectedUntil);
    expect(useAiAssistantStore.getState().pendingPrompt).toBeNull();

    // Clears expired dismissal automatically on reset & handles whitespace prompt
    localStorage.setItem(AI_PET_DISMISSED_UNTIL_STORAGE_KEY, String(Date.now() - 1000));
    store.reset();
    expect(useAiAssistantStore.getState().petDismissedUntil).toBeNull();
    expect(localStorage.getItem(AI_PET_DISMISSED_UNTIL_STORAGE_KEY)).toBeNull();

    store.clearPetDismissal();
    store.openDrawerWithPrompt('   ');
    expect(useAiAssistantStore.getState().pendingPrompt).toBeNull();
  });
});
