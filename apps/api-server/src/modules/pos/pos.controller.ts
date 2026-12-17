import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Header, HttpCode, Inject, Optional, Param, ParseIntPipe, Patch, Post, Put, Query, Req, Res, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ApplyPosDiscountRequestSchema,
  ApproveQrOrderSchema,
  CheckoutOrderRequestSchema,
  CreateDiningTableSchema,
  CreatePosDraftRequestSchema,
  CreatePosOrderSchema,
  CreateQrOrderSchema,
  ErrorCodes,
  LanEscPosPrintRequestSchema,
  ManualCashDrawerRequestSchema,
  PatchOrderItemsSchema,
  POS_PUSH_ALERT_STATE_HEADER,
  ProvisionalBillRequestSchema,
  ReleaseTableForCheckoutRequestSchema,
  ReprintKitchenRequestSchema,
  RestoreDetachedOrderRequestSchema,
  SplitCheckoutOrderRequestSchema,
  SplitKitchenRequestSchema,
  SplitProvisionalBillRequestSchema,
  SubmitPosDraftRequestSchema,
  TableActionRequestSchema,
  UpdateDiningTableSchema,
  UpdatePosDraftRequestSchema,
  UpdateQrSecurityConfigSchema,
  UpgradeQrTokensRequestSchema,
  VoidInvoiceRequestSchema,
  type ApplyPosDiscountRequest,
  type ApproveQrOrderInput,
  type AuthPrincipal,
  type CheckoutOrderRequest,
  type CreateDiningTableInput,
  type CreatePosDraftRequest,
  type CreatePosOrderInput,
  type CreateQrOrderInput,
  type LanEscPosPrintRequest,
  type ManualCashDrawerRequest,
  type PatchOrderItemsInput,
  type ReprintKitchenRequest,
  type SplitCheckoutOrderRequest,
  type SplitProvisionalBillRequest,
  type SubmitPosDraftRequest,
  type TableActionRequest,
  type UpdateDiningTableInput,
  type UpdatePosDraftRequest,
  type UpdateQrSecurityConfigInput,
  type VoidInvoiceRequest,
} from '@fnb/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission, RequirePermission } from '../../common/decorators/permissions.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RbacGuard } from '../../common/guards/rbac.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { QrSecurityService } from '../../common/security/qr-security.service';
import { extractClientIp } from '../../common/security/rate-limit.guard';
import { PosSocketGateway } from '../../gateways/pos-socket.gateway';
import { CashDrawerService } from './cash-drawer.service';
import { decodeEscPosPayload, isReceiptCommandStream } from './escpos-receipt';
import { PosService } from './pos.service';
import { ThermalLanPrintService } from './thermal-lan-print.service';

@Controller('api/v1')
export class PosController {
  private static readonly ttsCache = new Map<string, Buffer>();
  private static readonly MAX_TTS_CACHE = 200;

  constructor(
    @Inject(PosService) private readonly posService: PosService,
    @Optional() @Inject(QrSecurityService) private readonly qrSecurityService?: QrSecurityService,
    @Optional() @Inject(PosSocketGateway) private readonly gateway?: PosSocketGateway,
    @Optional() @Inject(ThermalLanPrintService) private readonly thermalLanPrintService?: ThermalLanPrintService,
    @Optional() @Inject(CashDrawerService) private readonly cashDrawerService?: CashDrawerService,
  ) {}

  @Get('public/tts')
  async synthesizeVietnameseTts(
    @Query('text') rawText: string | undefined,
    @Res() res: Response,
  ) {
    const cleaned = (rawText ?? '')
      .trim()
      .replace(/\b0+(\d+)\b/g, '$1')
      .slice(0, 180);
    if (!cleaned) {
      throw new BadRequestException({ message: 'Nội dung phát thanh không được để trống' });
    }

    const cacheKey = cleaned.toLowerCase();
    let audioBuffer = PosController.ttsCache.get(cacheKey);

    if (!audioBuffer) {
      const ttsUrl = new URL('https://translate.googleapis.com/translate_tts');
      ttsUrl.searchParams.set('ie', 'UTF-8');
      ttsUrl.searchParams.set('q', cleaned);
      ttsUrl.searchParams.set('tl', 'vi');
      ttsUrl.searchParams.set('client', 'tw-ob');

      try {
        const upstream = await fetch(ttsUrl.toString(), {
          signal: AbortSignal.timeout(2500),
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
          },
        });
        if (!upstream.ok) {
          throw new Error(`TTS upstream HTTP ${upstream.status}`);
        }
        const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase();
        if (contentType && !contentType.includes('audio/') && !contentType.includes('octet-stream')) {
          throw new Error(`TTS upstream unexpected content-type: ${contentType}`);
        }
        const arrayBuf = await upstream.arrayBuffer();
        const candidateBuffer = Buffer.from(arrayBuf);
        if (candidateBuffer.length === 0) {
          throw new Error('TTS upstream returned empty payload');
        }
        const headPreview = candidateBuffer.subarray(0, 16).toString('utf8').trimStart();
        if (headPreview.startsWith('<')) {
          throw new Error('TTS upstream returned HTML/XML payload');
        }
        audioBuffer = candidateBuffer;
      } catch {
        throw new ServiceUnavailableException({
          message: 'Không thể kết nối dịch vụ tổng hợp giọng nói trực tuyến',
        });
      }

      if (PosController.ttsCache.size >= PosController.MAX_TTS_CACHE) {
        const oldestKey = PosController.ttsCache.keys().next().value;
        if (oldestKey) PosController.ttsCache.delete(oldestKey);
      }
      PosController.ttsCache.set(cacheKey, audioBuffer);
    }

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(audioBuffer);
  }

  /**
   * Lightweight 1-bit status check called by Service Worker (sw.js) when a Web Push
   * notification arrives after a delay (e.g. Android Doze / iOS Low Power) so phones
   * never ring for an order the cashier has already approved / printed / paid.
   * Exposes zero sensitive order details — only `{ stillPending: boolean }`.
   */
  @Get('public/orders/qr-pending-check')
  async checkQrOrderPending(
    @Query('orderId') rawOrderId?: string,
    @Query('kind') rawKind?: string,
    @Query('batchNo') rawBatchNo?: string,
  ) {
    const orderId = Number(rawOrderId);
    const batchNo = rawBatchNo !== undefined ? Number(rawBatchNo) : undefined;
    return this.posService.checkQrOrderStillPending({
      orderId: Number.isSafeInteger(orderId) && orderId > 0 ? orderId : 0,
      kind: rawKind,
      batchNo: batchNo !== undefined && Number.isSafeInteger(batchNo) && batchNo > 0 ? batchNo : undefined,
    });
  }

  @Post('public/orders/qr')
  async createQrOrder(
    @Body(new ZodValidationPipe(CreateQrOrderSchema)) body: CreateQrOrderInput,
    @Req() req?: Request,
  ) {
    if (this.qrSecurityService) {
      await this.qrSecurityService.verifyGuestQrAccess({
        clientIp: req ? extractClientIp(req) : undefined,
        latitude: body.latitude,
        longitude: body.longitude,
        qrToken: body.qrToken,
      });
    }
    return this.posService.createQrOrder(body);
  }

  @Get('pos/qr-security-config')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'qrSecurity')
  getQrSecurityConfig(@Req() req?: Request) {
    return this.qrSecurityService?.getConfigResponse(req ? extractClientIp(req) : undefined);
  }

  @Put('pos/qr-security-config')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'qrSecurity')
  async updateQrSecurityConfig(
    @Body(new ZodValidationPipe(UpdateQrSecurityConfigSchema)) body: UpdateQrSecurityConfigInput,
    @CurrentUser('id') userId: number,
    @Req() req?: Request,
  ) {
    const updated = await this.qrSecurityService?.updateConfig(
      body,
      req ? extractClientIp(req) : undefined,
      userId,
    );
    this.gateway?.emitStoreSettingsUpdated?.();
    return updated;
  }

  @Get('pos/tables')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'view')
  getTableGrid(@Req() req?: Request) {
    if (req && this.qrSecurityService) {
      this.qrSecurityService.recordPosClientIp(extractClientIp(req));
    }
    return this.posService.getTableGrid(req?.headers?.[POS_PUSH_ALERT_STATE_HEADER] === '1');
  }

  @Post('pos/tables')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'update')
  createTable(
    @Body(new ZodValidationPipe(CreateDiningTableSchema)) body: CreateDiningTableInput,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.createTable(body, userId);
  }

  @Put('pos/tables/:id')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'update')
  updateTable(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(UpdateDiningTableSchema)) body: UpdateDiningTableInput,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.updateTable(id, body, userId);
  }

  @Delete('pos/tables/:id')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'update')
  deleteTable(@Param('id', ParseIntPipe) id: number, @CurrentUser('id') userId: number) {
    return this.posService.deleteTable(id, userId);
  }

  @Post('pos/tables/:id/rotate-qr')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'update')
  rotateTableQr(@Param('id', ParseIntPipe) id: number, @CurrentUser('id') userId: number) {
    return this.posService.rotateTableQr(id, userId);
  }

  @Post('pos/takeaway-qr/rotate')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'update')
  rotateTakeawayQr(@CurrentUser('id') userId: number) {
    return this.posService.rotateTakeawayQr(userId);
  }

  @Post('pos/tables/shorten-qr')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'update')
  shortenLegacyQrTokens(
    @Body(new ZodValidationPipe(UpgradeQrTokensRequestSchema)) _confirmation: unknown,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.shortenLegacyQrTokens(userId);
  }

  @Get('pos/drafts')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'view')
  listPosDrafts() {
    return this.posService.listPosDrafts();
  }

  @Post('pos/drafts')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'create')
  createPosDraft(
    @Body(new ZodValidationPipe(CreatePosDraftRequestSchema)) body: CreatePosDraftRequest,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.createPosDraft(body, userId);
  }

  @Put('pos/drafts/:id')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'update')
  updatePosDraft(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdatePosDraftRequestSchema)) body: UpdatePosDraftRequest,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.updatePosDraft(id, body, userId);
  }

  @Delete('pos/drafts/:id')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'deleteDrafts')
  deletePosDraft(
    @Param('id') id: string,
    @Query('revision', ParseIntPipe) revision: number,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.deletePosDraft(id, revision, userId);
  }

  @Post('pos/drafts/:id/submit')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'create')
  submitPosDraft(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SubmitPosDraftRequestSchema)) body: SubmitPosDraftRequest,
    @CurrentUser('id') cashierId: number,
  ) {
    return this.posService.submitPosDraft(id, body, cashierId);
  }

  @Post('pos/orders')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'create')
  createOrder(
    @Body(new ZodValidationPipe(CreatePosOrderSchema)) body: CreatePosOrderInput,
    @CurrentUser('id') cashierId: number,
  ) {
    return this.posService.createOrder(body, cashierId);
  }

  @Get('pos/orders/:id')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'view')
  getOrder(@Param('id', ParseIntPipe) id: number) {
    return this.posService.getOrder(id);
  }

  @Post('pos/orders/:id/approve')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'update')
  approveQrOrder(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(ApproveQrOrderSchema)) body: ApproveQrOrderInput,
    @CurrentUser('id') cashierId: number,
  ) {
    return this.posService.approveQrOrder(id, body, cashierId);
  }

  @Post('pos/orders/:id/cancel')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'update')
  cancelOrder(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(VoidInvoiceRequestSchema)) body: VoidInvoiceRequest,
    @CurrentUser('id') cashierId: number,
  ) {
    return this.posService.cancelOrder(id, body, cashierId);
  }

  @Patch('pos/orders/:id/items')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'update')
  patchOrderItems(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(PatchOrderItemsSchema)) body: PatchOrderItemsInput,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.patchOrderItems(id, body, userId);
  }

  @Get('pos/orders/:id/provisional-bill')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'view')
  getProvisionalBill(@Param('id', ParseIntPipe) id: number) {
    return this.posService.getProvisionalBill(id);
  }

  @Post('pos/orders/:id/provisional-bill')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'view')
  createProvisionalBill(
    @Param('id', ParseIntPipe) id: number,
    @Body() rawBody: unknown,
    @CurrentUser() actor?: AuthPrincipal,
  ) {
    const normalizedBody = rawBody && typeof rawBody === 'object' ? rawBody : {};
    const parsed = ProvisionalBillRequestSchema.safeParse(normalizedBody);
    if (!parsed.success) {
      throw new BadRequestException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Dữ liệu yêu cầu tạm tính không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }
    if (parsed.data.releaseTable === true) {
      const canRelease = Boolean(
        actor?.isSuperAdmin || actor?.permissions?.pos?.checkout || actor?.permissions?.pos?.tableAction,
      );
      if (!canRelease) {
        throw new ForbiddenException({
          code: ErrorCodes.RBAC_PERMISSION_DENIED,
          message: 'Tài khoản không có quyền giải phóng bàn sang Chờ thanh toán',
        });
      }
    }
    return Object.keys(parsed.data).length > 0
      ? this.posService.createProvisionalBill(id, actor?.id, parsed.data)
      : this.posService.createProvisionalBill(id, actor?.id);
  }

  @Post('pos/orders/:id/release-table')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireAnyPermission(
    { module: 'pos', action: 'checkout' },
    { module: 'pos', action: 'tableAction' },
  )
  releaseTableForCheckout(
    @Param('id', ParseIntPipe) id: number,
    @Body() rawBody: unknown,
    @CurrentUser('id') userId?: number,
  ) {
    const parsed = ReleaseTableForCheckoutRequestSchema.safeParse(
      rawBody && typeof rawBody === 'object' ? rawBody : {},
    );
    if (!parsed.success) {
      throw new BadRequestException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Dữ liệu giải phóng bàn không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }
    return this.posService.releaseTableForCheckout(id, parsed.data, userId);
  }

  @Post('pos/orders/:id/restore-table')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireAnyPermission(
    { module: 'pos', action: 'checkout' },
    { module: 'pos', action: 'tableAction' },
  )
  restoreDetachedOrder(
    @Param('id', ParseIntPipe) id: number,
    @Body() rawBody: unknown,
    @CurrentUser('id') userId?: number,
  ) {
    const parsed = RestoreDetachedOrderRequestSchema.safeParse(
      rawBody && typeof rawBody === 'object' ? rawBody : {},
    );
    if (!parsed.success) {
      throw new BadRequestException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Dữ liệu đưa đơn lại vào bàn không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }
    return this.posService.restoreDetachedOrder(id, parsed.data, userId);
  }

  @Post('pos/orders/:id/merge-into-table')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'tableAction')
  mergeQueuedOrderIntoTable(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId?: number,
  ) {
    return this.posService.mergeQueuedOrderIntoTable(id, userId);
  }

  @Post('pos/orders/:id/split-provisional-bill')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'view')
  createSplitProvisionalBill(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(SplitProvisionalBillRequestSchema)) body: SplitProvisionalBillRequest,
    @CurrentUser('id') userId?: number,
  ) {
    return this.posService.getSplitProvisionalBill(id, body, userId);
  }

  @Post('pos/orders/:id/checkout')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'checkout')
  checkout(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(CheckoutOrderRequestSchema)) body: CheckoutOrderRequest,
    @CurrentUser() actor: AuthPrincipal,
  ) {
    return this.posService.checkout(id, body, actor.id, actor.sessionId);
  }

  @Post('pos/orders/:id/handover')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireAnyPermission(
    { module: 'pos', action: 'update' },
    { module: 'pos', action: 'checkout' },
  )
  handoverTakeawayOrder(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId?: number,
  ) {
    return this.posService.handoverTakeawayOrder(id, userId);
  }

  @Post('pos/orders/:id/undo-handover')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireAnyPermission(
    { module: 'pos', action: 'update' },
    { module: 'pos', action: 'checkout' },
  )
  undoHandoverTakeawayOrder(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId?: number,
  ) {
    return this.posService.undoHandoverTakeawayOrder(id, userId);
  }

  @Post('pos/takeaways/handover-all')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireAnyPermission(
    { module: 'pos', action: 'update' },
    { module: 'pos', action: 'checkout' },
  )
  handoverAllTakeaways(@CurrentUser('id') userId?: number) {
    return this.posService.handoverAllTakeaways(userId);
  }

  @Post('pos/orders/:id/table-hold/release')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireAnyPermission(
    { module: 'pos', action: 'checkout' },
    { module: 'pos', action: 'tableAction' },
  )
  releaseTableHold(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.releaseTableHold(id, userId);
  }

  @Post('pos/orders/:id/table-hold/undo')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireAnyPermission(
    { module: 'pos', action: 'checkout' },
    { module: 'pos', action: 'tableAction' },
  )
  undoTableHold(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.undoTableHold(id, userId);
  }

  @Post('pos/orders/:id/split-checkout')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'checkout')
  splitCheckout(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(SplitCheckoutOrderRequestSchema)) body: SplitCheckoutOrderRequest,
    @CurrentUser() actor: AuthPrincipal,
  ) {
    return this.posService.splitCheckout(id, body, actor.id, actor.sessionId);
  }

  @Post('pos/orders/:id/split-kitchen')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'splitKitchen')
  splitKitchen(
    @Param('id', ParseIntPipe) id: number,
    @Body() rawBody: unknown,
    @CurrentUser('id') userId: number,
  ) {
    const parsed = SplitKitchenRequestSchema.safeParse(
      rawBody && typeof rawBody === 'object' ? rawBody : {},
    );
    if (!parsed.success) {
      throw new BadRequestException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Dữ liệu tách bếp không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }
    return Object.keys(parsed.data).length > 0
      ? this.posService.splitKitchen(id, userId, parsed.data)
      : this.posService.splitKitchen(id, userId);
  }

  @Post('pos/orders/:id/reprint-kitchen')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'splitKitchen')
  reprintKitchen(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(ReprintKitchenRequestSchema)) body: ReprintKitchenRequest,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.reprintKitchen(id, body, userId);
  }

  @Post('pos/orders/:id/table-action')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'tableAction')
  tableAction(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(TableActionRequestSchema)) body: TableActionRequest,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.tableAction(id, body, userId);
  }

  @Get('pos/orders/:id/applicable-discounts')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'checkout')
  getApplicableDiscounts(@Param('id', ParseIntPipe) id: number) {
    return this.posService.getApplicableDiscounts(id);
  }

  @Post('pos/orders/:id/discount')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'checkout')
  applyDiscount(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(ApplyPosDiscountRequestSchema)) body: ApplyPosDiscountRequest,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.posService.applyDiscount(id, body, user);
  }

  @Delete('pos/orders/:id/discount')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'checkout')
  removeDiscount(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
  ) {
    return this.posService.removeDiscount(id, userId);
  }

  @Post('pos/print/lan-escpos')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  async printLanEscPos(
    @Body(new ZodValidationPipe(LanEscPosPrintRequestSchema)) body: LanEscPosPrintRequest,
    @CurrentUser() user: AuthPrincipal,
  ) {
    const canPrint = Boolean(
      user?.isSuperAdmin ||
      user?.permissions?.pos?.view ||
      user?.permissions?.invoices?.view ||
      user?.permissions?.invoices?.reprint ||
      user?.permissions?.settings?.view,
    );
    if (!canPrint) {
      throw new ForbiddenException({
        code: ErrorCodes.RBAC_PERMISSION_DENIED,
        message: 'Tài khoản không có quyền sử dụng máy in nhiệt trên hệ thống',
      });
    }

    const decoded = decodeEscPosPayload(body.payloadBase64);
    if (!decoded) throw new BadRequestException({ message: 'Dữ liệu in ESC/POS không hợp lệ.' });
    if (!isReceiptCommandStream(decoded)) {
      throw new ForbiddenException({
        code: ErrorCodes.RBAC_PERMISSION_DENIED,
        message: 'Dữ liệu chứa lệnh ngoài phạm vi in phiếu.',
      });
    }

    const service = this.thermalLanPrintService ?? new ThermalLanPrintService();
    return service.sendEscPosPayload(body);
  }

  @Post('pos/orders/:id/cash-drawer')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermission('pos', 'checkout')
  releaseCheckoutCashDrawer(@Param('id', ParseIntPipe) id: number, @CurrentUser() actor: AuthPrincipal) {
    if (!this.cashDrawerService) throw new ServiceUnavailableException();
    return this.cashDrawerService.checkout(id, actor);
  }

  @Post('pos/print/cash-drawer')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  releaseManualCashDrawer(
    @Body(new ZodValidationPipe(ManualCashDrawerRequestSchema)) body: ManualCashDrawerRequest,
    @CurrentUser() actor: AuthPrincipal,
  ) {
    if (!this.cashDrawerService) throw new ServiceUnavailableException();
    return this.cashDrawerService.manual(body.driver, actor);
  }
}
