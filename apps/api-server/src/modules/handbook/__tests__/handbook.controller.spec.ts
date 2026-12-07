import { access } from 'node:fs/promises';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { HandbookArticlesSchema } from '@fnb/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { HandbookController } from '../handbook.controller';

class HandbookHttpTestModule {}
Module({
  controllers: [HandbookController],
  providers: [
    JwtAuthGuard,
    {
      provide: JwtService,
      useValue: { verifyAsync: async (sid: string) => ({ sub: 1, tokenType: 'access', sid }) },
    },
    {
      provide: PrismaService,
      useValue: {
        user: {
          findUnique: async () => ({
            id: 1,
            employeeId: 1,
            username: 'handbook-test-staff',
            isActive: true,
            isSuperAdmin: false,
            permissions: {},
            activeSessionId: 'active-session',
            activeSessionAt: new Date(),
          }),
        },
      },
    },
  ],
})(HandbookHttpTestModule);

describe('Handbook staff access', () => {
  let app: INestApplication;
  let baseUrl: string;
  const headers = { authorization: 'Bearer active-session' };

  beforeAll(async () => {
    app = await NestFactory.create(HandbookHttpTestModule, { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    baseUrl = `${await app.getUrl()}/api/v1/handbook`;
  });

  afterAll(async () => app?.close());

  it('serves all articles to a staff member with no feature permissions', async () => {
    const response = await fetch(baseUrl, { headers });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const articles = HandbookArticlesSchema.parse(await response.json());
    expect(articles.some(({ kind }) => kind === 'module')).toBe(true);
    expect(articles.some(({ kind }) => kind === 'workflow')).toBe(true);
    const unillustrated = articles.flatMap(({ id, sections }) =>
      sections.filter(({ images }) => !images?.length).map(({ title }) => `${id} / ${title}`),
    );
    expect(unillustrated).toEqual([]);
  });

  it('requires an active session for both articles and referenced images', async () => {
    const articles = HandbookArticlesSchema.parse(await (await fetch(baseUrl, { headers })).json());
    const files = articles.flatMap(({ sections }) =>
      sections.flatMap(({ images }) => images ?? []),
    );
    expect(files.length).toBeGreaterThan(0);
    const imagePaths = new Set<string>();
    for (const { file, darkFile } of files) {
      if (!darkFile) throw new Error(`Missing dark illustration for ${file}`);
      expect(darkFile).not.toBe(file);
      imagePaths.add(file);
      imagePaths.add(darkFile);
    }
    await Promise.all([...imagePaths].map((file) => access(new URL(`../content/images/${file}`, import.meta.url))));
    const imageUrls = [files[0].file, files[0].darkFile].map((file) => `${baseUrl}/images/${file}`);
    for (const url of imageUrls) {
      const privateImage = await fetch(url, { headers });
      expect(privateImage.status).toBe(200);
      expect(privateImage.headers.get('cache-control')).toBe('private, no-store');
      expect(privateImage.headers.get('content-type')).toMatch(/^image\/(png|jpeg|webp)$/);
      expect((await privateImage.arrayBuffer()).byteLength).toBeGreaterThan(0);
    }

    for (const url of [baseUrl, ...imageUrls]) {
      expect((await fetch(url)).status).toBe(401);
      expect((await fetch(url, { headers: { authorization: 'Bearer revoked-session' } })).status).toBe(401);
    }
    expect((await fetch(`${baseUrl}/images/unreferenced-file.png`, { headers })).status).toBe(404);
  });
});
