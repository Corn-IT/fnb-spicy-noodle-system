import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  BulkUpdateSystemErrorStatusRequestSchema,
  ListSystemErrorsQuerySchema,
  UpdateSystemErrorStatusRequestSchema,
  type AuthPrincipal,
  type BulkUpdateSystemErrorStatusRequest,
  type BulkUpdateSystemErrorStatusResponse,
  type ListSystemErrorsQuery,
  type SystemErrorIssueDetailResponse,
  type SystemErrorIssueSummary,
  type SystemErrorListResponse,
  type UpdateSystemErrorStatusRequest,
} from '@fnb/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SuperAdminOnly } from '../../common/decorators/permissions.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RbacGuard } from '../../common/guards/rbac.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ErrorTrackingService } from './error-tracking.service';

@Controller('api/v1/system-errors')
@UseGuards(JwtAuthGuard, RbacGuard)
@SuperAdminOnly()
export class SystemErrorsController {
  constructor(
    @Inject(ErrorTrackingService) private readonly errorTracking: ErrorTrackingService,
  ) {}

  @Get()
  listIssues(
    @Query(new ZodValidationPipe(ListSystemErrorsQuerySchema)) query: ListSystemErrorsQuery,
  ): Promise<SystemErrorListResponse> {
    return this.errorTracking.listIssues(query);
  }

  @Get('events/:eventId')
  getEventDetail(
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ): Promise<SystemErrorIssueDetailResponse> {
    return this.errorTracking.getEventDetail(eventId);
  }

  @Get(':issueId')
  getIssueDetail(
    @Param('issueId', ParseUUIDPipe) issueId: string,
    @Query('eventId') eventId?: string,
  ): Promise<SystemErrorIssueDetailResponse> {
    const validEventId =
      eventId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventId)
        ? eventId
        : undefined;
    return this.errorTracking.getIssueDetail(issueId, validEventId);
  }

  @Patch('bulk-status')
  bulkUpdateIssueStatus(
    @Body(new ZodValidationPipe(BulkUpdateSystemErrorStatusRequestSchema)) body: BulkUpdateSystemErrorStatusRequest,
    @CurrentUser() user: AuthPrincipal,
  ): Promise<BulkUpdateSystemErrorStatusResponse> {
    return this.errorTracking.bulkUpdateIssueStatus(body, user.id);
  }

  @Patch(':issueId/status')
  updateIssueStatus(
    @Param('issueId', ParseUUIDPipe) issueId: string,
    @Body(new ZodValidationPipe(UpdateSystemErrorStatusRequestSchema)) body: UpdateSystemErrorStatusRequest,
    @CurrentUser() user: AuthPrincipal,
  ): Promise<SystemErrorIssueSummary> {
    return this.errorTracking.updateIssueStatus(issueId, body, user.id);
  }
}
