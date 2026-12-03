import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { ThermalPrintProvider } from '@/components/print-slips';
import { Toaster } from '@/components/ui/toast';
import { isGuestQrPath } from '@/hooks/use-display-scale';
import { bootstrapAuthSession } from '@/lib/api-client';
import { AuthRecoveryContext } from '@/lib/auth-recovery-context';
import { pruneStoredQrDrafts } from '@/lib/qr-draft-storage';
import { QueryProvider } from '@/providers/query-provider';
import { SocketProvider } from '@/providers/socket-provider';
import { StoreSettingsProvider } from '@/providers/store-settings-provider';
import { ThemeProvider } from '@/providers/theme-provider';
import { useAiAssistantStore } from '@/stores/ai-assistant.store';
import { AUTH_SESSION_EVENT_KEY, AUTH_STORAGE_KEY, parseAuthSessionEvent, useAuthStore } from '@/stores/auth.store';

function SameBrowserAuthSync({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [restoring, setRestoring] = React.useState(true);

  React.useEffect(() => {
    let recoveryVersion = 0;
    const restore = () => {
      const version = ++recoveryVersion;
      setRestoring(true);
      void bootstrapAuthSession().finally(() => {
        if (version === recoveryVersion) setRestoring(false);
      });
    };

    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // Storage can be disabled on shared terminals.
    }
    pruneStoredQrDrafts();
    const guestPage = isGuestQrPath(window.location.pathname.toLowerCase());
    if (guestPage) setRestoring(false);
    else restore();

    const handleStorageChange = (event: StorageEvent) => {
      if (event.key !== AUTH_SESSION_EVENT_KEY || guestPage) return;
      const change = parseAuthSessionEvent(event.newValue);
      if (!change || event.newValue !== event.storageArea?.getItem(AUTH_SESSION_EVENT_KEY)) return;
      queryClient.clear();
      useAiAssistantStore.getState().reset();
      useAuthStore.getState().clearAuth(null, null, { syncFromPeer: true });
      if (change === 'active') restore();
      else {
        recoveryVersion++;
        setRestoring(false);
      }
    };

    window.addEventListener('storage', handleStorageChange);
    return () => {
      recoveryVersion++;
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [queryClient]);

  return <AuthRecoveryContext.Provider value={restoring}>{children}</AuthRecoveryContext.Provider>;
}

export interface AppProviderProps {
  children: React.ReactNode;
  queryClient?: QueryClient;
}

export function AppProvider({ children, queryClient }: AppProviderProps) {
  return (
    <QueryProvider client={queryClient}>
      <SameBrowserAuthSync>
        <StoreSettingsProvider>
          <ThemeProvider>
            <SocketProvider>
              <ThermalPrintProvider>
                {children}
                <Toaster />
              </ThermalPrintProvider>
            </SocketProvider>
          </ThemeProvider>
        </StoreSettingsProvider>
      </SameBrowserAuthSync>
    </QueryProvider>
  );
}
