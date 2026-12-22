import { readFileSync } from 'node:fs';
import { access, readdir, readFile } from 'node:fs/promises';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  HANDBOOK_SURFACES,
  HandbookArticlesSchema,
  UserPermissionsSchema,
  defaultUserPermissions,
  resolveHandbookSection,
  type UserPermissions,
} from '@fnb/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { StoreSettingsService } from '../../store-settings/store-settings.service';
import { handbookContentRoot, loadHandbookCatalog, readImageDimensions } from '../handbook-catalog';
import { HandbookController } from '../handbook.controller';

const HANDBOOK_MANIFEST = JSON.parse(
  readFileSync(new URL('../../../../../../scripts/handbook/manifest.json', import.meta.url), 'utf8'),
) as {
  expectedCounts: { articles: number; sections: number; imageFiles: number };
  modules: Record<string, { articles: string[] }>;
};

const routerSource = readFileSync(
  new URL('../../../../../../apps/web-app/src/router.tsx', import.meta.url),
  'utf8',
);

function extractRegisteredRoutes(source: string): string[] {
  const routes = new Set<string>();
  const touchIdx = source.indexOf("path: 'pos/touch'");
  let touchChildrenStart = -1;
  let touchChildrenEnd = -1;
  if (touchIdx !== -1) {
    const chIdx = source.indexOf('children:', touchIdx);
    const bracketStart = source.indexOf('[', chIdx);
    if (bracketStart !== -1) {
      let depth = 0;
      for (let i = bracketStart; i < source.length; i++) {
        if (source[i] === '[') depth++;
        else if (source[i] === ']') {
          depth--;
          if (depth === 0) {
            touchChildrenStart = bracketStart;
            touchChildrenEnd = i;
            break;
          }
        }
      }
    }
  }

  for (const m of source.matchAll(/\bpath:\s*(['"`])([^'"`]+)\1/g)) {
    const idx = m.index ?? 0;
    const raw = m[2];
    if (raw === '${HANDBOOK_PATH.slice(1)}/:articleId?') {
      routes.add('/handbook');
      routes.add('/handbook/:articleId');
      continue;
    }
    if (raw === '*' || raw === '/q/*' || raw === '/qr/*') continue;

    if (touchChildrenStart !== -1 && idx > touchChildrenStart && idx < touchChildrenEnd) {
      routes.add(`/pos/touch/${raw.startsWith('/') ? raw.slice(1) : raw}`);
    } else {
      routes.add(raw.startsWith('/') ? raw : `/${raw}`);
    }
  }
  return [...routes];
}

function matchRegisteredRoute(route: string, patterns: string[]): boolean {
  const clean = route.replace(/[.,;:!?)]+$/, '');
  return patterns.some((pattern) => {
    if (pattern === clean) return true;
    const regexStr = pattern
      .split('/')
      .map((seg) => (seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      .join('/');
    return new RegExp(`^${regexStr}$`).test(clean);
  });
}

function permissions(modules: Record<string, Record<string, boolean>> = {}): UserPermissions {
  return UserPermissionsSchema.parse({ ...defaultUserPermissions, ...modules });
}

const readerPermissions = { pos: { view: true } };
const accounts = [
  { isSuperAdmin: false, permissions: permissions() },
  { isSuperAdmin: true, permissions: permissions() },
  { isSuperAdmin: false, permissions: permissions(readerPermissions) },
  { isSuperAdmin: false, permissions: permissions({ invoices: { view: true, update: true } }) },
  { isSuperAdmin: false, permissions: permissions({ invoices: { view: true, approve: true } }) },
  { isSuperAdmin: false, permissions: permissions({ pos: { view: true, splitKitchen: true } }) },
  { isSuperAdmin: false, permissions: permissions({ pos: { view: true, checkout: true } }) },
  { isSuperAdmin: false, permissions: permissions({ dashboard: { view: true }, employees: { view: true }, rbac: { view: true } }) },
  { isSuperAdmin: false, permissions: permissions({ paymentQr: { view: true, update: true } }) },
  { isSuperAdmin: false, permissions: permissions({ payroll: { view: true } }) },
  { isSuperAdmin: false, permissions: permissions({ payroll: { view: true, update: true } }) },
  { isSuperAdmin: false, permissions: permissions({ discounts: { view: true } }) },
  { isSuperAdmin: false, permissions: permissions({ discounts: { view: true, delete: true } }) },
  { isSuperAdmin: false, permissions: permissions({ menu: { view: true } }) },
  { isSuperAdmin: false, permissions: permissions({ menu: { view: true, delete: true } }) },
];

const session = (id: number) => `session-${id}`;
const headersFor = (id: number) => ({ authorization: `Bearer ${session(id)}` });
let lonaEnabled = false;

class HandbookHttpTestModule {}
Module({
  controllers: [HandbookController],
  providers: [
    JwtAuthGuard,
    {
      provide: JwtService,
      useValue: {
        verifyAsync: async (sid: string) => {
          if (sid === 'expired') throw Object.assign(new Error('expired'), { name: 'TokenExpiredError' });
          return { sub: sid === 'revoked-session' ? 1 : Number(sid.split('-')[1]), tokenType: 'access', sid };
        },
      },
    },
    {
      provide: PrismaService,
      useValue: {
        user: {
          findUnique: async ({ where: { id } }: { where: { id: number } }) => {
            const account = accounts[id - 1];
            return account ? {
              ...account,
              id,
              employeeId: id,
              username: `handbook-test-${id}`,
              isActive: true,
              activeSessionId: session(id),
              activeSessionAt: new Date(),
            } : null;
          },
        },
      },
    },
    { provide: StoreSettingsService, useValue: { getPublicSettings: async () => ({ aiAssistant: { enabled: lonaEnabled } }) } },
  ],
})(HandbookHttpTestModule);

describe('Handbook staff access', () => {
  let app: INestApplication;
  let baseUrl: string;

  const list = async (id: number) => {
    const response = await fetch(baseUrl, { headers: headersFor(id) });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const payload: unknown = await response.json();
    expect(JSON.stringify(payload)).not.toContain('"access":');
    return HandbookArticlesSchema.parse(payload);
  };

  const imageStatus = async (file: string, id: number) => {
    const response = await fetch(`${baseUrl}/images/${file}`, { headers: headersFor(id) });
    await response.arrayBuffer();
    return response.status;
  };

  beforeAll(async () => {
    app = await NestFactory.create(HandbookHttpTestModule, { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    baseUrl = `${await app.getUrl()}/api/v1/handbook`;
  });

  afterAll(async () => app?.close());

  it('allows personal help and gates Lona for staff with no business permissions', async () => {
    const ids = (await list(1)).map(({ id }) => id);
    expect(ids.sort()).toEqual(['profile', 'start-staff-shift']);
    expect(await imageStatus('guide-b-lona-open.webp', 1)).toBe(403);
    expect((await list(2)).some(({ id }) => id === 'use-lona')).toBe(true);

    lonaEnabled = true;
    try {
      expect((await list(1)).map(({ id }) => id).sort()).toEqual(['profile', 'start-staff-shift', 'use-lona']);
      expect(await imageStatus('guide-b-lona-open.webp', 1)).toBe(200);
    } finally {
      lonaEnabled = false;
    }
  });

  it('lists every article and valid WebP illustration pair across all surfaces for Super Admin with no orphan files', async () => {
    const articles = await list(2);
    expect(articles).toHaveLength(HANDBOOK_MANIFEST.expectedCounts.articles);
    expect(articles.find(({ id }) => id === 'qr-den-thanh-toan')?.sections)
      .toContainEqual(expect.objectContaining({ anchor: 'muc-3-xu-li-goi-them-hoac-doi-i' }));
    expect(articles.find(({ id }) => id === 'correct-paid-invoice')?.sections)
      .toContainEqual(expect.objectContaining({ anchor: 'muc-duiet-va-kiem-lai-so-lieu' }));
    for (const article of articles) {
      const anchors = article.sections.map(({ anchor }) => anchor);
      expect(anchors.every((anchor) => anchor?.startsWith('muc-'))).toBe(true);
      expect(new Set(anchors).size).toBe(anchors.length);
    }
    const files = new Set<string>();
    for (const { sections } of articles) {
      for (const section of sections) {
        const allImageGroups = [
          section.images ?? [],
          ...HANDBOOK_SURFACES.map((surface) => section.variants?.[surface]?.images ?? []),
        ];
        for (const group of allImageGroups) {
          for (const { file, darkFile } of group) {
            if (!darkFile || darkFile === file) throw new Error(`Cặp ảnh không hợp lệ: ${file}`);
            expect(file.endsWith('.webp'), `Expected lossless WebP: ${file}`).toBe(true);
            expect(darkFile.endsWith('.webp'), `Expected lossless WebP dark: ${darkFile}`).toBe(true);
            files.add(file);
            files.add(darkFile);
          }
        }
      }
    }
    expect(files.size).toBeGreaterThan(300);
    await Promise.all([...files].map((file) => access(new URL(`../content/images/${file}`, import.meta.url))));
    const onDisk = (await readdir(new URL('../content/images/', import.meta.url))).filter((name) => !name.startsWith('.'));
    const orphaned = onDisk.filter((name) => !files.has(name));
    expect(orphaned).toEqual([]);
  });

  it('enforces manifest section count, surface parity, valid aspect ratios, and Light/Dark pixel parity across all surfaces', async () => {
    const articles = await list(2);
    expect(articles).toHaveLength(HANDBOOK_MANIFEST.expectedCounts.articles);
    const sectionCount = articles.reduce((sum, article) => sum + article.sections.length, 0);
    expect(sectionCount).toBe(HANDBOOK_MANIFEST.expectedCounts.sections);

    for (const article of articles) {
      for (const section of article.sections) {
        for (const surface of HANDBOOK_SURFACES) {
          const resolved = resolveHandbookSection(section, article.fixedSurface ?? surface);
          const imgs = resolved.images ?? [];
          expect(imgs.length, `${article.id}#${section.title} [${surface}] must have images`).toBeGreaterThan(0);

          if (resolved.availabilityNote) {
            expect(
              imgs.some((im) => Boolean(im.sourceSurface)),
              `${article.id}#${section.title} [${surface}] availabilityNote must include at least one sourceSurface-tagged image`,
            ).toBe(true);
          }

          for (const im of imgs) {
            const lightDims = readImageDimensions(im.file);
            const darkDims = readImageDimensions(im.darkFile ?? '');
            expect(lightDims, `${im.file} dimensions`).toBeDefined();
            expect(darkDims, `${im.darkFile} dimensions`).toBeDefined();
            expect(im.width).toBe(lightDims!.width);
            expect(im.height).toBe(lightDims!.height);
            expect(darkDims, `L/D pixel mismatch on ${im.file}`).toEqual(lightDims);

            const ratio = lightDims!.width / lightDims!.height;
            expect(ratio, `Strip aspect on ${im.file} (${lightDims!.width}x${lightDims!.height})`).toBeLessThanOrEqual(4.2);
            expect(lightDims!.height, `Short height on ${im.file}`).toBeGreaterThanOrEqual(120);

            if (resolved.resolvedSurface === 'desktop-narrow' && !resolved.availabilityNote) {
              expect(
                lightDims!.width,
                `${article.id}#${section.title} [desktop-narrow] wide image ${im.file}`,
              ).toBeLessThanOrEqual(460);
            }
            if (resolved.resolvedSurface === 'touch' && !resolved.availabilityNote && !im.sourceSurface) {
              expect(
                lightDims!.width,
                `${article.id}#${section.title} [touch] oversized image ${im.file}`,
              ).toBeLessThanOrEqual(1040);
              if (lightDims!.width >= 820) {
                const isGenuineTouchFile =
                  im.file.startsWith('guide-pos-touch-') ||
                  im.file.startsWith('guide-t-') ||
                  im.file.startsWith('guide-pos-provisional-touch-') ||
                  im.file.startsWith('guide-pos-checkout-touch-');
                expect(
                  isGenuineTouchFile,
                  `${article.id}#${section.title} [touch] unmapped desktop image ${im.file}`,
                ).toBe(true);
              }
            }
          }
        }
      }
    }
  });

  it('retains an illustration for every section and every surface under minimum grants', async () => {
    type SectionPolicy = 'staff' | 'superAdmin' | 'lona' | string[] | string[][];
    const rules: SectionPolicy[] = [];
    for (const file of ['pos.json', 'office.json']) {
      const entries = JSON.parse(await readFile(new URL(file, handbookContentRoot), 'utf8')) as
        { sections: { access: SectionPolicy }[] }[];
      rules.push(...entries.flatMap(({ sections }) => sections.map(({ access }) => access)));
    }

    const catalog = loadHandbookCatalog();
    const visited = new Set<string>();
    for (const rule of rules) {
      const clauses = typeof rule === 'string' ? [rule] : (Array.isArray(rule[0]) ? rule as string[][] : [rule as string[]]);
      for (const clause of clauses) {
        const key = JSON.stringify(clause);
        if (visited.has(key)) continue;
        visited.add(key);
        const grants: Record<string, Record<string, boolean>> = {};
        if (Array.isArray(clause)) {
          for (const permission of clause) {
            const [module, action] = permission.split('.');
            (grants[module] ??= {})[action] = true;
          }
        }
        const reader = {
          id: 1,
          employeeId: 1,
          username: 'minimum-grant-reader',
          isSuperAdmin: clause === 'superAdmin',
          permissions: permissions(grants),
        };
        const visibleArticles = catalog.forReader(reader, clause === 'lona');
        for (const surface of HANDBOOK_SURFACES) {
          const unillustrated = visibleArticles.flatMap(({ id, sections }) =>
            sections
              .filter((section) => !resolveHandbookSection(section, surface).images?.length)
              .map(({ title }) => `${id} / ${title} (${surface})`),
          );
          expect(unillustrated, `${key} @ ${surface}`).toEqual([]);
        }
      }
    }
  });

  it('separates POS read, kitchen, and checkout across wide, narrow, and touch variants and retains original provisional anchor', async () => {
    const id = 'tam-tinh-va-thanh-toan-tach-mon';
    const reader = await list(3);
    const split = reader.find((article) => article.id === id);
    expect(split?.sections.map(({ anchor }) => anchor)).toEqual(['muc-tam-tinh-theo-phan-mon']);
    expect(split?.sections.flatMap(({ steps }) => steps ?? []).join(' ')).not.toMatch(/Xác nhận thanh toán|Phương thức thanh toán/);
    expect(reader.find(({ id: articleId }) => articleId === 'chuyen-ghep-doi-ban')).toBeUndefined();

    // Provisional images (wide, narrow, touch, light + dark) allowed for pos.view
    for (const file of [
      'guide-pos-split-provisional-dialog.webp',
      'guide-pos-split-provisional-dialog-dark.webp',
      'guide-pos-narrow-split-provisional-entry.webp',
      'guide-pos-narrow-split-provisional-entry-dark.webp',
      'guide-pos-provisional-touch-option.webp',
      'guide-pos-provisional-touch-option-dark.webp',
    ]) {
      expect(await imageStatus(file, 3), file).toBe(200);
    }

    // Split checkout images across ALL 3 surfaces (wide, narrow, touch; light + dark) require pos.checkout
    for (const file of [
      'guide-pos-split-checkout-one.webp',
      'guide-pos-split-checkout-one-dark.webp',
      'guide-pos-narrow-split-checkout-entry.webp',
      'guide-pos-narrow-split-checkout-entry-dark.webp',
      'guide-pos-narrow-split-remaining.webp',
      'guide-pos-narrow-split-remaining-dark.webp',
      'guide-pos-narrow-split-released.webp',
      'guide-pos-narrow-split-released-dark.webp',
      'guide-pos-touch-split-remaining.webp',
      'guide-pos-touch-split-remaining-dark.webp',
      'guide-pos-touch-split-released.webp',
      'guide-pos-touch-split-released-dark.webp',
    ]) {
      expect(await imageStatus(file, 3), `view-only ${file}`).toBe(403);
      expect(await imageStatus(file, 6), `kitchen-only ${file}`).toBe(403);
      expect(await imageStatus(file, 7), `checkout ${file}`).toBe(200);
    }

    for (const file of ['guide-pos-send-to-kitchen-button.webp', 'guide-pos-send-to-kitchen-button-dark.webp']) {
      expect(await imageStatus(file, 6)).toBe(200);
      expect(await imageStatus(file, 3)).toBe(403);
    }
    expect((await list(7)).find((article) => article.id === id)?.sections.length).toBeGreaterThan(1);

    const visibleIds = new Set(reader.map((article) => article.id));
    expect(reader.every(({ related }) => (related ?? []).every((target) => visibleIds.has(target)))).toBe(true);
  });

  it('separates invoice editing from approval and authorizes each direct image', async () => {
    const workflow = 'correct-paid-invoice';
    const edit = (await list(4)).find(({ id }) => id === workflow);
    const approve = (await list(5)).find(({ id }) => id === workflow);
    expect(edit?.sections.some(({ title }) => /gửi yêu cầu/i.test(title))).toBe(true);
    expect(edit?.sections.some(({ title }) => /^duyệt/i.test(title))).toBe(false);
    expect(approve?.sections.some(({ title }) => /^duyệt/i.test(title))).toBe(true);
    expect(approve?.sections.some(({ title }) => /gửi yêu cầu/i.test(title))).toBe(false);
    for (const file of ['guide-a-invoice-review.webp', 'guide-a-invoice-review-dark.webp']) {
      expect(await imageStatus(file, 4)).toBe(403);
      expect(await imageStatus(file, 5)).toBe(200);
    }
  });

  it('blocks privileged dashboards, personnel audit details and other account sessions', async () => {
    const reader = await list(8);
    expect(reader.some(({ id }) => id === 'dashboard')).toBe(true);
    expect(reader.some(({ id }) => id === 'rbac')).toBe(true);

    for (const file of [
      'guide-b-rbac-sessions.webp', 'guide-b-rbac-sessions-dark.webp',
      'guide-b-audit-detail.webp', 'guide-b-audit-detail-dark.webp',
    ]) {
      expect(await imageStatus(file, 8)).toBe(403);
      expect(await imageStatus(file, 2)).toBe(200);
    }
  });

  it('allows the QR account editor to see edit illustrations and blocks the creation form in both themes', async () => {
    expect((await list(9)).some(({ id }) => id === 'payment-qr')).toBe(true);
    for (const file of ['guide-a-payment-limits.webp', 'guide-a-payment-limits-dark.webp']) {
      expect(await imageStatus(file, 9)).toBe(403);
    }
    for (const file of ['guide-a-payment-edit.webp', 'guide-a-payment-edit-dark.webp']) {
      expect(await imageStatus(file, 9)).toBe(200);
    }
  });

  it('applies a permission revocation without issuing a new token for base and variant images', async () => {
    const files = [
      'guide-pos-split-checkout-one-dark.webp',
      'guide-pos-narrow-split-checkout-entry-dark.webp',
      'guide-pos-touch-split-remaining.webp',
    ];
    for (const file of files) {
      expect(await imageStatus(file, 7)).toBe(200);
    }
    const previous = accounts[6].permissions;
    accounts[6].permissions = permissions(readerPermissions);
    try {
      for (const file of files) {
        expect(await imageStatus(file, 7)).toBe(403);
      }
      const split = (await list(7)).find(({ id }) => id === 'tam-tinh-va-thanh-toan-tach-mon');
      expect(split?.sections.map(({ anchor }) => anchor)).toEqual(['muc-tam-tinh-theo-phan-mon']);
    } finally {
      accounts[6].permissions = previous;
    }
  });

  it('keeps image responses private and distinguishes missing rights, files and sessions', async () => {
    const imageUrl = `${baseUrl}/images/guide-pos-split-provisional-dialog-dark.webp`;
    const image = await fetch(imageUrl, { headers: headersFor(3) });
    expect(image.status).toBe(200);
    expect(image.headers.get('cache-control')).toBe('private, no-store');
    expect(image.headers.get('content-type')).toBe('image/webp');
    expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(0);
    for (const url of [baseUrl, imageUrl, `${baseUrl}/images/guide-pos-narrow-split-checkout-entry.webp`]) {
      expect((await fetch(url)).status).toBe(401);
      expect((await fetch(url, { headers: { authorization: 'Bearer revoked-session' } })).status).toBe(401);
      expect((await fetch(url, { headers: { authorization: 'Bearer expired' } })).status).toBe(401);
    }
    expect(await imageStatus('unreferenced-file.webp', 3)).toBe(404);
  });

  it('keeps handbook manifest module coverage, image counts, and in-app routes synced with router.tsx', async () => {
    const articles = await list(2);
    const imageFiles = (await readdir(new URL('images', handbookContentRoot))).filter((name) => name.endsWith('.webp'));
    expect(imageFiles).toHaveLength(HANDBOOK_MANIFEST.expectedCounts.imageFiles);

    const mappedArticles = new Set(Object.values(HANDBOOK_MANIFEST.modules).flatMap((m) => m.articles));
    const catalogIds = new Set(articles.map((a) => a.id));
    expect([...catalogIds].filter((id) => !mappedArticles.has(id))).toEqual([]);
    expect([...mappedArticles].filter((id) => !catalogIds.has(id))).toEqual([]);

    const registeredRoutes = extractRegisteredRoutes(routerSource);
    const routeRegex =
      /(?<![A-Za-z0-9_.:/-])\/(?:pos(?:\/(?:touch(?:\/[a-z0-9:-]+)?|printer))?|dashboard|menu|discounts|invoices|inventory|cashflow|payment-qr|employees|schedules|payroll|master-data|rbac|settings|profile|system-errors|handbook|login|q\/:token)\b/g;
    const mentionedRoutes = new Set<string>();
    for (const article of articles) {
      for (const hit of `${article.summary} ${article.intro ?? ''}`.matchAll(routeRegex)) {
        mentionedRoutes.add(hit[0]);
      }
      for (const sec of article.sections) {
        const text = [sec.summary, ...(sec.steps ?? []), ...(sec.tips ?? []), ...(sec.commonMistakes ?? [])].join(' ');
        for (const hit of text.matchAll(routeRegex)) {
          mentionedRoutes.add(hit[0]);
        }
      }
    }
    expect(mentionedRoutes.size).toBeGreaterThan(0);
    for (const route of mentionedRoutes) {
      expect(matchRegisteredRoute(route, registeredRoutes), `Missing route in router.tsx: ${route}`).toBe(true);
    }
  });

  it('restricts system-errors article and all its images exclusively to Super Admin', async () => {
    const superArticles = await list(2);
    const staffArticles = await list(8);
    expect(superArticles.some(({ id }) => id === 'system-errors')).toBe(true);
    expect(staffArticles.some(({ id }) => id === 'system-errors')).toBe(false);

    for (const file of [
      'guide-a-system-errors-list.webp',
      'guide-a-system-errors-list-dark.webp',
      'guide-m-system-errors-list.webp',
      'guide-m-system-errors-list-dark.webp',
      'guide-b-system-errors-detail.webp',
      'guide-b-system-errors-detail-dark.webp',
      'guide-m-system-errors-detail.webp',
      'guide-m-system-errors-detail-dark.webp',
      'guide-b-system-errors-bulk.webp',
      'guide-b-system-errors-bulk-dark.webp',
      'guide-m-system-errors-bulk.webp',
      'guide-m-system-errors-bulk-dark.webp',
    ]) {
      expect(await imageStatus(file, 2), `superAdmin ${file}`).toBe(200);
      expect(await imageStatus(file, 8), `staff ${file}`).toBe(403);
      expect(await imageStatus(file, 1), `no-perm ${file}`).toBe(403);
    }
  });

  it('separates payroll advances read-only guidance from payroll editing and enforces discounts/menu delete gates', async () => {
    const payrollView = (await list(10)).find(({ id }) => id === 'payroll');
    const payrollEdit = (await list(11)).find(({ id }) => id === 'payroll');
    expect(payrollView?.sections.some(({ title }) => /ứng lương/i.test(title))).toBe(true);
    expect(payrollView?.sections.some(({ title }) => /Sửa dữ liệu lương/i.test(title))).toBe(false);
    expect(payrollEdit?.sections.some(({ title }) => /Sửa dữ liệu lương/i.test(title))).toBe(true);

    for (const file of [
      'guide-b-payroll-advances.webp',
      'guide-b-payroll-advances-dark.webp',
      'guide-m-payroll-advances.webp',
      'guide-m-payroll-advances-dark.webp',
    ]) {
      expect(await imageStatus(file, 10), `payroll.view ${file}`).toBe(200);
      expect(await imageStatus(file, 1), `no-perm ${file}`).toBe(403);
    }
    expect(await imageStatus('guide-b-payroll-edit.webp', 10)).toBe(403);
    expect(await imageStatus('guide-b-payroll-edit.webp', 11)).toBe(200);

    const discView = (await list(12)).find(({ id }) => id === 'discounts');
    const discDel = (await list(13)).find(({ id }) => id === 'discounts');
    expect(discView?.sections.some(({ title }) => /Xoá hoặc lưu trữ/i.test(title))).toBe(false);
    expect(discDel?.sections.some(({ title }) => /Xoá hoặc lưu trữ/i.test(title))).toBe(true);
    for (const file of [
      'guide-b-discount-delete.webp',
      'guide-b-discount-delete-dark.webp',
      'guide-m-discount-delete.webp',
      'guide-m-discount-delete-dark.webp',
      'guide-t-discount-delete.webp',
      'guide-t-discount-delete-dark.webp',
    ]) {
      expect(await imageStatus(file, 12), `discounts.view ${file}`).toBe(403);
      expect(await imageStatus(file, 13), `discounts.delete ${file}`).toBe(200);
    }

    const menuView = (await list(14)).find(({ id }) => id === 'menu');
    const menuDel = (await list(15)).find(({ id }) => id === 'menu');
    expect(menuView?.sections.some(({ title }) => /Xoá hoặc ẩn món/i.test(title))).toBe(false);
    expect(menuDel?.sections.some(({ title }) => /Xoá hoặc ẩn món/i.test(title))).toBe(true);
    for (const file of [
      'guide-b-menu-delete.webp',
      'guide-b-menu-delete-dark.webp',
      'guide-m-menu-delete.webp',
      'guide-m-menu-delete-dark.webp',
      'guide-t-menu-delete.webp',
      'guide-t-menu-delete-dark.webp',
    ]) {
      expect(await imageStatus(file, 14), `menu.view ${file}`).toBe(403);
      expect(await imageStatus(file, 15), `menu.delete ${file}`).toBe(200);
    }
  });
});
