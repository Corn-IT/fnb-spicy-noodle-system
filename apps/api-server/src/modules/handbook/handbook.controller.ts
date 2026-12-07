import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { Controller, Get, Header, NotFoundException, Param, StreamableFile, UseGuards } from '@nestjs/common';
import { HandbookArticlesSchema, type HandbookArticle } from '@fnb/shared';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

const contentRoot = new URL('./content/', import.meta.url);
const mediaTypes: Readonly<Record<string, string>> = {
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function loadCatalog() {
  const entries = ['pos.json', 'office.json'].flatMap((file): unknown[] => {
    const entries: unknown = JSON.parse(readFileSync(new URL(file, contentRoot), 'utf8'));
    if (!Array.isArray(entries)) throw new Error(`Expected an array of articles in ${file}`);
    return entries;
  });
  const articles = HandbookArticlesSchema.parse(entries);
  const imageNames = new Set(
    articles.flatMap((article) => article.sections.flatMap(
      (section) => (section.images ?? []).flatMap(({ file, darkFile }) => darkFile ? [file, darkFile] : [file]),
    )),
  );
  return { articles, imageNames };
}

@Controller('api/v1/handbook')
@UseGuards(JwtAuthGuard)
export class HandbookController {
  private catalog?: ReturnType<typeof loadCatalog>;

  @Get()
  @Header('Cache-Control', 'private, no-store')
  getArticles(): HandbookArticle[] {
    this.catalog ??= loadCatalog();
    return this.catalog.articles;
  }

  @Get('images/:file')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async getImage(@Param('file') file: string): Promise<StreamableFile> {
    this.catalog ??= loadCatalog();
    if (!this.catalog.imageNames.has(file)) throw new NotFoundException('Không tìm thấy ảnh hướng dẫn');

    const image = await readFile(new URL(`images/${file}`, contentRoot));
    return new StreamableFile(image, { type: mediaTypes[extname(file)] });
  }
}
