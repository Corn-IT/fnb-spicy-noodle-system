import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BRIDGE_VERSION,
  createBridgeServer,
  DEFAULT_ALLOWED_ORIGINS,
  DEFAULT_HOST,
  DEFAULT_PORT,
} from './bridge-core.mjs';

export function resolveDefaultConfigPath() {
  if (process.env.FNB_BRIDGE_CONFIG_PATH && process.env.FNB_BRIDGE_CONFIG_PATH.trim()) {
    return path.resolve(process.env.FNB_BRIDGE_CONFIG_PATH.trim());
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'FnB-CashDrawer-Bridge', 'bridge-config.json');
  }
  return path.join(os.homedir(), '.config', 'fnb-cash-drawer-bridge', 'bridge-config.json');
}

export function loadOrCreateBridgeConfig(configPath = resolveDefaultConfigPath()) {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true });

  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    const host = typeof parsed.host === 'string' && parsed.host.trim() ? parsed.host.trim() : DEFAULT_HOST;
    if (host !== DEFAULT_HOST) {
      throw new Error(`Security violation: host must stay ${DEFAULT_HOST}, got "${host}"`);
    }
    const port =
      Number.isInteger(parsed.port) && parsed.port >= 1 && parsed.port <= 65535
        ? parsed.port
        : DEFAULT_PORT;
    const token =
      typeof parsed.token === 'string' && parsed.token.trim().length >= 16
        ? parsed.token.trim()
        : crypto.randomBytes(32).toString('hex');
    const allowedOrigins =
      Array.isArray(parsed.allowedOrigins) && parsed.allowedOrigins.length > 0
        ? parsed.allowedOrigins
        : DEFAULT_ALLOWED_ORIGINS;

    const normalized = { host, port, token, allowedOrigins };
    if (token !== parsed.token || port !== parsed.port || !Array.isArray(parsed.allowedOrigins)) {
      fs.writeFileSync(configPath, JSON.stringify(normalized, null, 2), { mode: 0o600 });
    }
    return { config: normalized, configPath, created: false };
  }

  const initialConfig = {
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    token: crypto.randomBytes(32).toString('hex'),
    allowedOrigins: DEFAULT_ALLOWED_ORIGINS,
  };
  fs.writeFileSync(configPath, JSON.stringify(initialConfig, null, 2), { mode: 0o600 });
  return { config: initialConfig, configPath, created: true };
}

function main() {
  const printConfig = process.argv.includes('--print-config');
  const { config, configPath, created } = loadOrCreateBridgeConfig();
  const server = createBridgeServer({
    token: config.token,
    allowedOrigins: config.allowedOrigins,
    host: config.host,
    port: config.port,
  });

  server.listen(config.port, config.host, () => {
    const maskedToken = `${config.token.slice(0, 6)}...${config.token.slice(-4)}`;
    console.log(`[FnB Local Bridge v${BRIDGE_VERSION}] Listening at http://${config.host}:${config.port}`);
    console.log(`Config file: ${configPath} (${created ? 'created' : 'loaded'})`);
    console.log(`Allowed origins: ${config.allowedOrigins.join(', ')}`);
    if (printConfig) {
      console.log(`Token: ${config.token}`);
    } else {
      console.log(`Token (masked): ${maskedToken} (read ${configPath} or run with --print-config)`);
    }
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  main();
}
