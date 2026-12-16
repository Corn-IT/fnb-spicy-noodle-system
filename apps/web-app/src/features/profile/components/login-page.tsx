import {
  ActiveSessionConflictDetailsSchema,
  type ActiveSessionConflictDetails,
  ErrorCodes,
  type LoginRequest,
  LoginRequestSchema,
  resolveHttpErrorDefinition,
  StoreAssetKind,
} from '@fnb/shared';
import { AlertCircle, Clock, Lock, ShieldAlert, User, X } from 'lucide-react';
import * as React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ZodError } from 'zod';

import { StoreBrandLogo } from '@/components/store-brand-logo';
import { ThemeSwitcherPopover } from '@/components/theme';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { useAppMessages } from '@/hooks/use-app-messages';
import { useFoodWallpaper } from '@/hooks/use-food-wallpaper';
import { useLoginMutation } from '@/features/profile/api/auth.api';
import { checkForNewAppVersion, performAppNavigation, reloadWithCooldown } from '@/lib/app-version-sync';
import { resolvePosHomePath } from '@/lib/pos-device-mode';
import { buildStoreAssetUrl, useStoreSettings } from '@/hooks/use-store-settings';
import { ApiClientError } from '@/lib/api-client';
import { type AuthNoticeReason, useAuthStore } from '@/stores/auth.store';
import { cn } from '@/utils/cn';

function isVersionSchemaMismatchError(err: unknown): boolean {
  if (err instanceof ZodError) return true;
  if (err instanceof Error && err.name === 'AppVersionMismatchError') return true;
  if (err instanceof Error) {
    const trimmed = err.message.trim();
    if (trimmed.startsWith('[') && trimmed.includes('"code"') && trimmed.includes('"path"')) {
      return true;
    }
  }
  return false;
}

function formatLoginErrorMessage(err: unknown): string {
  if (isVersionSchemaMismatchError(err)) {
    return 'Phiên bản trình duyệt đã cũ so với máy chủ. Vui lòng tải lại trang và đăng nhập lại.';
  }
  return err instanceof Error
    ? err.message
    : 'Tên đăng nhập hoặc mật khẩu không chính xác';
}

function formatKickTimestamp(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

export function LoginPage() {
  const { notify } = useAppMessages();
  const navigate = useNavigate();
  const location = useLocation();
  const loginMutation = useLoginMutation();
  const loginPending = React.useRef(false);
  const { settings } = useStoreSettings();
  const { enabled: wallpaperEnabled } = useFoodWallpaper();
  const logoUrl = buildStoreAssetUrl(StoreAssetKind.LOGO, settings.assets.logo);

  React.useEffect(() => {
    document.title = `Đăng nhập · ${settings.storeName}`;
  }, [settings.storeName]);

  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [totpCode, setTotpCode] = React.useState('');
  const [showTotp, setShowTotp] = React.useState(false);
  const [useRecovery, setUseRecovery] = React.useState(false);
  const [recoveryCode, setRecoveryCode] = React.useState('');
  const [formError, setFormError] = React.useState<string | null>(null);
  const [pendingConflict, setPendingConflict] = React.useState<{
    details: ActiveSessionConflictDetails;
    credentials: LoginRequest;
  } | null>(null);
  const currentUser = useAuthStore((state) => state.user);
  const currentAccessToken = useAuthStore((state) => state.accessToken);
  const storeAuthNotice = useAuthStore((state) => state.authNotice);
  const authNoticeMeta = useAuthStore((state) => state.authNoticeMeta);
  const clearAuthNotice = useAuthStore((state) => state.clearAuthNotice);
  const navAuthNotice = (
    location.state as { authNotice?: AuthNoticeReason; from?: { pathname?: unknown } } | null | undefined
  )?.authNotice;
  const activeAuthNotice = navAuthNotice ?? storeAuthNotice;
  const [noticeDismissed, setNoticeDismissed] = React.useState(false);

  const auth401Def = resolveHttpErrorDefinition({ statusCode: 401 });
  const requestedPathForNotice = (
    location.state as { from?: { pathname?: unknown } } | null | undefined
  )?.from?.pathname;

  const safeDestination = React.useMemo(() => {
    const requestedDestination = (
      location.state as
        | { from?: { pathname?: unknown; search?: unknown; hash?: unknown } }
        | null
        | undefined
    )?.from;
    const pathname = requestedDestination?.pathname;
    const search = requestedDestination?.search;
    const hash = requestedDestination?.hash;
    return typeof pathname === 'string' &&
      pathname.startsWith('/') &&
      !pathname.startsWith('//') &&
      !pathname.includes('\\') &&
      pathname !== '/login'
      ? `${pathname}${typeof search === 'string' ? search : ''}${typeof hash === 'string' ? hash : ''}`
      : null;
  }, [location.state]);
  // Trang mặc định phụ thuộc quyền của tài khoản vừa đăng nhập, nên chỉ tính lúc điều hướng.
  const resolveDestination = React.useCallback(
    () => safeDestination ?? resolvePosHomePath(),
    [safeDestination],
  );

  // Nếu cùng trình duyệt đã có phiên đăng nhập sống và mở lại /login, tự điều hướng về POS để tránh tự đá chính mình.
  React.useEffect(() => {
    if (loginPending.current) return;
    if (currentUser && currentAccessToken && !activeAuthNotice) {
      navigate(resolveDestination(), { replace: true });
    }
  }, [currentUser, currentAccessToken, activeAuthNotice, navigate, resolveDestination]);

  const executeLogin = async (payload: LoginRequest) => {
    if (loginPending.current) return;
    loginPending.current = true;
    setFormError(null);
    try {
      const result = await loginMutation.mutateAsync(payload);
      setPendingConflict(null);
      setPassword('');
      setTotpCode('');
      setRecoveryCode('');
      notify('profile.loginSuccess', {
        variant: 'success',
        vars: { username: payload.username },
      });
      if (result?.recoveryExpiresAt) {
        notify('profile.recoveryLoginReminder', { duration: 10_000 });
      }
      const destination = resolveDestination();
      const versionCheck = await checkForNewAppVersion({ force: true, timeoutMs: 800 });
      if (versionCheck.hasUpdate) {
        performAppNavigation(destination);
        return;
      }
      navigate(destination, { replace: true });
    } catch (err) {
      if (!payload.force && err instanceof ApiClientError && err.code === ErrorCodes.AUTH_SESSION_CONFLICT_ONLINE) {
        const parsedDetails = ActiveSessionConflictDetailsSchema.safeParse(err.details);
        setPendingConflict({
          details: parsedDetails.success ? parsedDetails.data : { username: payload.username },
          credentials: payload,
        });
        return;
      }

      if (isVersionSchemaMismatchError(err)) {
        const destination = resolveDestination();
        const versionCheck = await checkForNewAppVersion({ force: true, timeoutMs: 800 });
        if (versionCheck.hasUpdate && reloadWithCooldown(destination)) {
          return;
        }
      }

      if (err instanceof ApiClientError &&
          (err.code === ErrorCodes.AUTH_MFA_REQUIRED || err.code === ErrorCodes.AUTH_MFA_INVALID)) {
        setShowTotp(true);
        setTotpCode('');
        setRecoveryCode('');
      }
      setPendingConflict(null);
      setFormError(formatLoginErrorMessage(err));
    } finally {
      loginPending.current = false;
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);

    if (loginMutation.isPending) return;
    const factor = useRecovery ? { recoveryCode } : totpCode ? { totpCode } : {};
    const parsed = LoginRequestSchema.safeParse({ username, password, ...factor });
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      setFormError(
        firstIssue?.message ||
          'Vui lòng nhập tên đăng nhập và mật khẩu tối thiểu 6 ký tự',
      );
      return;
    }

    await executeLogin(parsed.data);
  };

  return (
    <div
      data-pos-wallpaper={wallpaperEnabled ? 'enabled' : 'disabled'}
      className={cn(
        'relative grid min-h-dvh w-full grid-rows-[2.5rem_1fr] min-[360px]:grid-rows-[2.5rem_1fr_2.5rem] gap-3 p-4',
        wallpaperEnabled
          ? 'qr-food-wallpaper'
          : 'bg-gradient-to-br from-background via-background to-primary/10',
      )}
    >
      <div className="flex h-10 w-full items-center justify-end">
        <ThemeSwitcherPopover variant="login" testId="login-theme-toggle" />
      </div>
      <div className="flex items-center justify-center">
        <div
          data-testid="login-card"
          className="relative w-full max-w-md rounded-2xl border bg-card/95 p-5 shadow-2xl backdrop-blur-md sm:p-8"
        >
        <div className="mb-6 flex flex-col items-center text-center">
          <StoreBrandLogo
            src={logoUrl}
            storeName={settings.storeName}
            testId="login-brand-logo"
            className="mb-3 h-14 w-14 rounded-xl shadow-md"
            fallbackClassName="text-lg"
          />
          <h1 className="text-2xl font-bold tracking-tight">
            {settings.storeName}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {settings.description || 'Đăng nhập vào hệ thống Bán hàng & Quản trị Vận hành'}
          </p>
        </div>

        {activeAuthNotice && !noticeDismissed ? (
          (() => {
            const isSecurityKick =
              activeAuthNotice === 'SESSION_REPLACED' || activeAuthNotice === 'SESSION_REVOKED';
            const kickedTime = formatKickTimestamp(authNoticeMeta?.at);

            const noticeTitle =
              activeAuthNotice === 'SESSION_REPLACED'
                ? '401 — Phiên làm việc đã kết thúc do có đăng nhập mới'
                : activeAuthNotice === 'SESSION_REVOKED'
                  ? authNoticeMeta?.reason === 'PASSWORD_CHANGED'
                    ? '401 — Mật khẩu vừa được thay đổi'
                    : authNoticeMeta?.reason === 'ACCOUNT_DISABLED'
                      ? '401 — Tài khoản vừa bị tạm khoá'
                      : authNoticeMeta?.reason === 'MFA_CHANGED'
                        ? '401 — Cài đặt xác thực hai bước vừa thay đổi'
                        : '401 — Phiên đăng nhập đã bị Quản trị viên thu hồi'
                  : activeAuthNotice === 'SESSION_EXPIRED'
                    ? '401 — Phiên đăng nhập đã hết hạn hoặc bị thu hồi'
                    : '401 — Yêu cầu đăng nhập để tiếp tục';

            const noticeDescription =
              activeAuthNotice === 'SESSION_REPLACED'
                ? `Tài khoản này vừa được đăng nhập ở một trình duyệt hoặc thiết bị khác${kickedTime ? ` lúc ${kickedTime}` : ''}. Mỗi tài khoản chỉ được hoạt động trên 1 trình duyệt; nếu không phải bạn thao tác, hãy báo Quản lý kiểm tra lịch sử và đổi mật khẩu ngay.`
                : activeAuthNotice === 'SESSION_REVOKED'
                  ? authNoticeMeta?.reason === 'PASSWORD_CHANGED'
                    ? `Mật khẩu tài khoản vừa được cập nhật${kickedTime ? ` lúc ${kickedTime}` : ''}. Vui lòng đăng nhập lại bằng mật khẩu mới.`
                    : authNoticeMeta?.reason === 'ACCOUNT_DISABLED'
                      ? `Tài khoản hiện đang tạm ngưng hoạt động${kickedTime ? ` (từ lúc ${kickedTime})` : ''}. Vui lòng liên hệ Quản lý để được kiểm tra.`
                      : authNoticeMeta?.reason === 'MFA_CHANGED'
                        ? 'Vui lòng đăng nhập lại theo cài đặt xác thực hai bước hiện tại của tài khoản.'
                        : `Phiên làm việc trên máy này đã bị Quản trị viên chấm dứt từ xa${kickedTime ? ` lúc ${kickedTime}` : ''}. Vui lòng đăng nhập lại hoặc liên hệ Quản lý.`
                  : activeAuthNotice === 'SESSION_EXPIRED'
                    ? auth401Def.defaultDescription
                    : `Bạn cần đăng nhập tài khoản nhân viên trước khi mở ${typeof requestedPathForNotice === 'string' && requestedPathForNotice.startsWith('/') ? requestedPathForNotice : 'trang nội bộ'}. Đăng nhập xong hệ thống sẽ tự chuyển lại.`;

            return (
              <div
                role="status"
                data-testid="login-401-notice"
                className={cn(
                  'mb-5 flex items-start gap-2.5 rounded-xl border p-3 text-left text-xs',
                  isSecurityKick
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-900 dark:text-rose-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200',
                )}
              >
                <AlertCircle
                  className={cn(
                    'mt-0.5 h-4 w-4 shrink-0',
                    isSecurityKick
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-600 dark:text-amber-400',
                  )}
                />
                <div className="flex-1 space-y-0.5 leading-relaxed">
                  <div className="font-bold">{noticeTitle}</div>
                  <p
                    className={cn(
                      isSecurityKick
                        ? 'text-rose-800/90 dark:text-rose-200/90'
                        : 'text-amber-800/90 dark:text-amber-200/90',
                    )}
                  >
                    {noticeDescription}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Đóng thông báo"
                  onClick={() => {
                    setNoticeDismissed(true);
                    clearAuthNotice();
                  }}
                  className={cn(
                    '-mr-1.5 -mt-1.5 inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg sm:mr-0 sm:mt-0 xl:min-h-7 xl:min-w-7',
                    isSecurityKick
                      ? 'text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'
                      : 'text-amber-700 hover:bg-amber-500/20 dark:text-amber-300',
                  )}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })()
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <label
              htmlFor="login-username"
              className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
            >
              Tên đăng nhập
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                id="login-username"
                name="username"
                autoComplete="username"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setTotpCode('');
                  setRecoveryCode('');
                  setUseRecovery(false);
                  setShowTotp(false);
                }}
                className="pl-9 h-11 lg:h-9"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="login-password"
              className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
            >
              Mật khẩu
            </label>
            <PasswordInput
              id="login-password"
              name="password"
              autoComplete="current-password"
              aria-describedby="login-password-hint"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              leftIcon={<Lock className="h-4 w-4" />}
              toggleTestId="toggle-login-password"
            />
            <p id="login-password-hint" className="text-xs text-muted-foreground">
              Tối thiểu 6 ký tự.
            </p>
          </div>

          {showTotp ? (
            <div className="space-y-1.5">
              <label htmlFor="login-factor" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {useRecovery ? 'Mã dự phòng' : 'Mã xác thực 6 chữ số'}
              </label>
              <Input
                id="login-factor"
                name={useRecovery ? 'recoveryCode' : 'totpCode'}
                autoComplete={useRecovery ? 'off' : 'one-time-code'}
                inputMode={useRecovery ? 'text' : 'numeric'}
                maxLength={useRecovery ? 35 : undefined}
                className="h-11 lg:h-9"
                value={useRecovery ? recoveryCode : totpCode}
                onChange={(event) => useRecovery
                  ? setRecoveryCode(event.target.value)
                  : setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              />
              <Button type="button" variant="link" className="min-h-11 px-0" disabled={loginMutation.isPending} onClick={() => {
                setUseRecovery(!useRecovery);
                setTotpCode('');
                setRecoveryCode('');
                setFormError(null);
              }}>
                {useRecovery ? 'Dùng ứng dụng xác thực' : 'Dùng mã dự phòng'}
              </Button>
            </div>
          ) : null}

          {formError ? (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-300"
            >
              {formError}
            </div>
          ) : null}

          <Button
            type="submit"
            className="w-full h-11 lg:h-10"
            disabled={loginMutation.isPending}
          >
            {loginMutation.isPending ? 'Đang xác thực...' : 'Đăng nhập Quầy POS'}
          </Button>
        </form>
        </div>
      </div>
      <div aria-hidden="true" className="hidden h-10 min-[360px]:block" />

      <Dialog
        open={Boolean(pendingConflict)}
        onOpenChange={(open) => {
          if (!open && !loginMutation.isPending) {
            setPendingConflict(null);
          }
        }}
      >
        <DialogContent data-testid="login-session-conflict-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
              <ShieldAlert className="h-5 w-5 shrink-0" />
              <span>Tài khoản đang hoạt động ở nơi khác</span>
            </DialogTitle>
            <DialogDescription>
              Tài khoản <span className="font-semibold text-foreground">@{pendingConflict?.details.username}</span>{' '}
              hiện đang mở kết nối trực tuyến trên một trình duyệt hoặc thiết bị khác.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-sm">
            {pendingConflict?.details.startedAt ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-muted/40 p-3 text-xs">
                <span className="inline-flex items-center gap-2 text-muted-foreground">
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                  <span>Thời điểm đăng nhập phiên hiện tại:</span>
                </span>
                <span className="font-medium text-foreground tabular-nums">
                  {formatKickTimestamp(pendingConflict.details.startedAt)}
                </span>
              </div>
            ) : null}

            <p className="text-xs leading-relaxed text-muted-foreground">
              Mỗi tài khoản chỉ được hoạt động trên 1 trình duyệt tại một thời điểm để bảo đảm
              trách nhiệm thao tác. Nếu bạn tiếp tục, phiên đang mở ở nơi kia sẽ tự động đăng xuất ngay lập tức.
            </p>
          </div>

          <DialogFooter className="gap-2 sm:flex-wrap sm:space-x-0">
            <Button
              type="button"
              variant="outline"
              disabled={loginMutation.isPending}
              data-testid="cancel-force-login-btn"
              onClick={() => setPendingConflict(null)}
            >
              Huỷ, giữ nguyên máy kia
            </Button>
            <Button
              type="button"
              variant="destructive"
              data-testid="confirm-force-login-btn"
              disabled={loginMutation.isPending}
              onClick={() => {
                if (!pendingConflict) return;
                void executeLogin({
                  ...pendingConflict.credentials,
                  force: true,
                });
              }}
            >
              {loginMutation.isPending ? 'Đang chuyển phiên...' : 'Đăng xuất máy kia & Vào hệ thống'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
