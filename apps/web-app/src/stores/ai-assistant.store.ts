import type {
  AiChatTurn,
  AiEngineRoute,
  AiPreferredMode,
  AiQuotaStatus,
} from '@fnb/shared';
import { create } from 'zustand';

export const AI_PREFERRED_MODE_STORAGE_KEY = 'fnb-ai-preferred-mode';
export const AI_PET_CORNER_STORAGE_KEY = 'fnb-ai-pet-corner';
export const AI_PET_DISMISSED_UNTIL_STORAGE_KEY = 'fnb-ai-pet-dismissed-until';
export const AI_PET_SNOOZE_MS = 2 * 60 * 60 * 1000;

export type AiPetCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

const VALID_PET_CORNERS = new Set<AiPetCorner>([
  'bottom-right',
  'bottom-left',
  'top-right',
  'top-left',
]);

function readPersistedPreferredMode(): AiPreferredMode {
  try {
    const raw = window.localStorage.getItem(AI_PREFERRED_MODE_STORAGE_KEY);
    if (raw === 'auto' || raw === 'local' || raw === 'gemini') {
      return raw;
    }
  } catch {
    // Ignore storage unavailability in restricted browser contexts
  }
  return 'auto';
}

function writePersistedPreferredMode(mode: AiPreferredMode): void {
  try {
    window.localStorage.setItem(AI_PREFERRED_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage unavailability
  }
}

function readPersistedPetCorner(): AiPetCorner {
  try {
    const raw = window.localStorage.getItem(AI_PET_CORNER_STORAGE_KEY) as AiPetCorner | null;
    if (raw && VALID_PET_CORNERS.has(raw)) {
      return raw;
    }
  } catch {
    // Ignore storage unavailability in restricted browser contexts
  }
  return 'bottom-right';
}

function writePersistedPetCorner(corner: AiPetCorner): void {
  try {
    window.localStorage.setItem(AI_PET_CORNER_STORAGE_KEY, corner);
  } catch {
    // Ignore storage unavailability
  }
}

function readPersistedPetDismissedUntil(nowMs = Date.now()): number | null {
  try {
    const raw = window.localStorage.getItem(AI_PET_DISMISSED_UNTIL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > nowMs) {
      return parsed;
    }
    window.localStorage.removeItem(AI_PET_DISMISSED_UNTIL_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
  return null;
}

function writePersistedPetDismissedUntil(until: number | null): void {
  try {
    if (until === null) {
      window.localStorage.removeItem(AI_PET_DISMISSED_UNTIL_STORAGE_KEY);
    } else {
      window.localStorage.setItem(AI_PET_DISMISSED_UNTIL_STORAGE_KEY, String(until));
    }
  } catch {
    // Ignore storage unavailability
  }
}

function generateClientSessionId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `web-${Date.now().toString(36)}-${rand}`;
}

export interface AiAssistantUiState {
  isOpen: boolean;
  isExpanded: boolean;
  clientSessionId: string;
  preferredMode: AiPreferredMode;
  petCorner: AiPetCorner;
  petDismissedUntil: number | null;
  pendingPrompt: string | null;
  turns: AiChatTurn[];
  quotaStatus: AiQuotaStatus | null;
  lastRoute: AiEngineRoute | null;
  openDrawer: () => void;
  openDrawerWithPrompt: (prompt: string) => void;
  consumePendingPrompt: () => string | null;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  setOpen: (open: boolean) => void;
  setExpanded: (expanded: boolean) => void;
  setPreferredMode: (mode: AiPreferredMode) => void;
  setPetCorner: (corner: AiPetCorner) => void;
  dismissPetForTwoHours: (nowMs?: number) => void;
  clearPetDismissal: () => void;
  appendExchange: (payload: {
    userTurn: AiChatTurn;
    assistantTurn: AiChatTurn;
    quotaStatus?: AiQuotaStatus;
  }) => void;
  setQuotaStatus: (quotaStatus: AiQuotaStatus | null) => void;
  clearConversation: () => void;
  reset: () => void;
}

const MAX_RENDERED_TURNS = 24;

export const useAiAssistantStore = create<AiAssistantUiState>((set) => ({
  isOpen: false,
  isExpanded: false,
  clientSessionId: generateClientSessionId(),
  preferredMode: readPersistedPreferredMode(),
  petCorner: readPersistedPetCorner(),
  petDismissedUntil: readPersistedPetDismissedUntil(),
  pendingPrompt: null,
  turns: [],
  quotaStatus: null,
  lastRoute: null,

  openDrawer: () => set({ isOpen: true }),
  openDrawerWithPrompt: (prompt) => {
    const trimmed = prompt.trim();
    set({
      isOpen: true,
      pendingPrompt: trimmed || null,
    });
  },
  consumePendingPrompt: () => {
    let consumed: string | null = null;
    set((state) => {
      if (!state.pendingPrompt) return state;
      consumed = state.pendingPrompt;
      return { pendingPrompt: null };
    });
    return consumed;
  },
  closeDrawer: () => set({ isOpen: false }),
  toggleDrawer: () => set((state) => ({ isOpen: !state.isOpen })),
  setOpen: (open) => set({ isOpen: open }),
  setExpanded: (expanded) => set({ isExpanded: expanded }),
  setPreferredMode: (mode) => {
    writePersistedPreferredMode(mode);
    set({ preferredMode: mode });
  },
  setPetCorner: (corner) => {
    writePersistedPetCorner(corner);
    set({ petCorner: corner });
  },
  dismissPetForTwoHours: (nowMs = Date.now()) => {
    const until = nowMs + AI_PET_SNOOZE_MS;
    writePersistedPetDismissedUntil(until);
    set({ petDismissedUntil: until });
  },
  clearPetDismissal: () => {
    writePersistedPetDismissedUntil(null);
    set({ petDismissedUntil: null });
  },

  appendExchange: ({ userTurn, assistantTurn, quotaStatus }) =>
    set((state) => ({
      turns: [...state.turns, userTurn, assistantTurn].slice(-MAX_RENDERED_TURNS),
      quotaStatus: quotaStatus ?? state.quotaStatus,
      lastRoute: assistantTurn.route ?? state.lastRoute,
    })),

  setQuotaStatus: (quotaStatus) => set({ quotaStatus }),

  clearConversation: () =>
    set({
      turns: [],
      clientSessionId: generateClientSessionId(),
      lastRoute: null,
    }),

  reset: () =>
    set({
      isOpen: false,
      isExpanded: false,
      clientSessionId: generateClientSessionId(),
      preferredMode: readPersistedPreferredMode(),
      petCorner: readPersistedPetCorner(),
      petDismissedUntil: readPersistedPetDismissedUntil(),
      pendingPrompt: null,
      turns: [],
      quotaStatus: null,
      lastRoute: null,
    }),
}));
