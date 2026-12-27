import { isChunkLoadErrorMessage } from '@fnb/shared';
import { z } from 'zod';

import {
  installChunkLoadAutoRecovery,
  reloadWithCooldown,
} from '@/lib/app-version-sync';

export interface BootstrapRunnerDeps {
  configureZod?: () => void;
  installRecovery?: () => () => void;
  isChunkError?: (message: string) => boolean;
  reloadOnce?: () => boolean;
  reportBootFailure?: (kind: string, detail?: string) => void;
}

/**
 * Configures Zod in jitless mode (strict CSP safe), installs early chunk auto-recovery,
 * and dynamically imports the application entry while converting any fatal boot failure
 * into a single cooldown-guarded reload or the ES5 boot-guard fallback UI.
 */
export async function bootstrapApplication(
  importer: () => Promise<unknown>,
  deps: BootstrapRunnerDeps = {},
): Promise<boolean> {
  const configureZod = deps.configureZod ?? (() => z.config({ jitless: true }));
  const installRecovery = deps.installRecovery ?? installChunkLoadAutoRecovery;
  const checkChunkError = deps.isChunkError ?? isChunkLoadErrorMessage;
  const reloadOnce = deps.reloadOnce ?? reloadWithCooldown;
  const reportBootFailure =
    deps.reportBootFailure ??
    ((kind: string, detail?: string) => {
      if (typeof window !== 'undefined') {
        window.__fnbBootGuard?.reportFailure(kind, detail);
      }
    });

  // Configure Zod before evaluating any application modules that parse schemas at import time.
  configureZod();
  installRecovery();

  try {
    await importer();
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err ?? 'Failed to bootstrap application');
    const isChunk = checkChunkError(message);
    if (isChunk && reloadOnce()) {
      return false;
    }
    reportBootFailure(isChunk ? 'CHUNK_LOAD_ERROR' : 'RUNTIME_CRASH', message);
    return false;
  }
}
