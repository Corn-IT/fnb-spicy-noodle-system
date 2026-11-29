import { QueryClient } from '@tanstack/react-query';
import {
  DEFAULT_AI_ASSISTANT_SETTINGS,
  DEFAULT_STORE_SETTINGS,
  UserPermissionsSchema,
  type PublicStoreSettingsResponse,
} from '@fnb/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clampPetCoordinates,
  computePetCornerCoordinates,
  isPointOverDismissZone,
  LonaFloatingPet,
  PET_BUBBLE_INITIAL_DELAY_MS,
  PET_BUBBLE_REST_MS,
  PET_BUBBLE_SHOW_MS,
  resolveNearestPetCorner,
} from '@/components/ai-assistant/lona-floating-pet';
import {
  STORE_SETTINGS_CACHE_KEY,
  STORE_SETTINGS_QUERY_KEY,
  StoreSettingsContext,
} from '@/hooks/use-store-settings';
import { QueryProvider } from '@/providers/query-provider';
import {
  AI_PET_CORNER_STORAGE_KEY,
  AI_PET_DISMISSED_UNTIL_STORAGE_KEY,
  AI_PET_SNOOZE_MS,
  useAiAssistantStore,
} from '@/stores/ai-assistant.store';
import { useAuthStore } from '@/stores/auth.store';

const routerFutureFlags = {
  v7_startTransition: true,
  v7_relativeSplatPath: true,
} as const;

function makePublicSettings(
  aiOverrides: Partial<typeof DEFAULT_AI_ASSISTANT_SETTINGS> = {},
): PublicStoreSettingsResponse {
  return {
    ...DEFAULT_STORE_SETTINGS,
    updatedAt: '2026-11-29T12:00:00.000Z',
    assets: { logo: null, favicon: null, qrLogo: null },
    aiAssistant: {
      ...DEFAULT_AI_ASSISTANT_SETTINGS,
      ...aiOverrides,
    },
  };
}

function dispatchWindowPointer(type: string, clientX: number, clientY: number, pointerId = 1) {
  const evt = Object.assign(new Event(type, { bubbles: true }), {
    clientX,
    clientY,
    pointerId,
  });
  act(() => {
    window.dispatchEvent(evt);
  });
}

function renderPet(initialRoute = '/pos', aiOverrides: Partial<typeof DEFAULT_AI_ASSISTANT_SETTINGS> = {}) {
  const settings = makePublicSettings({ enabled: true, localEnabled: true, geminiEnabled: true, ...aiOverrides });
  localStorage.setItem(STORE_SETTINGS_CACHE_KEY, JSON.stringify(settings));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(STORE_SETTINGS_QUERY_KEY, settings);

  return {
    queryClient,
    ...render(
      <QueryProvider client={queryClient}>
        <StoreSettingsContext.Provider value={{ settings }}>
          <MemoryRouter initialEntries={[initialRoute]} future={routerFutureFlags}>
            <LonaFloatingPet />
          </MemoryRouter>
        </StoreSettingsContext.Provider>
      </QueryProvider>,
    ),
  };
}

describe('LonaFloatingPet pure geometry & component interactions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAiAssistantStore.getState().reset();
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 800 });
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
          inventory: { view: true },
        }),
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('computes corner coordinates, clamping, nearest corner, and dismiss hit radius accurately', () => {
    const desktopVp = { width: 1280, height: 800 };
    expect(computePetCornerCoordinates('bottom-right', desktopVp, false)).toEqual({
      x: 1196,
      y: 716,
      size: 64,
    });
    expect(computePetCornerCoordinates('top-left', { width: 390, height: 844 }, true)).toEqual({
      x: 14,
      y: 58,
      size: 54,
    });
    expect(computePetCornerCoordinates('bottom-left', { width: 390, height: 844 }, true)).toEqual({
      x: 14,
      y: 704,
      size: 54,
    });

    expect(clampPetCoordinates(-50, 9999, 64, desktopVp)).toEqual({ x: 8, y: 728 });
    expect(resolveNearestPetCorner(100, 100, desktopVp)).toBe('top-left');
    expect(resolveNearestPetCorner(1100, 100, desktopVp)).toBe('top-right');
    expect(resolveNearestPetCorner(100, 700, desktopVp)).toBe('bottom-left');
    expect(resolveNearestPetCorner(1100, 700, desktopVp)).toBe('bottom-right');

    // Bottom-center dismiss zone center at (640, 800 - 24 - 28 = 748)
    expect(isPointOverDismissZone(640, 748, desktopVp)).toBe(true);
    expect(isPointOverDismissZone(640, 620, desktopVp)).toBe(false);
  });

  it('hides when logged out, disabled, or drawer open, and opens drawer on click or keyboard', () => {
    act(() => {
      useAuthStore.getState().clearAuth();
    });
    const { queryClient, rerender } = renderPet('/pos');
    expect(screen.queryByTestId('lona-floating-pet')).not.toBeInTheDocument();

    act(() => {
      useAuthStore.getState().setAuth({
        accessToken: 'owner-jwt',
        user: {
          id: 1,
          employeeId: 10,
          username: 'owner',
          fullName: 'Chủ Quán',
          isSuperAdmin: true,
          permissions: UserPermissionsSchema.parse({}),
        },
      });
    });

    rerender(
      <QueryProvider client={queryClient}>
        <StoreSettingsContext.Provider value={{ settings: makePublicSettings({ enabled: true, petEnabled: false }) }}>
          <MemoryRouter initialEntries={['/pos']} future={routerFutureFlags}>
            <LonaFloatingPet />
          </MemoryRouter>
        </StoreSettingsContext.Provider>
      </QueryProvider>,
    );
    expect(screen.queryByTestId('lona-floating-pet')).not.toBeInTheDocument();

    rerender(
      <QueryProvider client={queryClient}>
        <StoreSettingsContext.Provider value={{ settings: makePublicSettings({ enabled: true, petEnabled: true }) }}>
          <MemoryRouter initialEntries={['/pos']} future={routerFutureFlags}>
            <LonaFloatingPet />
          </MemoryRouter>
        </StoreSettingsContext.Provider>
      </QueryProvider>,
    );

    const pet = screen.getByTestId('lona-floating-pet');
    const wrapper = screen.getByTestId('lona-floating-pet-wrapper');
    expect(wrapper).toHaveAttribute('data-corner', 'bottom-right');
    expect(pet.querySelector('img')).toHaveAttribute('src', '/images/lona-pet-3d.png');

    // Secondary mouse button should be ignored
    fireEvent.pointerDown(pet, { pointerType: 'mouse', button: 2, clientX: 1210, clientY: 730, pointerId: 9 });
    expect(useAiAssistantStore.getState().isOpen).toBe(false);

    // Quick click with tiny jitter (< 6px threshold) opens drawer ONLY (without sending any question)
    fireEvent.pointerDown(pet, { pointerType: 'mouse', button: 0, clientX: 1210, clientY: 730, pointerId: 1 });
    dispatchWindowPointer('pointermove', 1212, 731, 1);
    dispatchWindowPointer('pointerup', 1212, 731, 1);
    expect(useAiAssistantStore.getState().isOpen).toBe(true);
    expect(useAiAssistantStore.getState().pendingPrompt).toBeNull();
    expect(screen.queryByTestId('lona-floating-pet')).not.toBeInTheDocument();

    act(() => {
      useAiAssistantStore.getState().closeDrawer();
    });
    const reopenedPet = screen.getByTestId('lona-floating-pet');
    fireEvent.keyDown(reopenedPet, { key: 'Enter' });
    expect(useAiAssistantStore.getState().isOpen).toBe(true);
    expect(useAiAssistantStore.getState().pendingPrompt).toBeNull();

    // Space key & window resize also work
    act(() => {
      useAiAssistantStore.getState().closeDrawer();
    });
    const spacePet = screen.getByTestId('lona-floating-pet');
    fireEvent.keyDown(spacePet, { key: ' ' });
    expect(useAiAssistantStore.getState().isOpen).toBe(true);
    act(() => {
      useAiAssistantStore.getState().closeDrawer();
      window.innerWidth = 390;
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByTestId('lona-floating-pet-wrapper')).toHaveStyle({ width: '54px', height: '54px' });
  });

  it('snaps to nearest of 4 corners when dragged and handles pointercancel safely', () => {
    renderPet('/pos');
    const pet = screen.getByTestId('lona-floating-pet');

    // Start dragging from bottom-right (~1200, 720) towards top-left
    fireEvent.pointerDown(pet, { pointerType: 'mouse', button: 0, clientX: 1220, clientY: 740, pointerId: 2 });
    dispatchWindowPointer('pointermove', 200, 120, 2);

    expect(screen.getByTestId('lona-floating-pet-wrapper')).toHaveAttribute('data-dragging', 'true');
    const dismissZone = screen.getByTestId('lona-pet-dismiss-zone');
    expect(dismissZone).toHaveAttribute('data-over-dismiss', 'false');

    // Move to top-left quadrant (offset dx = -1150, dy = -650 => clamped ~ (50, 70))
    dispatchWindowPointer('pointerup', 70, 90, 2);

    expect(screen.getByTestId('lona-floating-pet-wrapper')).toHaveAttribute('data-corner', 'top-left');
    expect(localStorage.getItem(AI_PET_CORNER_STORAGE_KEY)).toBe('top-left');
    expect(screen.queryByTestId('lona-pet-dismiss-zone')).not.toBeInTheDocument();

    // Verify pointercancel leaves corner unchanged
    fireEvent.pointerDown(screen.getByTestId('lona-floating-pet'), {
      pointerType: 'mouse',
      button: 0,
      clientX: 40,
      clientY: 90,
      pointerId: 3,
    });
    dispatchWindowPointer('pointermove', 500, 400, 3);
    dispatchWindowPointer('pointercancel', 500, 400, 3);
    expect(screen.getByTestId('lona-floating-pet-wrapper')).toHaveAttribute('data-corner', 'top-left');
    expect(screen.getByTestId('lona-floating-pet-wrapper')).toHaveAttribute('data-dragging', 'false');
  });

  it('dismisses pet for 2 hours when dropped onto bottom-center X zone and auto-wakes after 2h', () => {
    vi.useFakeTimers();
    const startNow = new Date('2026-11-29T12:00:00.000Z');
    vi.setSystemTime(startNow);

    const { queryClient, rerender } = renderPet('/pos');
    const pet = screen.getByTestId('lona-floating-pet');

    // Pet origin at bottom-right: (1200, 720), center (1230, 750).
    // Drag dx = -590, dy = 0 moves center right onto dismiss circle (640, 748)!
    fireEvent.pointerDown(pet, { pointerType: 'mouse', button: 0, clientX: 1230, clientY: 750, pointerId: 4 });
    dispatchWindowPointer('pointermove', 640, 750, 4);

    expect(screen.getByTestId('lona-pet-dismiss-zone')).toHaveAttribute('data-over-dismiss', 'true');

    dispatchWindowPointer('pointerup', 640, 750, 4);

    expect(screen.queryByTestId('lona-floating-pet')).not.toBeInTheDocument();
    expect(localStorage.getItem(AI_PET_DISMISSED_UNTIL_STORAGE_KEY)).toBe(
      String(startNow.getTime() + AI_PET_SNOOZE_MS),
    );

    // Toggling petEnabled off -> on wakes Pet immediately without waiting the full 2h
    rerender(
      <QueryProvider client={queryClient}>
        <StoreSettingsContext.Provider value={{ settings: makePublicSettings({ enabled: true, petEnabled: false }) }}>
          <MemoryRouter initialEntries={['/pos']} future={routerFutureFlags}>
            <LonaFloatingPet />
          </MemoryRouter>
        </StoreSettingsContext.Provider>
      </QueryProvider>,
    );
    expect(useAiAssistantStore.getState().petDismissedUntil).toBeNull();
    expect(screen.queryByTestId('lona-floating-pet')).not.toBeInTheDocument();

    rerender(
      <QueryProvider client={queryClient}>
        <StoreSettingsContext.Provider value={{ settings: makePublicSettings({ enabled: true, petEnabled: true }) }}>
          <MemoryRouter initialEntries={['/pos']} future={routerFutureFlags}>
            <LonaFloatingPet />
          </MemoryRouter>
        </StoreSettingsContext.Provider>
      </QueryProvider>,
    );
    expect(screen.getByTestId('lona-floating-pet')).toBeInTheDocument();

    // Snooze again to verify full 2-hour auto-wake timer also still works
    fireEvent.pointerDown(screen.getByTestId('lona-floating-pet'), {
      pointerType: 'mouse',
      button: 0,
      clientX: 1230,
      clientY: 750,
      pointerId: 5,
    });
    dispatchWindowPointer('pointermove', 640, 750, 5);
    dispatchWindowPointer('pointerup', 640, 750, 5);
    expect(screen.queryByTestId('lona-floating-pet')).not.toBeInTheDocument();

    // Still hidden 1 minute before 2 hours elapse
    act(() => {
      vi.advanceTimersByTime(AI_PET_SNOOZE_MS - 60_000);
    });
    expect(screen.queryByTestId('lona-floating-pet')).not.toBeInTheDocument();

    // Automatically reappears right at the 2-hour mark
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByTestId('lona-floating-pet')).toBeInTheDocument();

    // Expired dismissal timestamp in store auto-clears immediately
    act(() => {
      useAiAssistantStore.setState({ petDismissedUntil: Date.now() - 500 });
    });
    expect(useAiAssistantStore.getState().petDismissedUntil).toBeNull();
  });

  it('rotates horizontal module-aware suggestion bubbles with close X button and sends displayed question on bubble click', () => {
    vi.useFakeTimers();
    useAiAssistantStore.getState().setPetCorner('bottom-left');
    renderPet('/inventory');

    // Hidden initially before initial 1.5s delay
    expect(screen.queryByTestId('lona-floating-pet-bubble')).not.toBeInTheDocument();

    // Appears after 1.5s with horizontal w-max card, inventory module suggestion, and flipped to right side
    act(() => {
      vi.advanceTimersByTime(PET_BUBBLE_INITIAL_DELAY_MS);
    });
    const bubbleCard = screen.getByTestId('lona-floating-pet-bubble-card');
    expect(bubbleCard).toHaveClass('w-max');
    const bubble1 = screen.getByTestId('lona-floating-pet-bubble');
    expect(bubble1).toHaveAttribute('data-module', 'inventory');
    expect(bubble1).toHaveAttribute('data-side', 'right');
    const firstQuestion = bubble1.textContent;

    // Clicking the X close button dismisses ONLY the bubble (keeps Pet visible & chat closed)
    fireEvent.click(screen.getByTestId('lona-pet-bubble-close'));
    expect(screen.queryByTestId('lona-floating-pet-bubble')).not.toBeInTheDocument();
    expect(screen.getByTestId('lona-floating-pet')).toBeInTheDocument();
    expect(useAiAssistantStore.getState().isOpen).toBe(false);
    expect(useAiAssistantStore.getState().petDismissedUntil).toBeNull();

    // Hovering directly over the Pet body brings the bubble back; leaving hides it
    const pet = screen.getByTestId('lona-floating-pet');
    fireEvent.mouseEnter(pet);
    expect(screen.getByTestId('lona-floating-pet-bubble')).toBeInTheDocument();
    fireEvent.mouseLeave(pet);
    expect(screen.queryByTestId('lona-floating-pet-bubble')).not.toBeInTheDocument();

    // Wait through 12s show + 5-min rest -> rotates to next suggestion in the module
    act(() => {
      vi.advanceTimersByTime(PET_BUBBLE_SHOW_MS + PET_BUBBLE_REST_MS);
    });
    const bubble2 = screen.getByTestId('lona-floating-pet-bubble');
    expect(bubble2.textContent).not.toBe(firstQuestion);

    // Clicking the suggestion bubble opens drawer AND queues that exact question
    fireEvent.click(bubble2);
    expect(useAiAssistantStore.getState().isOpen).toBe(true);
    expect(bubble2.textContent).toContain(useAiAssistantStore.getState().pendingPrompt!);
  });
});
