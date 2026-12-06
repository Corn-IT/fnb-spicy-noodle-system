import { Controller, ForbiddenException, Get, Inject, Param, Query, UseGuards } from '@nestjs/common';
import {
  AuditLogFilterQuerySchema,
  AuditLogScopedQuerySchema,
  AuditModuleSchema,
  ErrorCodes,
  type AuditLogFilterQuery,
  type AuditLogScopedQuery,
  type AuditModule,
  type AuthPrincipal,
} from '@fnb/shared';
import { CurrentUser } from '../decorators/current-user.decorator';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';
import { canViewAuditModule, shouldHideAuditMetadata } from './audit-change.util';
import { AuditLogService } from './audit-log.service';

@Controller('api/v1/audit-logs')
@UseGuards(JwtAuthGuard)
export class AuditLogController {
  constructor(@Inject(AuditLogService) private readonly auditLogService: AuditLogService) {}

  @Get(':module')
  listByModule(
    @Param('module', new ZodValidationPipe(AuditModuleSchema)) module: AuditModule,
    @Query(new ZodValidationPipe(AuditLogScopedQuerySchema)) query: AuditLogScopedQuery,
    @CurrentUser() user: AuthPrincipal,
  ) {
    this.assertModulePermission(module, user);
    return this.auditLogService.list(
      { ...query, module },
      this.listOptions(module, user),
    );
  }

  @Get()
  list(
    @Query(new ZodValidationPipe(AuditLogFilterQuerySchema)) query: AuditLogFilterQuery,
    @CurrentUser() user: AuthPrincipal,
  ) {
    this.assertModulePermission(query.module, user);
    return this.auditLogService.list(query, this.listOptions(query.module, user));
  }

  private listOptions(module: AuditModule, user: AuthPrincipal) {
    return {
      includeClientInfo: user.isSuperAdmin,
      ...(shouldHideAuditMetadata(module, user) ? { includeMetadata: false } : {}),
    };
  }

  private assertModulePermission(module: AuditModule, user: AuthPrincipal): void {
    if (user.isSuperAdmin) return;
    if (module === 'RBAC') {
      throw new ForbiddenException({
        code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED,
        message: 'Chỉ tài khoản Super Admin mới được phép xem nhật ký Phân quyền & Tài khoản',
      });
    }
    if (!canViewAuditModule(module, user)) {
      throw new ForbiddenException('Bạn không có quyền xem lịch sử thao tác của phân hệ này');
    }
  }
}
