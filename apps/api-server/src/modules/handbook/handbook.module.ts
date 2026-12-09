import { Module } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { configuredJwtModule } from '../../common/utils/jwt-module-options';
import { StoreSettingsModule } from '../store-settings/store-settings.module';
import { HandbookController } from './handbook.controller';

@Module({
  imports: [configuredJwtModule(), StoreSettingsModule],
  controllers: [HandbookController],
  providers: [JwtAuthGuard],
})
export class HandbookModule {}
