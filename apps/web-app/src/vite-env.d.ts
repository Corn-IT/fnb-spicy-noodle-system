/// <reference types="vite/client" />

interface FnbBootGuardApi {
  markMounted: () => void;
  reportFailure: (kind: string, detail?: string) => void;
  isMounted: () => boolean;
  hasFallback?: () => boolean;
  getReloadCountForTests?: () => number;
}

interface Window {
  __fnbBootGuard?: FnbBootGuardApi;
}
