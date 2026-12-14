import { Global, Module } from '@nestjs/common';
import { configuredJwtModule } from '../../common/utils/jwt-module-options';
import { ErrorTrackingService } from './error-tracking.service';
import { SystemErrorsController } from './system-errors.controller';
import { TelemetryController } from './telemetry.controller';

@Global()
@Module({
  imports: [configuredJwtModule()],
  controllers: [TelemetryController, SystemErrorsController],
  providers: [ErrorTrackingService],
  exports: [ErrorTrackingService],
})
export class SystemErrorsModule {}
