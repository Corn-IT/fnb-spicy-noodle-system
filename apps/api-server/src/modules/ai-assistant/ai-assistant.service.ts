import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import type {
  AiActiveEngines,
  AiChatRequest,
  AiChatResponse,
  AiModuleContext,
  AiPersonaProfile,
  AiPreferredMode,
  AiStatusResponse,
  AuthPrincipal,
} from '@fnb/shared';
import {
  ErrorCodes,
  checkGuardrailBlock,
  detectAddressingMode,
  detectSystemDocQuestion,
  matchSemanticIntent,
  parseAiModuleContext,
} from '@fnb/shared';
import { StoreSettingsService } from '../store-settings/store-settings.service';
import { AiSessionMemoryService } from './ai-session-memory.service';
import { GeminiMultiPoolService } from './gemini-multipool.service';
import { LocalAiEngineService } from './local-ai-engine.service';
import { RbacToolPolicyService } from './rbac-tool-policy.service';

@Injectable()
export class AiAssistantService {
  private readonly logger = new Logger(AiAssistantService.name);

  constructor(
    @Inject(StoreSettingsService) private readonly storeSettingsService: StoreSettingsService,
    @Inject(AiSessionMemoryService) private readonly sessionMemory: AiSessionMemoryService,
    @Inject(LocalAiEngineService) private readonly localEngine: LocalAiEngineService,
    @Inject(GeminiMultiPoolService) private readonly geminiPool: GeminiMultiPoolService,
    @Inject(RbacToolPolicyService) private readonly rbacPolicy: RbacToolPolicyService,
  ) {}

  private buildModeSummary(engines: AiActiveEngines): string {
    if (!engines.enabled) return 'Đang tạm tắt bởi Quản trị viên';
    if (engines.localEnabled && engines.geminiEnabled) return '⚡ Cục bộ 0-token + 🤖 Gemini AI';
    if (engines.localEnabled) return '⚡ Chỉ AI Cục bộ (0 token)';
    if (engines.geminiEnabled) return '🤖 Chỉ AI Gemini';
    return '⚠️ Cả 2 động cơ AI đang tạm tắt';
  }

  private buildGreeting(engines: AiActiveEngines, persona: AiPersonaProfile): string {
    if (!engines.enabled) {
      return 'Tính năng Trợ lý AI Lona hiện đang tạm tắt bởi Quản trị viên.';
    }
    if (!engines.localEnabled && !engines.geminiEnabled) {
      return 'Cả 2 động cơ AI Cục bộ và Gemini hiện đang tạm tắt trong Cài đặt.';
    }
    return `Dạ ${persona.botSelf} là Lona AI — ${persona.userCall} cần tra số liệu hay cách dùng POS cứ hỏi ${persona.botSelf} nhé ạ!`;
  }

  async getStatus(
    principal: AuthPrincipal,
    clientSessionId?: string,
    module?: AiModuleContext,
  ): Promise<AiStatusResponse> {
    const activeModule = parseAiModuleContext(module);
    const settings = await this.storeSettingsService.getPublicSettings();
    const activeEngines: AiActiveEngines = settings.aiAssistant;
    const quotaStatus = this.geminiPool.getQuotaStatus(principal);
    const session = this.sessionMemory.getSession(principal.id, clientSessionId);
    const persona = session?.persona ?? detectAddressingMode('');

    return {
      activeEngines,
      modeSummary: this.buildModeSummary(activeEngines),
      canChat: activeEngines.enabled && (activeEngines.localEnabled || activeEngines.geminiEnabled),
      quotaStatus,
      suggestions: activeEngines.enabled
        ? this.rbacPolicy.getSuggestionChips(
            principal,
            activeEngines.geminiEnabled,
            activeModule,
            activeEngines.localEnabled,
          )
        : [],
      greeting: this.buildGreeting(activeEngines, persona),
      sessionTurnCount: Math.floor((session?.turns.length ?? 0) / 2),
      isSuperAdmin: principal.isSuperAdmin,
      activeModule,
    };
  }

  async resetSession(principal: AuthPrincipal, clientSessionId?: string): Promise<{ cleared: boolean }> {
    const cleared = this.sessionMemory.clearSession(principal.id, clientSessionId);
    return { cleared };
  }

  async chat(input: AiChatRequest, principal: AuthPrincipal, now = new Date()): Promise<AiChatResponse> {
    const t0 = Date.now();
    const settings = await this.storeSettingsService.getPublicSettings();
    const activeEngines: AiActiveEngines = settings.aiAssistant;

    if (!activeEngines.enabled) {
      throw new ForbiddenException({
        code: ErrorCodes.AI_ASSISTANT_DISABLED,
        message: 'Tính năng Trợ lý AI Lona hiện đang tạm tắt bởi Quản trị viên.',
      });
    }

    const existingSession = this.sessionMemory.getSession(principal.id, input.clientSessionId, now.getTime());
    const persona = detectAddressingMode(input.message, input.personaHint);
    const quotaBefore = this.geminiPool.getQuotaStatus(principal, now);
    const activeModule = parseAiModuleContext(input.module);
    const suggestions = this.rbacPolicy.getSuggestionChips(
      principal,
      activeEngines.geminiEnabled,
      activeModule,
      activeEngines.localEnabled,
    );
    const preferredMode: AiPreferredMode = input.preferredMode ?? 'auto';

    if (!activeEngines.localEnabled && !activeEngines.geminiEnabled) {
      return {
        reply: `Dạ cả hai nhánh AI Local và AI Gemini hiện đều đang tạm tắt trong Cài đặt, ${persona.userCall} bật lại ít nhất một nhánh tại /settings giúp ${persona.botSelf} ạ.`,
        route: 'engine_disabled',
        intentId: null,
        period: null,
        persona,
        tokensUsed: 0,
        latencyMs: Math.max(1, Date.now() - t0),
        nluMissCandidate: false,
        activeEngines,
        quotaStatus: quotaBefore,
        suggestions,
        modelUsed: null,
        escalatedFromLocalRepeat: false,
      };
    }

    // Respect explicit user mode against Admin hard switches in /settings
    if (preferredMode === 'local' && !activeEngines.localEnabled) {
      return {
        reply: `Dạ nhánh AI Cục bộ hiện đang tạm tắt trong Cài đặt của quán, ${persona.userCall} có thể chuyển sang chế độ Tự động hoặc Gemini AI ngay trên khung chat ạ.`,
        route: 'engine_disabled',
        intentId: null,
        period: null,
        persona,
        tokensUsed: 0,
        latencyMs: Math.max(1, Date.now() - t0),
        nluMissCandidate: false,
        activeEngines,
        quotaStatus: quotaBefore,
        suggestions,
        modelUsed: null,
        escalatedFromLocalRepeat: false,
      };
    }
    if (preferredMode === 'gemini' && !activeEngines.geminiEnabled) {
      return {
        reply: `Dạ nhánh Gemini AI hiện đang tạm tắt trong Cài đặt của quán, ${persona.userCall} có thể chuyển sang chế độ Tự động hoặc Cục bộ ngay trên khung chat ạ.`,
        route: 'engine_disabled',
        intentId: null,
        period: null,
        persona,
        tokensUsed: 0,
        latencyMs: Math.max(1, Date.now() - t0),
        nluMissCandidate: false,
        activeEngines,
        quotaStatus: quotaBefore,
        suggestions,
        modelUsed: null,
        escalatedFromLocalRepeat: false,
      };
    }

    // Layer 1: Zero-token Guardrail always protects before Local or Gemini
    const preGuard = checkGuardrailBlock(input.message);
    if (preGuard.blocked) {
      return {
        reply: preGuard.reason ?? `Dạ ${persona.botSelf} chỉ hỗ trợ thông tin vận hành Quán Mì Cay & hệ thống POS ạ.`,
        route: 'guardrail_block',
        intentId: null,
        period: null,
        persona,
        tokensUsed: 0,
        latencyMs: Math.max(1, Date.now() - t0),
        nluMissCandidate: false,
        activeEngines,
        quotaStatus: quotaBefore,
        suggestions,
        modelUsed: null,
        escalatedFromLocalRepeat: false,
      };
    }

    let escalatedFromLocalRepeat = false;
    let escalationNote: string | null = null;

    // Layer 2: Local NLU & System KB Engine (when enabled and not bypassed by explicit Gemini mode)
    if (preferredMode !== 'gemini' && activeEngines.localEnabled) {
      const localRes = await this.localEngine.tryAnswerLocally({
        message: input.message,
        principal,
        persona,
        slots: existingSession?.slots,
        now,
      });

      if (localRes.handled && localRes.reply && localRes.route) {
        const canAutoEscalate =
          preferredMode === 'auto' &&
          activeEngines.geminiEnabled &&
          quotaBefore.geminiAvailableForUser &&
          localRes.route !== 'rbac_block' &&
          localRes.route !== 'guardrail_block' &&
          this.sessionMemory.hasConsecutiveLocalRepeat(
            principal.id,
            input.clientSessionId,
            localRes.reply,
            2,
            now.getTime(),
          );

        if (canAutoEscalate) {
          escalatedFromLocalRepeat = true;
          escalationNote =
            `Bộ máy AI Cục bộ vừa tạo cùng một câu trả lời lặp lại lần thứ 3 liên tiếp không giải quyết đúng yêu cầu hiện tại ("${localRes.reply.slice(0, 180)}"). Hãy dùng tool truy vấn trực tiếp lại dữ liệu chính xác và trả lời trọng tâm cho câu hỏi mới nhất.`;
          this.logger.log(
            `AI chat loop-breaker mode=auto repeatedLocalRoute=${localRes.route} intent=${localRes.intentId ?? 'meta'} -> escalating to Gemini`,
          );
        } else {
          const latencyMs = Math.max(1, Date.now() - t0);
          this.logger.log(
            `AI chat mode=${preferredMode} route=${localRes.route} intent=${localRes.intentId ?? 'meta'} entities=[${localRes.match?.entities.join(',') ?? ''}] tokens=0 miss=false ms=${latencyMs}`,
          );
          this.sessionMemory.appendInteraction(
            principal.id,
            input.clientSessionId,
            {
              userText: input.message,
              assistantText: localRes.reply,
              route: localRes.route,
              intentId: localRes.intentId ?? null,
              tokensUsed: 0,
              latencyMs,
              persona,
              slots: localRes.updatedSlots,
            },
            now.getTime(),
          );
          return {
            reply: localRes.reply,
            route: localRes.route,
            intentId: localRes.intentId ?? null,
            period: localRes.period ?? null,
            persona,
            tokensUsed: 0,
            latencyMs,
            nluMissCandidate: false,
            activeEngines,
            quotaStatus: quotaBefore,
            suggestions,
            modelUsed: null,
            escalatedFromLocalRepeat: false,
          };
        }
      }
    }

    const semCheck = matchSemanticIntent(input.message);
    const isMissCandidate = !semCheck.guardBlocked && !detectSystemDocQuestion(semCheck.normText);

    // Local-only mode (explicit user choice or admin disabled Gemini): do not call Gemini API
    if (preferredMode === 'local' || !activeEngines.geminiEnabled) {
      if (isMissCandidate) {
        this.sessionMemory.recordMissedIntent(semCheck.normText, input.message, now.getTime());
      }
      const latencyMs = Math.max(1, Date.now() - t0);
      this.logger.log(
        `AI chat mode=${preferredMode} route=engine_disabled intent=none guard=${semCheck.guardId ?? 'none'} entities=[${semCheck.entities.join(',')}] metrics=[${semCheck.metrics.join(',')}] miss=${isMissCandidate} len=${semCheck.normText.length} ms=${latencyMs}`,
      );
      const topExamples = suggestions
        .slice(0, 3)
        .map((s) => `• "${s.prompt}"`)
        .join('\n');
      const reasonPrefix =
        preferredMode === 'local' && activeEngines.geminiEnabled
          ? `Dạ anh/chị đang chọn chế độ **Cục bộ (0 token)** nên ${persona.botSelf} chưa gọi Gemini AI cho câu hỏi cần suy luận sâu này. Anh/chị có thể chuyển sang **Tự động** hoặc **Gemini AI** trên khung chat để xử lý tiếp`
          : `Dạ nhánh AI Gemini hiện đang tạm tắt nên ${persona.botSelf} chỉ xử lý các tra cứu cục bộ 0-token (món bán chạy/chậm, giờ cao điểm, doanh thu, bàn trống, két tiền, hóa đơn, nhân sự, hướng dẫn POS)`;
      return {
        reply:
          `${reasonPrefix}.` +
          (topExamples ? `\n${persona.userCall} thử hỏi trực tiếp theo gợi ý:\n${topExamples}` : ''),
        route: 'engine_disabled',
        intentId: null,
        period: semCheck.period,
        persona,
        tokensUsed: 0,
        latencyMs,
        nluMissCandidate: isMissCandidate,
        activeEngines,
        quotaStatus: quotaBefore,
        suggestions,
        modelUsed: null,
        escalatedFromLocalRepeat: false,
      };
    }

    // Layer 3: Gemini Multi-Pool with RBAC-scoped tools
    const aiRes = await this.geminiPool.generateReply({
      question: input.message,
      principal,
      persona,
      history: existingSession?.turns,
      escalationNote,
      now,
    });
    const latencyMs = Math.max(1, Date.now() - t0);
    const route = aiRes.guardrailBlocked ? 'guardrail_block' : 'gemini';
    this.logger.log(
      `AI chat mode=${preferredMode} route=${route} model=${aiRes.modelUsed ?? 'none'} tokens=${aiRes.tokensUsed} escalated=${escalatedFromLocalRepeat} miss=${isMissCandidate && !aiRes.guardrailBlocked} guard=${semCheck.guardId ?? 'none'} ms=${latencyMs}`,
    );

    if (isMissCandidate && !aiRes.guardrailBlocked) {
      this.sessionMemory.recordMissedIntent(semCheck.normText, input.message, now.getTime());
    }

    if (!aiRes.guardrailBlocked) {
      this.sessionMemory.appendInteraction(
        principal.id,
        input.clientSessionId,
        {
          userText: input.message,
          assistantText: aiRes.reply,
          route,
          intentId: null,
          tokensUsed: aiRes.tokensUsed,
          latencyMs,
          modelUsed: aiRes.modelUsed,
          escalatedFromLocalRepeat,
          persona,
        },
        now.getTime(),
      );
    }

    return {
      reply: aiRes.reply,
      route,
      intentId: null,
      period: semCheck.period,
      persona,
      tokensUsed: aiRes.tokensUsed,
      latencyMs,
      nluMissCandidate: isMissCandidate && !aiRes.guardrailBlocked,
      activeEngines,
      quotaStatus: this.geminiPool.getQuotaStatus(principal, now),
      suggestions,
      modelUsed: aiRes.modelUsed,
      escalatedFromLocalRepeat,
    };
  }
}
