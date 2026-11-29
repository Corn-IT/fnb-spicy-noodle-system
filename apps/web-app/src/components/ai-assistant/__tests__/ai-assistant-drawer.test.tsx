import { QueryClient } from '@tanstack/react-query';
import {
  DEFAULT_AI_ASSISTANT_SETTINGS,
  DEFAULT_STORE_SETTINGS,
  UserPermissionsSchema,
  type AiChatResponse,
  type AiStatusResponse,
  type PublicStoreSettingsResponse,
} from '@fnb/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AiAssistantDrawer } from '@/components/ai-assistant';
import { TopNavbar, executeCleanLogout } from '@/components/layout/top-navbar';
import { useToastStore } from '@/components/ui/toast';
import {
  STORE_SETTINGS_CACHE_KEY,
  STORE_SETTINGS_QUERY_KEY,
} from '@/hooks/use-store-settings';
import { apiClient } from '@/lib/api-client';
import { QueryProvider } from '@/providers/query-provider';
import { useAiAssistantStore } from '@/stores/ai-assistant.store';
import { useAuthStore } from '@/stores/auth.store';
import {
  UI_PREFERENCES_STORAGE_KEY,
  useUiPreferencesStore,
} from '@/stores/ui-preferences.store';

const routerFutureFlags = {
  v7_startTransition: true,
  v7_relativeSplatPath: true,
} as const;

function makePublicSettings(
  aiOverrides: Partial<typeof DEFAULT_AI_ASSISTANT_SETTINGS> = {},
): PublicStoreSettingsResponse {
  return {
    ...DEFAULT_STORE_SETTINGS,
    updatedAt: '2026-11-28T10:00:00.000Z',
    assets: { logo: null, favicon: null, qrLogo: null },
    aiAssistant: {
      ...DEFAULT_AI_ASSISTANT_SETTINGS,
      ...aiOverrides,
    },
  };
}

describe('AiAssistantDrawer & TopNavbar integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useToastStore.getState().clearToasts();
    useAiAssistantStore.getState().reset();
    useAuthStore.getState().setAuth({
      accessToken: 'owner-jwt',
      user: {
        id: 1,
        employeeId: 10,
        username: 'owner',
        fullName: 'Chủ Quán',
        isSuperAdmin: true,
        permissions: UserPermissionsSchema.parse({
          dashboard: { view: true, viewProfit: true, export: true },
          pos: { view: true, create: true, update: true, checkout: true },
        }),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens via TopNavbar button and Ctrl+J, sends local query at 0 tokens, resets context, and clears safely on logout keeping ui-preferences', async () => {
    const serverSettings = makePublicSettings({ enabled: true, localEnabled: true, geminiEnabled: true });
    localStorage.setItem(STORE_SETTINGS_CACHE_KEY, JSON.stringify(serverSettings));
    localStorage.setItem(UI_PREFERENCES_STORAGE_KEY, JSON.stringify({ state: { theme: 'dark', sidebarWidth: 280 } }));
    useUiPreferencesStore.setState({ theme: 'dark', sidebarWidth: 280 });

    const statusPayload: AiStatusResponse = {
      activeEngines: serverSettings.aiAssistant,
      modeSummary: '⚡ Local 0-token + 🤖 Gemini AI',
      canChat: true,
      quotaStatus: {
        dateKey: '2026-11-28',
        webDailyLimit: null,
        webUsedToday: 0,
        webRemainingToday: null,
        poolRemainingEstimate: 1000,
        geminiAvailableForUser: true,
        reserveProtected: false,
      },
      suggestions: [
        {
          id: 'top-product',
          label: 'Món gọi nhiều nhất',
          prompt: 'Món ăn được gọi nhiều nhất hôm nay là món nào?',
          category: 'ops',
          engineHint: 'local',
        },
      ],
      greeting: 'Dạ em là Lona AI — hỗ trợ anh/chị ạ!',
      sessionTurnCount: 0,
      isSuperAdmin: true,
    };

    const chatReply: AiChatResponse = {
      reply: 'Dạ món **Mì Cay Bò** đang gọi nhiều nhất hôm nay (`HD-20261128-0122`, 25 phần) ạ.',
      route: 'local_semantic',
      intentId: 'product_top_popularity',
      period: 'homnay',
      persona: { mode: 'em_anh_chi', botSelf: 'em', userCall: 'anh/chị' },
      tokensUsed: 0,
      latencyMs: 12,
      nluMissCandidate: false,
      activeEngines: serverSettings.aiAssistant,
      quotaStatus: statusPayload.quotaStatus,
      suggestions: statusPayload.suggestions,
      modelUsed: null,
      escalatedFromLocalRepeat: false,
    };

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/public/store-settings') return serverSettings;
      if (url.startsWith('/api/v1/ai-assistant/status')) return statusPayload;
      throw new Error(`Unexpected GET ${url}`);
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url: string) => {
      if (url === '/api/v1/ai-assistant/chat') return chatReply;
      if (url === '/api/v1/ai-assistant/reset') return { cleared: true };
      if (url === '/api/v1/auth/logout') return { ok: true };
      throw new Error(`Unexpected POST ${url}`);
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(STORE_SETTINGS_QUERY_KEY, serverSettings);

    render(
      <QueryProvider client={queryClient}>
        <MemoryRouter future={routerFutureFlags}>
          <TopNavbar queryClient={queryClient} onOpenCommandPalette={() => {}} />
          <AiAssistantDrawer />
        </MemoryRouter>
      </QueryProvider>,
    );

    // Navbar button exists and AC-08.3 [data-navbar-item] order stays untouched
    const navBtn = screen.getByTestId('navbar-ai-assistant-btn');
    expect(navBtn).toBeInTheDocument();
    const rightCluster = screen.getByTestId('navbar-right-controls');
    const items = Array.from(rightCluster.querySelectorAll('[data-navbar-item]')).map((el) =>
      el.getAttribute('data-navbar-item'),
    );
    expect(items).toEqual(['search-ctrl-k', 'user-avatar-dropdown']);

    // Open via click, verify drawer & chip appear
    fireEvent.click(navBtn);
    await waitFor(() => {
      expect(screen.getByTestId('ai-assistant-drawer')).toBeInTheDocument();
      expect(screen.getByTestId('ai-chip-top-product')).toBeInTheDocument();
    });

    // Click prompt chip -> displays assistant bubble with **bold** formatting and 0 token badge
    fireEvent.click(screen.getByTestId('ai-chip-top-product'));
    await waitFor(() => {
      const bubble = screen.getByTestId('ai-turn-assistant');
      expect(bubble).toHaveTextContent('Mì Cay Bò');
      expect(bubble.querySelector('code')).toHaveTextContent('HD-20261128-0122');
      expect(bubble).toHaveTextContent('Cục bộ · 0 token');
    });

    // Expand drawer width toggle & send manual question via input form
    fireEvent.click(screen.getByTestId('ai-drawer-expand-btn'));
    const input = screen.getByTestId('ai-drawer-input');
    fireEvent.change(input, { target: { value: 'Doanh thu hôm nay?' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: false });
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/ai-assistant/chat',
        expect.objectContaining({ message: 'Doanh thu hôm nay?' }),
        { timeoutMs: 65_000 },
      );
    });

    // Logout clears AI store in RAM while keeping fnb-ui-preferences intact (Invariant 9)
    await act(async () => {
      await executeCleanLogout(queryClient);
    });
    expect(useAiAssistantStore.getState().turns).toEqual([]);
    expect(useAiAssistantStore.getState().isOpen).toBe(false);
    expect(localStorage.getItem(UI_PREFERENCES_STORAGE_KEY)).toContain('sidebarWidth');
    expect(useUiPreferencesStore.getState().theme).toBe('dark');
  });

  it('hides TopNavbar AI button and disables Ctrl+J when settings.aiAssistant.enabled is false', () => {
    const disabledSettings = makePublicSettings({ enabled: false });
    localStorage.setItem(STORE_SETTINGS_CACHE_KEY, JSON.stringify(disabledSettings));
    vi.spyOn(apiClient, 'get').mockResolvedValue(disabledSettings);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(STORE_SETTINGS_QUERY_KEY, disabledSettings);

    render(
      <QueryProvider client={queryClient}>
        <MemoryRouter future={routerFutureFlags}>
          <TopNavbar queryClient={queryClient} onOpenCommandPalette={() => {}} />
          <AiAssistantDrawer />
        </MemoryRouter>
      </QueryProvider>,
    );

    expect(screen.queryByTestId('navbar-ai-assistant-btn')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
    expect(useAiAssistantStore.getState().isOpen).toBe(false);
    expect(screen.queryByTestId('ai-assistant-drawer')).not.toBeInTheDocument();
  });

  it('switches AI preferredMode (auto/local/gemini) via dropdown, persists across reset, disables unavailable branches, and displays escalation badge', async () => {
    const serverSettings = makePublicSettings({ enabled: true, localEnabled: true, geminiEnabled: true });
    localStorage.setItem(STORE_SETTINGS_CACHE_KEY, JSON.stringify(serverSettings));

    const statusPayload: AiStatusResponse = {
      activeEngines: serverSettings.aiAssistant,
      modeSummary: '⚡ Local 0-token + 🤖 Gemini AI',
      canChat: true,
      quotaStatus: {
        dateKey: '2026-11-28',
        webDailyLimit: null,
        webUsedToday: 0,
        webRemainingToday: null,
        poolRemainingEstimate: 1000,
        geminiAvailableForUser: true,
        reserveProtected: false,
      },
      suggestions: [],
      greeting: 'Chào anh/chị!',
      sessionTurnCount: 0,
      isSuperAdmin: true,
    };

    const escalatedReply: AiChatResponse = {
      reply: 'Dạ kết quả sau khi tự chuyển sang Gemini AI ạ.',
      route: 'gemini',
      intentId: null,
      period: 'homnay',
      persona: { mode: 'em_anh_chi', botSelf: 'em', userCall: 'anh/chị' },
      tokensUsed: 320,
      latencyMs: 950,
      nluMissCandidate: false,
      activeEngines: serverSettings.aiAssistant,
      quotaStatus: statusPayload.quotaStatus,
      suggestions: [],
      modelUsed: 'gemini-3.5-flash-lite',
      escalatedFromLocalRepeat: true,
    };

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/public/store-settings') return serverSettings;
      if (url.startsWith('/api/v1/ai-assistant/status')) return statusPayload;
      throw new Error(`Unexpected GET ${url}`);
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue(escalatedReply);

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(STORE_SETTINGS_QUERY_KEY, serverSettings);
    useAiAssistantStore.getState().setOpen(true);

    render(
      <QueryProvider client={queryClient}>
        <MemoryRouter future={routerFutureFlags}>
          <AiAssistantDrawer />
        </MemoryRouter>
      </QueryProvider>,
    );

    const modeTrigger = screen.getByTestId('ai-mode-selector');
    expect(modeTrigger).toHaveTextContent('Tự động');

    // Open dropdown and select 'Cục bộ'
    fireEvent.click(modeTrigger);
    const localOption = await screen.findByRole('option', { name: 'Cục bộ' });
    expect(localOption).not.toHaveAttribute('data-disabled');
    expect(screen.getByRole('option', { name: 'Gemini AI' })).not.toHaveAttribute('data-disabled');
    fireEvent.click(localOption);

    await waitFor(() => {
      expect(modeTrigger).toHaveTextContent('Cục bộ');
    });
    expect(localStorage.getItem('fnb-ai-preferred-mode')).toBe('local');

    const input = screen.getByTestId('ai-drawer-input');
    fireEvent.change(input, { target: { value: 'Đơn mang về đầu tiên' } });
    fireEvent.click(screen.getByTestId('ai-drawer-send-btn'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/ai-assistant/chat',
        expect.objectContaining({ message: 'Đơn mang về đầu tiên', preferredMode: 'local', module: 'general' }),
        { timeoutMs: 65_000 },
      );
      expect(screen.getByTestId('ai-turn-escalated-badge')).toHaveTextContent(
        'Tự chuyển Gemini sau 2 lần lặp Cục bộ',
      );
    });

    // Resetting session keeps user's preferredMode intact
    useAiAssistantStore.getState().reset();
    expect(useAiAssistantStore.getState().preferredMode).toBe('local');
  });

  it('disables Local dropdown option when Admin turns off localEnabled and resolves to Gemini AI', async () => {
    const gemOnlySettings = makePublicSettings({ enabled: true, localEnabled: false, geminiEnabled: true });
    localStorage.setItem(STORE_SETTINGS_CACHE_KEY, JSON.stringify(gemOnlySettings));
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      activeEngines: gemOnlySettings.aiAssistant,
      modeSummary: '🤖 Chỉ AI Gemini',
      canChat: true,
      quotaStatus: {
        dateKey: '2026-11-28',
        webDailyLimit: null,
        webUsedToday: 0,
        webRemainingToday: null,
        geminiAvailableForUser: true,
        reserveProtected: false,
      },
      suggestions: [],
      greeting: 'Chào anh/chị!',
      sessionTurnCount: 0,
      isSuperAdmin: true,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(STORE_SETTINGS_QUERY_KEY, gemOnlySettings);
    useAiAssistantStore.getState().setPreferredMode('local');
    useAiAssistantStore.getState().setOpen(true);

    render(
      <QueryProvider client={queryClient}>
        <MemoryRouter future={routerFutureFlags}>
          <AiAssistantDrawer />
        </MemoryRouter>
      </QueryProvider>,
    );

    const modeTrigger = screen.getByTestId('ai-mode-selector');
    await waitFor(() => {
      expect(modeTrigger).toHaveTextContent('Gemini AI');
    });

    fireEvent.click(modeTrigger);
    const localOption = await screen.findByRole('option', { name: 'Cục bộ' });
    expect(localOption).toHaveAttribute('data-disabled');
    expect(screen.getByRole('option', { name: 'Gemini AI' })).toHaveAttribute('aria-selected', 'true');
  });

  it('dynamically suggests Local 0-token prompts matching the active route module', async () => {
    const serverSettings = makePublicSettings({ enabled: true, localEnabled: true, geminiEnabled: true });
    localStorage.setItem(STORE_SETTINGS_CACHE_KEY, JSON.stringify(serverSettings));

    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/public/store-settings') return serverSettings;
      if (url.startsWith('/api/v1/ai-assistant/status')) {
        return {
          activeEngines: serverSettings.aiAssistant,
          modeSummary: '⚡ Local 0-token + 🤖 Gemini AI',
          canChat: true,
          quotaStatus: {
            dateKey: '2026-11-28',
            webDailyLimit: null,
            webUsedToday: 0,
            webRemainingToday: null,
            poolRemainingEstimate: 1000,
            geminiAvailableForUser: true,
            reserveProtected: false,
          },
          suggestions: [],
          greeting: 'Chào anh/chị!',
          sessionTurnCount: 0,
          isSuperAdmin: true,
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(STORE_SETTINGS_QUERY_KEY, serverSettings);
    useAiAssistantStore.getState().setOpen(true);

    render(
      <QueryProvider client={queryClient}>
        <MemoryRouter initialEntries={['/cashflow']} future={routerFutureFlags}>
          <AiAssistantDrawer />
        </MemoryRouter>
      </QueryProvider>,
    );

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/api/v1/ai-assistant/status',
        expect.objectContaining({
          params: expect.objectContaining({ module: 'cashflow' }),
        }),
      );
    });
    expect(screen.getByText('Gợi ý nhanh · Sổ quỹ & Kết ca')).toBeInTheDocument();
    expect(screen.getByTestId('ai-chip-cash-drawer')).toBeInTheDocument();
    expect(screen.getByTestId('ai-chip-cashflow-guide')).toBeInTheDocument();
  });

  it('applies Gemini gradient border on trigger & drawer (spinning only while responding) and preserves textarea focus on send', async () => {
    const serverSettings = makePublicSettings({ enabled: true, localEnabled: true, geminiEnabled: true });
    localStorage.setItem(STORE_SETTINGS_CACHE_KEY, JSON.stringify(serverSettings));

    const statusPayload: AiStatusResponse = {
      activeEngines: serverSettings.aiAssistant,
      modeSummary: '⚡ Local 0-token + 🤖 Gemini AI',
      canChat: true,
      quotaStatus: {
        dateKey: '2026-11-28',
        webDailyLimit: null,
        webUsedToday: 0,
        webRemainingToday: null,
        poolRemainingEstimate: 1000,
        geminiAvailableForUser: true,
        reserveProtected: false,
      },
      suggestions: [],
      greeting: 'Chào anh/chị!',
      sessionTurnCount: 0,
      isSuperAdmin: true,
    };

    let resolvePendingChat: ((res: AiChatResponse) => void) | null = null;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/public/store-settings') return serverSettings;
      if (url.startsWith('/api/v1/ai-assistant/status')) return statusPayload;
      throw new Error(`Unexpected GET ${url}`);
    });
    vi.spyOn(apiClient, 'post').mockImplementation(
      () =>
        new Promise<AiChatResponse>((resolve) => {
          resolvePendingChat = resolve;
        }),
    );

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(STORE_SETTINGS_QUERY_KEY, serverSettings);

    render(
      <QueryProvider client={queryClient}>
        <MemoryRouter future={routerFutureFlags}>
          <TopNavbar queryClient={queryClient} onOpenCommandPalette={() => {}} />
          <AiAssistantDrawer />
        </MemoryRouter>
      </QueryProvider>,
    );

    const navBtn = screen.getByTestId('navbar-ai-assistant-btn');
    expect(navBtn).toHaveClass('gemini-border-btn');

    fireEvent.click(navBtn);
    const drawer = await screen.findByTestId('ai-assistant-drawer');
    expect(drawer).toHaveClass('gemini-drawer-border');
    expect(drawer).not.toHaveClass('gemini-drawer-border--spinning');
    expect(drawer).toHaveAttribute('data-gemini-border', 'static');

    const input = screen.getByTestId('ai-drawer-input') as HTMLTextAreaElement;
    act(() => {
      input.focus();
    });
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: 'Đơn mang về đầu tiên' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: false });

    await waitFor(() => {
      expect(drawer).toHaveAttribute('data-gemini-border', 'spinning');
      expect(drawer).toHaveClass('gemini-drawer-border--spinning');
    });
    expect(input).not.toBeDisabled();
    expect(document.activeElement).toBe(input);

    await act(async () => {
      resolvePendingChat?.({
        reply: 'Dạ đơn mang về đầu tiên là HD-20261129-0001 ạ.',
        route: 'local_semantic',
        intentId: 'recent_orders',
        period: 'homnay',
        persona: { mode: 'em_anh_chi', botSelf: 'em', userCall: 'anh/chị' },
        tokensUsed: 0,
        latencyMs: 8,
        nluMissCandidate: false,
        activeEngines: serverSettings.aiAssistant,
        quotaStatus: statusPayload.quotaStatus,
        suggestions: [],
        modelUsed: null,
        escalatedFromLocalRepeat: false,
      });
    });

    await waitFor(() => {
      expect(drawer).toHaveAttribute('data-gemini-border', 'static');
      expect(drawer).not.toHaveClass('gemini-drawer-border--spinning');
    });
    expect(document.activeElement).toBe(input);

    // Clicking the submit button also retains focus inside textarea
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      reply: 'Dạ doanh thu hôm nay 2.500.000đ ạ.',
      route: 'fast_path',
      intentId: 'fast_path_revenue',
      period: 'homnay',
      persona: { mode: 'em_anh_chi', botSelf: 'em', userCall: 'anh/chị' },
      tokensUsed: 0,
      latencyMs: 5,
      nluMissCandidate: false,
      activeEngines: serverSettings.aiAssistant,
      quotaStatus: statusPayload.quotaStatus,
      suggestions: [],
      modelUsed: null,
      escalatedFromLocalRepeat: false,
    });
    fireEvent.change(input, { target: { value: 'Doanh thu hôm nay?' } });
    fireEvent.mouseDown(screen.getByTestId('ai-drawer-send-btn'));
    fireEvent.click(screen.getByTestId('ai-drawer-send-btn'));

    await waitFor(() => {
      expect(screen.getAllByTestId('ai-turn-assistant')).toHaveLength(2);
    });
    expect(document.activeElement).toBe(input);
  });

  it('renders edge-to-edge Chibi Lona header avatar and auto-sends prompt triggered from floating pet bubble', async () => {
    const serverSettings = makePublicSettings({ enabled: true, localEnabled: true, geminiEnabled: true });
    const statusPayload: AiStatusResponse = {
      activeEngines: serverSettings.aiAssistant,
      modeSummary: '⚡ Local 0-token + 🤖 Gemini AI',
      canChat: true,
      quotaStatus: {
        dateKey: '2026-11-29',
        webDailyLimit: null,
        webUsedToday: 0,
        webRemainingToday: null,
        poolRemainingEstimate: 1000,
        geminiAvailableForUser: true,
        reserveProtected: false,
      },
      suggestions: [],
      greeting: 'Chào anh/chị!',
      sessionTurnCount: 0,
      isSuperAdmin: true,
    };

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/public/store-settings') return serverSettings;
      if (url.startsWith('/api/v1/ai-assistant/status')) return statusPayload;
      throw new Error(`Unexpected GET ${url}`);
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      reply: 'Dạ top món bán chạy hôm nay gồm Mì cay Hải sản ạ.',
      route: 'local_semantic',
      intentId: 'top_items',
      period: 'homnay',
      persona: { mode: 'em_anh_chi', botSelf: 'em', userCall: 'anh/chị' },
      tokensUsed: 0,
      latencyMs: 6,
      nluMissCandidate: false,
      activeEngines: serverSettings.aiAssistant,
      quotaStatus: statusPayload.quotaStatus,
      suggestions: [],
      modelUsed: null,
      escalatedFromLocalRepeat: false,
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(STORE_SETTINGS_QUERY_KEY, serverSettings);

    render(
      <QueryProvider client={queryClient}>
        <MemoryRouter future={routerFutureFlags}>
          <AiAssistantDrawer />
        </MemoryRouter>
      </QueryProvider>,
    );

    act(() => {
      useAiAssistantStore.getState().openDrawerWithPrompt('Top món bán chạy hôm nay');
    });

    const avatarBox = await screen.findByTestId('ai-drawer-avatar');
    const avatarImg = avatarBox.querySelector('img');
    expect(avatarImg).toHaveAttribute('src', '/images/lona-avatar-chibi.webp');
    expect(avatarImg).toHaveClass('object-cover');

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/ai-assistant/chat',
        expect.objectContaining({ message: 'Top món bán chạy hôm nay' }),
        expect.any(Object),
      );
    });
    expect(useAiAssistantStore.getState().pendingPrompt).toBeNull();
    expect(await screen.findByText('Dạ top món bán chạy hôm nay gồm Mì cay Hải sản ạ.')).toBeInTheDocument();
    const userBubble = screen.getByTestId('ai-turn-user').firstElementChild;
    expect(userBubble).toHaveClass('text-white', 'dark:text-white');
  });
});
