import {
  DEFAULT_STORE_SETTINGS,
  type PublicStoreSettingsResponse,
  UserPermissionsSchema,
} from '@fnb/shared';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api-client';
import { QueryProvider } from '@/providers/query-provider';
import { useAuthStore } from '@/stores/auth.store';
import { StoreSettingsPage } from '../components/store-settings-page';
import { TouchBottomNavCustomizationPanel } from '../components/touch-bottom-nav-customization-panel';

function renderStoreSettingsAt(initialEntry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <StoreSettingsPage />
      </MemoryRouter>
    </QueryProvider>,
  );
}

describe('TouchBottomNavCustomizationPanel & /settings deep link', () => {
  beforeEach(() => {
    localStorage.clear();
    useAuthStore.getState().setAuth({
      accessToken: 'tok',
      user: {
        id: 1,
        employeeId: 1,
        username: 'admin',
        fullName: 'Quản trị',
        isSuperAdmin: true,
        permissions: UserPermissionsSchema.parse({}),
      },
    });
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clearAuth();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('keeps Bán hàng fixed #1, allows adding/reordering/renaming up to 5 extra tabs, and resets to default', () => {
    function Harness() {
      const [draft, setDraft] = React.useState(() => structuredClone(DEFAULT_STORE_SETTINGS));
      return (
        <TouchBottomNavCustomizationPanel draft={draft} setDraft={setDraft} canUpdate />
      );
    }

    render(<Harness />);

    expect(screen.getByTestId('touch-nav-fixed-pos-row')).toHaveTextContent('Bán hàng');
    expect(screen.getByTestId('touch-nav-fixed-pos-row')).toHaveTextContent('Cố định (#1)');
    expect(screen.getByTestId('touch-nav-live-preview')).toHaveTextContent('Bán hàng');
    expect(screen.getByTestId('touch-nav-live-preview')).toHaveTextContent('Hoá đơn');

    // Add 2 more tabs (3 default + 2 = 5 max) -> remaining add buttons become disabled
    fireEvent.click(screen.getByTestId('touch-nav-add-stock-status'));
    fireEvent.click(screen.getByTestId('touch-nav-add-printer'));
    expect(screen.getByTestId('touch-nav-add-menu')).toBeDisabled();

    // Rename Báo hết món label
    fireEvent.change(screen.getByTestId('touch-nav-label-stock-status'), {
      target: { value: 'Hết món' },
    });
    expect(screen.getByTestId('touch-nav-live-preview')).toHaveTextContent('Hết món');

    // Move stock-status up and remove hub
    fireEvent.click(screen.getByTestId('touch-nav-move-up-stock-status'));
    fireEvent.click(screen.getByTestId('touch-nav-remove-hub'));
    expect(screen.getByTestId('touch-nav-add-hub')).toBeEnabled();

    // Reset restores defaults
    fireEvent.click(screen.getByTestId('touch-nav-reset-btn'));
    expect(screen.queryByTestId('touch-nav-row-stock-status')).not.toBeInTheDocument();
    expect(screen.getByTestId('touch-nav-row-hub')).toBeInTheDocument();
  });

  it('opens Menu & Giao diện tab directly when navigating with ?tab=nav&section=touch-bottom-nav', async () => {
    const settingsPayload: PublicStoreSettingsResponse = {
      ...DEFAULT_STORE_SETTINGS,
      updatedAt: '2026-12-09T02:00:00.000Z',
      assets: { logo: null, favicon: null, qrLogo: null },
    };
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/settings') return settingsPayload;
      if (url === '/api/v1/settings/messages') {
        return { messages: {}, updatedAt: null };
      }
      if (url.startsWith('/api/v1/mdm/lookup')) return [];
      return [];
    });

    renderStoreSettingsAt('/settings?tab=nav&section=touch-bottom-nav');

    expect(
      await screen.findByTestId('touch-bottom-nav-customization-panel'),
    ).toBeInTheDocument();
  });
});
