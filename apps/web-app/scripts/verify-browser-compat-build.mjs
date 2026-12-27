import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

/**
 * Audits emitted JS chunks with TypeScript AST to guarantee syntax stays compatible with
 * iOS 12.2+ (Safari 12.1+), Android Chrome/WebView 71+, Firefox 78+, Edge 79+.
 */
export function auditJsAst(code, filename = 'chunk.js') {
  const issues = [];
  const sf = ts.createSourceFile(filename, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

  function add(rule, node, snippet) {
    issues.push({
      rule,
      file: filename,
      snippet: String(snippet || '').replace(/\s+/g, ' ').trim().slice(0, 100),
    });
  }

  function visit(node) {
    switch (node.kind) {
      case ts.SyntaxKind.ClassStaticBlockDeclaration:
        add('ES2022_CLASS_STATIC_BLOCK', node, code.slice(node.pos, node.pos + 80));
        break;
      case ts.SyntaxKind.PrivateIdentifier:
        add('ES2022_PRIVATE_IDENTIFIER', node, code.slice(Math.max(0, node.pos - 12), node.end + 20));
        break;
      case ts.SyntaxKind.PropertyDeclaration:
        add('ES2022_CLASS_FIELD', node, code.slice(node.pos, node.end));
        break;
      case ts.SyntaxKind.BinaryExpression: {
        const op = node.operatorToken.kind;
        if (
          op === ts.SyntaxKind.QuestionQuestionEqualsToken ||
          op === ts.SyntaxKind.BarBarEqualsToken ||
          op === ts.SyntaxKind.AmpersandAmpersandEqualsToken
        ) {
          add('ES2021_LOGICAL_ASSIGNMENT', node, code.slice(node.pos, node.end));
        } else if (op === ts.SyntaxKind.QuestionQuestionToken) {
          add('ES2020_NULLISH_COALESCING', node, code.slice(node.pos, node.end));
        }
        break;
      }
      case ts.SyntaxKind.QuestionDotToken:
        add('ES2020_OPTIONAL_CHAINING', node, code.slice(Math.max(0, node.pos - 15), node.end + 15));
        break;
      case ts.SyntaxKind.BigIntLiteral:
        add('ES2020_BIGINT_LITERAL', node, node.getText(sf));
        break;
      case ts.SyntaxKind.RegularExpressionLiteral: {
        const text = node.getText(sf);
        const lastSlash = text.lastIndexOf('/');
        const body = text.slice(1, lastSlash);
        const flags = text.slice(lastSlash + 1);
        if (/\(\?<[=!]/.test(body)) {
          add('ES2018_REGEX_LOOKBEHIND', node, text);
        }
        if (flags.includes('v')) {
          add('ES2024_REGEX_V_FLAG', node, text);
        }
        if (flags.includes('d')) {
          add('ES2022_REGEX_D_FLAG', node, text);
        }
        break;
      }
      case ts.SyntaxKind.CallExpression:
      case ts.SyntaxKind.NewExpression: {
        if (node.expression.getText(sf) === 'RegExp' && node.arguments && node.arguments.length > 0) {
          const arg0 = node.arguments[0].getText(sf);
          if (/\(\?<[=!]/.test(arg0)) {
            add('DYNAMIC_REGEX_LOOKBEHIND', node, code.slice(node.pos, node.end));
          }
          if (node.arguments.length > 1) {
            const flagsArg = node.arguments[1].getText(sf);
            if (/["'`][^"'`]*[vd][^"'`]*["'`]/.test(flagsArg)) {
              add('DYNAMIC_REGEX_MODERN_FLAG', node, code.slice(node.pos, node.end));
            }
          }
        }
        break;
      }
      default:
        break;
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return issues;
}

/**
 * Audits pre-React boot scripts (`public/theme-init.js`, `public/boot-guard.js`) for strict ES5 syntax.
 */
export function auditEs5Script(code, filename = 'script.js') {
  const issues = [];
  const sf = ts.createSourceFile(filename, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

  function add(rule, snippet) {
    issues.push({
      rule,
      file: filename,
      snippet: String(snippet || '').replace(/\s+/g, ' ').trim().slice(0, 100),
    });
  }

  function visit(node) {
    switch (node.kind) {
      case ts.SyntaxKind.CatchClause:
        if (!node.variableDeclaration) {
          add('ES2019_OPTIONAL_CATCH_BINDING', code.slice(node.pos, node.pos + 40));
        }
        break;
      case ts.SyntaxKind.VariableDeclarationList:
        if ((node.flags & ts.NodeFlags.Let) !== 0 || (node.flags & ts.NodeFlags.Const) !== 0) {
          add('ES2015_LET_OR_CONST', code.slice(node.pos, node.pos + 60));
        }
        break;
      case ts.SyntaxKind.ArrowFunction:
        add('ES2015_ARROW_FUNCTION', code.slice(node.pos, node.pos + 60));
        break;
      case ts.SyntaxKind.TemplateExpression:
      case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
        add('ES2015_TEMPLATE_LITERAL', code.slice(node.pos, node.end));
        break;
      case ts.SyntaxKind.ClassDeclaration:
      case ts.SyntaxKind.ClassExpression:
        add('ES2015_CLASS', code.slice(node.pos, node.pos + 60));
        break;
      case ts.SyntaxKind.ObjectBindingPattern:
      case ts.SyntaxKind.ArrayBindingPattern:
        add('ES2015_DESTRUCTURING', code.slice(node.pos, node.end));
        break;
      case ts.SyntaxKind.SpreadElement:
      case ts.SyntaxKind.SpreadAssignment:
        add('ES2015_SPREAD', code.slice(node.pos, node.end));
        break;
      case ts.SyntaxKind.ForOfStatement:
        add('ES2015_FOR_OF', code.slice(node.pos, node.pos + 60));
        break;
      case ts.SyntaxKind.QuestionDotToken:
        add('ES2020_OPTIONAL_CHAINING', code.slice(Math.max(0, node.pos - 12), node.end + 12));
        break;
      case ts.SyntaxKind.BinaryExpression:
        if (
          node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
          node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken ||
          node.operatorToken.kind === ts.SyntaxKind.BarBarEqualsToken ||
          node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken
        ) {
          add('ES2020_MODERN_OPERATOR', code.slice(node.pos, node.end));
        }
        break;
      default:
        break;
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return issues;
}

/**
 * Audits emitted CSS for constructs unsupported on older Safari/WebKit (< 16.4) & Chrome (< 104).
 */
export function auditCss(css, filename = 'style.css') {
  const issues = [];
  const rangeMediaMatches = css.match(/@media\s*\([^)]*[<>]=[^)]*\)/g) || [];
  for (const m of rangeMediaMatches) {
    issues.push({ rule: 'CSS_RANGE_MEDIA_QUERY', file: filename, snippet: m });
  }
  const insetMatches = css.match(/(?:^|[;{]\s*)inset\s*:[^;}]+/g) || [];
  for (const m of insetMatches) {
    issues.push({ rule: 'CSS_UNEXPANDED_INSET', file: filename, snippet: m.trim() });
  }
  const isTouchMatches = css.match(/:is\(\s*\[data-pos-touch\]/g) || [];
  for (const m of isTouchMatches) {
    issues.push({ rule: 'CSS_IS_TOUCH_UI_SELECTOR', file: filename, snippet: m });
  }
  const isSheetMatches = css.match(/:is\(\s*\[data-viewport-sheet/g) || [];
  for (const m of isSheetMatches) {
    issues.push({ rule: 'CSS_IS_VIEWPORT_SHEET_SELECTOR', file: filename, snippet: m });
  }
  return issues;
}

/**
 * Audits `dist/index.html` and entry bundle preload list for strict CSP compliance,
 * boot-guard wiring, noscript fallback, and isolation from cashier-only modules.
 */
export function auditIndexHtml(html, entryJsCode = '', filename = 'index.html') {
  const issues = [];

  const scriptTags = html.match(/<script\b[^>]*>/gi) || [];
  for (const tag of scriptTags) {
    if (!/\bsrc\s*=/i.test(tag)) {
      issues.push({ rule: 'CSP_INLINE_SCRIPT', file: filename, snippet: tag });
    }
  }

  const inlineHandlers = html.match(/\bon[a-z]+\s*=\s*["']/gi) || [];
  for (const h of inlineHandlers) {
    issues.push({ rule: 'CSP_INLINE_EVENT_HANDLER', file: filename, snippet: h });
  }

  if (!/<noscript\b/i.test(html)) {
    issues.push({ rule: 'HTML_MISSING_NOSCRIPT', file: filename, snippet: 'Missing <noscript> fallback' });
  }
  if (!/src=["']\/boot-guard\.js["']/i.test(html)) {
    issues.push({ rule: 'HTML_MISSING_BOOT_GUARD', file: filename, snippet: 'Missing /boot-guard.js' });
  }
  if (!/data-testid=["']initial-boot-loader["']/i.test(html)) {
    issues.push({ rule: 'HTML_MISSING_INITIAL_LOADER', file: filename, snippet: 'Missing initial boot loader inside #root' });
  }

  const mapDepsMatch = entryJsCode.match(/m\.f\s*=\s*\[([^\]]+)\]/);
  const preloadedDeps = mapDepsMatch ? JSON.parse(`[${mapDepsMatch[1]}]`) : [];
  const forbiddenQrDeps = ['print-slips', 'touch-shell', 'staff-shell-layout', 'app-shell'];
  for (const dep of preloadedDeps) {
    for (const forbidden of forbiddenQrDeps) {
      if (dep.includes(forbidden)) {
        issues.push({
          rule: 'QR_BOOT_LEAKS_STAFF_CHUNK',
          file: filename,
          snippet: `Entry preload contains cashier chunk: ${dep}`,
        });
      }
    }
  }

  return { issues, preloadedDeps };
}

/**
 * Audits Caddyfile cache, CSP, and endpoint isolation contracts.
 */
export function auditCaddyfile(content, filename = 'Caddyfile') {
  const issues = [];
  if (!/Cache-Control\s+"no-store,\s*no-cache,\s*must-revalidate"/.test(content)) {
    issues.push({ rule: 'CADDY_MISSING_HTML_NO_STORE', file: filename, snippet: 'SPA HTML missing no-store, no-cache, must-revalidate' });
  }
  if (!/Pragma\s+"no-cache"/.test(content)) {
    issues.push({ rule: 'CADDY_MISSING_PRAGMA_NO_CACHE', file: filename, snippet: 'SPA HTML missing Pragma no-cache' });
  }
  if (!/@static_root_files\s*\{[\s\S]*?\/sw\.js[\s\S]*?\/boot-guard\.js[\s\S]*?\}/.test(content)) {
    issues.push({ rule: 'CADDY_MISSING_STATIC_ROOT_MATCHER', file: filename, snippet: '@static_root_files must include /sw.js and /boot-guard.js' });
  }
  if (!/@immutable_static[\s\S]*?Cache-Control\s+"public,\s*max-age=31536000,\s*immutable"/.test(content)) {
    issues.push({ rule: 'CADDY_MISSING_IMMUTABLE_STATIC', file: filename, snippet: 'Missing immutable cache on /assets/*' });
  }
  if (!/http:\/\/\{\$DOMAIN:localhost\}[\s\S]*?@https_only[\s\S]*?\/api[\s\S]*?\/internal[\s\S]*?respond\s+404/.test(content)) {
    issues.push({ rule: 'CADDY_HTTP_MISSING_API_404', file: filename, snippet: 'HTTP site must respond 404 on /api/* and /internal/*' });
  }
  if (!/@internal\s+path\s+\/internal\s+\/internal\/\*[\s\S]*?respond\s+404/.test(content)) {
    issues.push({ rule: 'CADDY_HTTPS_MISSING_INTERNAL_404', file: filename, snippet: 'HTTPS site must respond 404 on /internal/*' });
  }
  if (!/default-src 'none';\s*script-src 'self'/.test(content)) {
    issues.push({ rule: 'CADDY_MISSING_STRICT_CSP', file: filename, snippet: 'Missing strict CSP header' });
  }
  return issues;
}

/**
 * Audits non-test web source files for unguarded modern runtime APIs that break older mobile browsers.
 */
export function auditSourceRuntimeApis(fileEntries) {
  const issues = [];
  const forbiddenPatterns = [
    ['SRC_UNGUARDED_RANDOM_UUID', /\bcrypto\.randomUUID\s*\(/g],
    ['SRC_UNGUARDED_STRUCTURED_CLONE', /\bstructuredClone\s*\(/g],
    ['SRC_UNGUARDED_ABORT_SIGNAL_TIMEOUT', /\bAbortSignal\.timeout\s*\(/g],
    ['SRC_UNGUARDED_PROMISE_WITH_RESOLVERS', /\bPromise\.withResolvers\s*\(/g],
    ['SRC_UNGUARDED_OBJECT_GROUPBY', /\bObject\.groupBy\s*\(/g],
  ];

  for (const entry of fileEntries) {
    if (entry.path.endsWith('browser-polyfills.ts')) continue;
    const lines = entry.content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*(?:\/\/|\*)/.test(line)) continue;
      for (const [rule, regex] of forbiddenPatterns) {
        regex.lastIndex = 0;
        if (regex.test(line)) {
          issues.push({
            rule,
            file: `${entry.path}:${i + 1}`,
            snippet: line.trim().slice(0, 100),
          });
        }
      }
    }
  }
  return issues;
}

function collectSourceFiles(dir, rootDir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      out.push(...collectSourceFiles(full, rootDir));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
      out.push({
        path: path.relative(rootDir, full),
        content: fs.readFileSync(full, 'utf8'),
      });
    }
  }
  return out;
}

export function runFullCompatAudit(options = {}) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const webAppDir = options.webAppDir ?? path.resolve(scriptDir, '..');
  const repoRoot = options.repoRoot ?? path.resolve(webAppDir, '..', '..');
  const distDir = path.join(webAppDir, 'dist');
  const assetsDir = path.join(distDir, 'assets');
  const allIssues = [];

  if (!fs.existsSync(distDir) || !fs.existsSync(assetsDir)) {
    throw new Error(`Build output not found at ${distDir}. Run pnpm --filter @fnb/web-app build first.`);
  }

  const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js')).sort();
  for (const file of jsFiles) {
    const content = fs.readFileSync(path.join(assetsDir, file), 'utf8');
    allIssues.push(...auditJsAst(content, `dist/assets/${file}`));
  }

  const cssFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.css')).sort();
  for (const file of cssFiles) {
    const content = fs.readFileSync(path.join(assetsDir, file), 'utf8');
    allIssues.push(...auditCss(content, `dist/assets/${file}`));
  }

  for (const publicScript of ['theme-init.js', 'boot-guard.js']) {
    const fullPath = path.join(webAppDir, 'public', publicScript);
    if (!fs.existsSync(fullPath)) {
      allIssues.push({ rule: 'PUBLIC_SCRIPT_MISSING', file: `public/${publicScript}`, snippet: 'File does not exist' });
    } else {
      allIssues.push(...auditEs5Script(fs.readFileSync(fullPath, 'utf8'), `public/${publicScript}`));
    }
  }

  const htmlPath = path.join(distDir, 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const entryMatch = html.match(/src="\/assets\/(index-[^"]+\.js)"/);
  const entryFile = entryMatch ? entryMatch[1] : null;
  const entryCode = entryFile ? fs.readFileSync(path.join(assetsDir, entryFile), 'utf8') : '';
  const { issues: htmlIssues, preloadedDeps } = auditIndexHtml(html, entryCode, 'dist/index.html');
  allIssues.push(...htmlIssues);

  const caddyPath = path.join(repoRoot, 'Caddyfile');
  allIssues.push(...auditCaddyfile(fs.readFileSync(caddyPath, 'utf8'), 'Caddyfile'));

  const srcFiles = collectSourceFiles(path.join(webAppDir, 'src'), webAppDir);
  allIssues.push(...auditSourceRuntimeApis(srcFiles));

  const bootFiles = entryFile ? Array.from(new Set([`assets/${entryFile}`, ...preloadedDeps])) : [];
  let bootBytes = 0;
  for (const rel of bootFiles) {
    const full = path.join(distDir, rel);
    if (fs.existsSync(full)) {
      bootBytes += fs.statSync(full).size;
    }
  }

  return {
    issues: allIssues,
    summary: {
      jsFilesScanned: jsFiles.length,
      cssFilesScanned: cssFiles.length,
      srcFilesScanned: srcFiles.length,
      entryFile,
      qrBootFileCount: bootFiles.length,
      qrBootUncompressedBytes: bootBytes,
      qrBootFiles: bootFiles,
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = runFullCompatAudit();
  const kb = (result.summary.qrBootUncompressedBytes / 1024).toFixed(1);
  console.log(
    `[compat-audit] Scanned ${result.summary.jsFilesScanned} JS, ${result.summary.cssFilesScanned} CSS, ${result.summary.srcFilesScanned} src files.`,
  );
  console.log(
    `[compat-audit] Entry=${result.summary.entryFile ?? 'missing'} | Boot preloads=${result.summary.qrBootFileCount} files | Uncompressed=${kb} KB`,
  );
  if (result.issues.length > 0) {
    console.error(`[compat-audit] FAILED with ${result.issues.length} issue(s):`);
    for (const issue of result.issues.slice(0, 40)) {
      console.error(`  - [${issue.rule}] ${issue.file}: ${issue.snippet}`);
    }
    if (result.issues.length > 40) {
      console.error(`  ... and ${result.issues.length - 40} more issue(s)`);
    }
    process.exit(1);
  }
  console.log('[compat-audit] PASSED — 0 compatibility, CSP, ES5, CSS, Caddyfile, or QR isolation issues.');
}
