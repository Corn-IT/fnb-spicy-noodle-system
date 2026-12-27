import { describe, expect, it } from 'vitest';

import {
  auditCaddyfile,
  auditCss,
  auditEs5Script,
  auditIndexHtml,
  auditJsAst,
  auditSourceRuntimeApis,
} from '../../../scripts/verify-browser-compat-build.mjs';

describe('verify-browser-compat-build static audit rules', () => {
  it('passes clean ES2019/Chrome71/iOS12.2 JS and flags every forbidden modern AST construct', () => {
    expect(auditJsAst('var a = obj && obj.b; function Foo() {}', 'clean.js')).toEqual([]);

    const badSamples: Array<[string, string]> = [
      ['class A { static { this.x = 1; } }', 'ES2022_CLASS_STATIC_BLOCK'],
      ['class A { #secret = 1; }', 'ES2022_PRIVATE_IDENTIFIER'],
      ['class A { field = 1; }', 'ES2022_CLASS_FIELD'],
      ['var a = 1; a ??= 2;', 'ES2021_LOGICAL_ASSIGNMENT'],
      ['var a = obj?.foo;', 'ES2020_OPTIONAL_CHAINING'],
      ['var a = x ?? y;', 'ES2020_NULLISH_COALESCING'],
      ['var a = 123n;', 'ES2020_BIGINT_LITERAL'],
      ['var re = /(?<=a)b/;', 'ES2018_REGEX_LOOKBEHIND'],
      ['var re = /[a-z]/v;', 'ES2024_REGEX_V_FLAG'],
      ['var re = /abc/d;', 'ES2022_REGEX_D_FLAG'],
      ['var re = new RegExp("(?<!a)b");', 'DYNAMIC_REGEX_LOOKBEHIND'],
      ['var re = new RegExp("abc", "v");', 'DYNAMIC_REGEX_MODERN_FLAG'],
    ];

    for (const [sample, expectedRule] of badSamples) {
      const issues = auditJsAst(sample, 'bad.js');
      expect(issues.some((i: { rule: string }) => i.rule === expectedRule), `Expected ${expectedRule} for: ${sample}`).toBe(true);
    }
  });

  it('enforces strict ES5 syntax on pre-React public scripts', () => {
    expect(auditEs5Script('(function () { try { var x = 1; } catch (_e) {} })();', 'ok.js')).toEqual([]);

    const badEs5: Array<[string, string]> = [
      ['try { x(); } catch {}', 'ES2019_OPTIONAL_CATCH_BINDING'],
      ['let x = 1;', 'ES2015_LET_OR_CONST'],
      ['const x = 1;', 'ES2015_LET_OR_CONST'],
      ['var f = () => 1;', 'ES2015_ARROW_FUNCTION'],
      ['var s = `hi`;', 'ES2015_TEMPLATE_LITERAL'],
      ['class Foo {}', 'ES2015_CLASS'],
      ['var a = { x: 1 }; var b = { ...a };', 'ES2015_SPREAD'],
      ['for (var item of list) {}', 'ES2015_FOR_OF'],
      ['var y = a?.b;', 'ES2020_OPTIONAL_CHAINING'],
      ['var y = a ?? b;', 'ES2020_MODERN_OPERATOR'],
    ];

    for (const [sample, expectedRule] of badEs5) {
      const issues = auditEs5Script(sample, 'bad-es5.js');
      expect(issues.some((i: { rule: string }) => i.rule === expectedRule), `Expected ${expectedRule} for: ${sample}`).toBe(true);
    }
  });

  it('flags unsupported CSS range queries, unexpanded inset, and :is() selectors', () => {
    expect(auditCss('@media (min-width:640px){.a{top:0;right:0;bottom:0;left:0}}', 'ok.css')).toEqual([]);

    expect(auditCss('@media (width>=640px){.a{color:red}}', 'range.css').some((i: { rule: string }) => i.rule === 'CSS_RANGE_MEDIA_QUERY')).toBe(true);
    expect(auditCss('.a{inset:0}', 'inset.css').some((i: { rule: string }) => i.rule === 'CSS_UNEXPANDED_INSET')).toBe(true);
    expect(auditCss(':is([data-pos-touch] .b){padding:0}', 'touch.css').some((i: { rule: string }) => i.rule === 'CSS_IS_TOUCH_UI_SELECTOR')).toBe(true);
    expect(auditCss('html :is([data-viewport-sheet=left]){height:100%}', 'sheet.css').some((i: { rule: string }) => i.rule === 'CSS_IS_VIEWPORT_SHEET_SELECTOR')).toBe(true);
  });

  it('enforces CSP safety, boot-guard, noscript, and QR isolation on index.html', () => {
    const validHtml = `
      <!doctype html>
      <html>
        <head><script src="/theme-init.js"></script><script src="/boot-guard.js"></script></head>
        <body>
          <div id="root"><div data-testid="initial-boot-loader">Đang tải...</div></div>
          <noscript>Bật JS</noscript>
          <script type="module" src="/assets/index-abc.js"></script>
        </body>
      </html>
    `;
    const cleanEntry = 'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f=["assets/main-1.js","assets/main-1.css"]))=>i;';
    expect(auditIndexHtml(validHtml, cleanEntry).issues).toEqual([]);

    const badHtml = '<html><body><script>alert(1)</script><button onclick="x()">x</button><div id="root"></div></body></html>';
    const badEntry = 'm.f=["assets/print-slips-abc.js","assets/touch-shell-xyz.js"]';
    const rules = auditIndexHtml(badHtml, badEntry).issues.map((i: { rule: string }) => i.rule);
    expect(rules).toContain('CSP_INLINE_SCRIPT');
    expect(rules).toContain('CSP_INLINE_EVENT_HANDLER');
    expect(rules).toContain('HTML_MISSING_NOSCRIPT');
    expect(rules).toContain('HTML_MISSING_BOOT_GUARD');
    expect(rules).toContain('HTML_MISSING_INITIAL_LOADER');
    expect(rules).toContain('QR_BOOT_LEAKS_STAFF_CHUNK');
  });

  it('detects broken Caddyfile headers and missing internal/API 404 guards', () => {
    const broken = 'http://{$DOMAIN:localhost} { respond 200 }';
    const rules = auditCaddyfile(broken).map((i: { rule: string }) => i.rule);
    expect(rules).toContain('CADDY_MISSING_HTML_NO_STORE');
    expect(rules).toContain('CADDY_MISSING_PRAGMA_NO_CACHE');
    expect(rules).toContain('CADDY_MISSING_STATIC_ROOT_MATCHER');
    expect(rules).toContain('CADDY_MISSING_IMMUTABLE_STATIC');
    expect(rules).toContain('CADDY_HTTP_MISSING_API_404');
    expect(rules).toContain('CADDY_HTTPS_MISSING_INTERNAL_404');
    expect(rules).toContain('CADDY_MISSING_STRICT_CSP');
  });

  it('flags unguarded modern runtime APIs in app source while allowing browser-polyfills.ts', () => {
    const issues = auditSourceRuntimeApis([
      { path: 'src/lib/browser-polyfills.ts', content: 'crypto.randomUUID();\nstructuredClone(x);' },
      { path: 'src/features/demo/bad.ts', content: 'const id = crypto.randomUUID();\nconst c = structuredClone(obj);\nconst s = AbortSignal.timeout(500);' },
      { path: 'src/features/demo/comment.ts', content: '// crypto.randomUUID() is avoided' },
    ]);
    const rules = issues.map((i: { rule: string }) => i.rule);
    expect(rules).toEqual([
      'SRC_UNGUARDED_RANDOM_UUID',
      'SRC_UNGUARDED_STRUCTURED_CLONE',
      'SRC_UNGUARDED_ABORT_SIGNAL_TIMEOUT',
    ]);
  });
});
