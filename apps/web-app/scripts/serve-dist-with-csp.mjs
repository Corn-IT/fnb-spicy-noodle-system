import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(scriptDir, '..', 'dist');
const port = Number.parseInt(process.env.COMPAT_PREVIEW_PORT || '4179', 10);
const host = '127.0.0.1';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
};

const ROOT_STATIC_FILES = new Set([
  '/sw.js',
  '/manifest.webmanifest',
  '/theme-init.js',
  '/boot-guard.js',
  '/robots.txt',
]);

function buildCspHeader(hostport) {
  return `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; media-src 'self' data: blob:; connect-src 'self' ws://${hostport} wss://${hostport} ws://127.0.0.1:40213 ws://localhost:40213 http://127.0.0.1:40214 http://localhost:40214; worker-src 'self'; manifest-src 'self'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'`;
}

function setBaseSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=(), usb=(), interest-cohort=()');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
}

function resolveSafeFile(urlPathname) {
  let decoded = '/';
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  const normalized = path.posix.normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, '');
  const candidate = path.join(distDir, normalized);
  if (!candidate.startsWith(distDir)) return null;
  return candidate;
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || `${host}:${port}`}`);
  const pathname = reqUrl.pathname;
  const hostport = req.headers.host || `${host}:${port}`;

  setBaseSecurityHeaders(res);

  // Mirror Caddyfile /internal/* hard 404
  if (pathname === '/internal' || pathname.startsWith('/internal/')) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }

  // Immutable hashed assets & audio: strict 404 when missing (never serve index.html!)
  if (pathname.startsWith('/assets/') || pathname.startsWith('/audio/')) {
    const filePath = resolveSafeFile(pathname);
    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Asset Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  // Root static non-HTML files & /images/*
  if (ROOT_STATIC_FILES.has(pathname) || pathname.startsWith('/images/')) {
    const filePath = resolveSafeFile(pathname);
    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Security-Policy', buildCspHeader(hostport));
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  // SPA HTML fallback (strict Caddyfile cache + CSP parity)
  const indexHtmlPath = path.join(distDir, 'index.html');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Content-Security-Policy', buildCspHeader(hostport));
  fs.createReadStream(indexHtmlPath).pipe(res);
});

const indexHtmlFile = path.join(distDir, 'index.html');
if (!fs.existsSync(indexHtmlFile)) {
  console.error(`[compat-server] Missing ${indexHtmlFile}. Run "pnpm --filter @fnb/web-app build:compat" first.`);
  process.exit(1);
}

const assetsDir = path.join(distDir, 'assets');
if (process.env.ALLOW_CROSS_ORIGIN_DIST !== '1' && fs.existsSync(assetsDir)) {
  const jsFiles = fs.readdirSync(assetsDir).filter((file) => file.endsWith('.js'));
  for (const file of jsFiles) {
    const code = fs.readFileSync(path.join(assetsDir, file), 'utf8');
    if (/VITE_API_BASE_URL:\(\(\)=>\{[^}]{0,80}=["'`]https?:\/\/(?:localhost|127\.0\.0\.1):3000/i.test(code)) {
      console.error(
        `[compat-server] Detected baked VITE_API_BASE_URL pointing to localhost:3000 in dist/assets/${file}. ` +
          'Under strict CSP (connect-src \'self\'), API calls will be blocked. ' +
          'Rebuild with "pnpm --filter @fnb/web-app build:compat" (matching Dockerfile.caddy) or set ALLOW_CROSS_ORIGIN_DIST=1.',
      );
      process.exit(1);
    }
  }
}

server.listen(port, host, () => {
  console.log(`[compat-server] Serving ${distDir} at http://${host}:${port} with Caddyfile CSP & Cache-Control parity`);
});
