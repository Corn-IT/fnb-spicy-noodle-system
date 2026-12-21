import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CreateSalaryAdvanceSchema,
  PayrollQuerySchema,
  SalaryAdvanceListQuerySchema,
  UpdateEmployeePayrollSchema,
  UpdatePayrollConfigSchema,
  UpdateSalaryAdvanceSchema,
  type AuthPrincipal,
  type CreateSalaryAdvanceInput,
  type PayrollQuery,
  type SalaryAdvanceListQuery,
  type UpdateEmployeePayrollInput,
  type UpdatePayrollConfigInput,
  type UpdateSalaryAdvanceInput,
} from '@fnb/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RbacGuard } from '../../common/guards/rbac.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PayrollService } from './payroll.service';

@Controller('api/v1/payroll')
@UseGuards(JwtAuthGuard, RbacGuard)
export class PayrollController {
  constructor(@Inject(PayrollService) private readonly payrollService: PayrollService) {}

  @Get()
  @RequirePermission('payroll', 'view')
  getSummary(@Query(new ZodValidationPipe(PayrollQuerySchema)) query: PayrollQuery) {
    return this.payrollService.getPayrollSummary(query);
  }

  @Put('config')
  @RequirePermission('payroll', 'config')
  updateConfig(
    @Body(new ZodValidationPipe(UpdatePayrollConfigSchema)) body: UpdatePayrollConfigInput,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.payrollService.updatePayrollConfig(body, user);
  }

  @Put('employees/:employeeId')
  @RequirePermission('payroll', 'update')
  updateEmployeePayroll(
    @Param('employeeId', ParseIntPipe) employeeId: number,
    @Body(new ZodValidationPipe(UpdateEmployeePayrollSchema)) body: UpdateEmployeePayrollInput,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.payrollService.updateEmployeePayroll(employeeId, body, user);
  }

  @Get('employees/:employeeId/advances')
  @RequirePermission('payroll', 'view')
  listEmployeeAdvances(
    @Param('employeeId', ParseIntPipe) employeeId: number,
    @Query(new ZodValidationPipe(SalaryAdvanceListQuerySchema)) query: SalaryAdvanceListQuery,
  ) {
    return this.payrollService.listEmployeeAdvances(employeeId, query);
  }

  @Post('employees/:employeeId/advances')
  @RequirePermission('payroll', 'update')
  createEmployeeAdvance(
    @Param('employeeId', ParseIntPipe) employeeId: number,
    @Body(new ZodValidationPipe(CreateSalaryAdvanceSchema)) body: CreateSalaryAdvanceInput,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.payrollService.createEmployeeAdvance(employeeId, body, user);
  }

  @Put('advances/:advanceId')
  @RequirePermission('payroll', 'update')
  updateSalaryAdvance(
    @Param('advanceId', ParseIntPipe) advanceId: number,
    @Body(new ZodValidationPipe(UpdateSalaryAdvanceSchema)) body: UpdateSalaryAdvanceInput,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.payrollService.updateSalaryAdvance(advanceId, body, user);
  }

  @Delete('advances/:advanceId')
  @RequirePermission('payroll', 'update')
  deleteSalaryAdvance(
    @Param('advanceId', ParseIntPipe) advanceId: number,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.payrollService.deleteSalaryAdvance(advanceId, user);
  }
}
