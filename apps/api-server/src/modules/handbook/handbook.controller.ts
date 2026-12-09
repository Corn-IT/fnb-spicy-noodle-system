import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import {
  Controller, ForbiddenException, Get, Header, Inject, NotFoundException, Param, StreamableFile, UseGuards,
} from '@nestjs/common';
import { ErrorCodes, type AuthPrincipal, type HandbookArticle } from '@fnb/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { StoreSettingsService } from '../store-settings/store-settings.service';
import { handbookContentRoot, loadHandbookCatalog } from './handbook-catalog';

const mediaTypes: Readonly<Record<string, string>> = {
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

@Controller('api/v1/handbook')
@UseGuards(JwtAuthGuard)
export class HandbookController {
  private readonly catalog = loadHandbookCatalog();

  constructor(@Inject(StoreSettingsService) private readonly storeSettings: StoreSettingsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async getArticles(@CurrentUser() user: AuthPrincipal): Promise<HandbookArticle[]> {
    return this.catalog.forReader(user, await this.lonaEnabled(user, this.catalog.hasLonaHelp));
  }

  @Get('images/:file')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async getImage(@Param('file') file: string, @CurrentUser() user: AuthPrincipal): Promise<StreamableFile> {
    const access = this.catalog.getImage(file);
    if (!access) throw new NotFoundException('Không tìm thấy ảnh hướng dẫn');
    if (!access.canRead(user, await this.lonaEnabled(user, access.requiresLonaSetting))) {
      throw new ForbiddenException({
        code: ErrorCodes.RBAC_PERMISSION_DENIED,
        message: 'Bạn không có quyền xem ảnh hướng dẫn này',
      });
    }

    const image = await readFile(new URL(`images/${file}`, handbookContentRoot));
    return new StreamableFile(image, { type: mediaTypes[extname(file)] });
  }

  private async lonaEnabled(user: AuthPrincipal, needed: boolean): Promise<boolean> {
    if (!needed || user.isSuperAdmin) return false;
    return (await this.storeSettings.getPublicSettings()).aiAssistant.enabled;
  }
}
