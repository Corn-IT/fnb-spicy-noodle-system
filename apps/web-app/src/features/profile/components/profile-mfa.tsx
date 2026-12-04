import {
  ConfirmMfaSetupSchema,
  ManageMfaSchema,
  type MfaSetup,
  type ProfileMfaStatus,
  StartMfaSetupSchema,
} from '@fnb/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { useAuthStore } from '@/stores/auth.store';
import { generateOfflineQrDataUrl } from '@/utils/qr-svg';
import { changeMyMfa, startMyMfaSetup } from '../api/profile.api';

type Action = 'enable' | 'replace' | 'disable' | 'recovery-codes';
type PendingSetup = MfaSetup & { qr: string | null };

const actionText: Record<Action, string> = {
  enable: 'Bật xác thực hai bước',
  replace: 'Thiết lập lại ứng dụng xác thực',
  disable: 'Tắt xác thực hai bước',
  'recovery-codes': 'Cấp bộ mã dự phòng mới',
};

export function ProfileMfa({ status }: { status: ProfileMfaStatus }) {
  const queryClient = useQueryClient();
  const revision = useAuthStore((state) => state.sessionRevision);
  const scope = useRef(revision);
  const sectionRef = useRef<HTMLElement>(null);
  const pendingRef = useRef(false);
  const [action, setAction] = useState<Action | null>(null);
  const [setup, setSetup] = useState<PendingSetup | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [currentPassword, setPassword] = useState('');
  const [totpCode, setTotp] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const canRecover = Boolean(status.recoveryExpiresAt && Date.parse(status.recoveryExpiresAt) > Date.now());

  function reset() {
    setAction(null);
    setSetup(null);
    setCodes([]);
    setPassword('');
    setTotp('');
    setError('');
    setResult('');
  }

  useEffect(() => {
    if (window.location.hash === '#profile-security') sectionRef.current?.scrollIntoView?.();
  }, []);

  useEffect(() => {
    if (scope.current !== revision) {
      scope.current = revision;
      reset();
    }
  }, [revision]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || pendingRef.current) return;
    const requestRevision = revision;
    const isCurrent = () => useAuthStore.getState().sessionRevision === requestRevision;
    pendingRef.current = true;
    setPending(true);
    setError('');
    try {
      if (!setup && (action === 'enable' || action === 'replace')) {
        const input = StartMfaSetupSchema.parse({
          currentPassword,
          replace: action === 'replace',
          ...(action === 'replace' && (!canRecover || totpCode) ? { totpCode } : {}),
        });
        const started = await startMyMfaSetup(input);
        const qr = await generateOfflineQrDataUrl(started.otpAuthUri).catch(() => null);
        if (isCurrent()) setSetup({ ...started, qr });
        return;
      }
      const change = setup
        ? { kind: 'confirm' as const, input: ConfirmMfaSetupSchema.parse({ challenge: setup.challenge, newTotpCode: totpCode }) }
        : { kind: action === 'disable' ? 'disable' as const : 'recovery-codes' as const,
            input: ManageMfaSchema.parse({ currentPassword, totpCode }) };
      const updated = await changeMyMfa(change, queryClient);
      if (useAuthStore.getState().sessionRevision !== updated.revision) return;
      scope.current = updated.revision;
      reset();
      setCodes(updated.recoveryCodes ?? []);
      setResult(action === 'disable' ? 'Đã tắt xác thực hai bước.' : 'Đã cập nhật xác thực hai bước.');
    } catch (cause) {
      if (isCurrent()) {
        setError(cause instanceof Error && 'issues' in cause
          ? 'Vui lòng kiểm tra mật khẩu và mã xác thực đã nhập.'
          : cause instanceof Error ? cause.message : 'Không thể cập nhật xác thực hai bước.');
      }
    } finally {
      setPassword('');
      setTotp('');
      pendingRef.current = false;
      setPending(false);
    }
  }

  const actions: Action[] = status.enabled ? ['replace', 'recovery-codes', 'disable'] : ['enable'];
  const showTotp = Boolean(setup) || Boolean(action && action !== 'enable' && !(action === 'replace' && canRecover));
  const currentScope = scope.current === revision;

  return (
    <section ref={sectionRef} id="profile-security" className="space-y-4 rounded-xl border bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <ShieldCheck aria-hidden="true" className="h-4 w-4 text-accent-text" />
          Bảo mật · Xác thực hai bước
        </h2>
        <Badge variant={status.enabled ? 'default' : 'secondary'}>{status.enabled ? 'Đang bật' : 'Đang tắt'}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {status.enabled
          ? `Khi đăng nhập, dùng mật khẩu và mã từ ứng dụng xác thực. Bạn còn ${status.recoveryCodesRemaining} mã dự phòng.`
          : 'Bật xác thực hai bước để yêu cầu thêm một mã ngoài mật khẩu khi đăng nhập.'}
      </p>
      {canRecover && (
        <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">
          Bạn đã đăng nhập bằng mã dự phòng. Hãy thiết lập lại ứng dụng xác thực cho lần đăng nhập sau.
        </p>
      )}
      {currentScope && result && <p role="status" className="text-sm">{result}</p>}
      {currentScope && codes.length > 0 && (
        <div className="space-y-2 rounded-lg border p-4">
          <h3 className="font-semibold">Mã dự phòng dùng một lần</h3>
          <p className="text-sm text-muted-foreground">Lưu ở nơi an toàn. Mỗi mã chỉ dùng được một lần và chỉ hiển thị tại đây khi cấp.</p>
          <ul className="grid gap-1.5 font-mono text-xs sm:grid-cols-2">
            {codes.map((code) => <li className="break-all" key={code}>{code}</li>)}
          </ul>
          <Button type="button" variant="outline" onClick={reset}>Đã lưu mã</Button>
        </div>
      )}
      {currentScope && action ? (
        <form onSubmit={(event) => void submit(event)} noValidate className="max-w-md space-y-3 rounded-lg border bg-muted/20 p-4">
          <h3 className="font-semibold">{actionText[action]}</h3>
          {action === 'recovery-codes' && <p className="text-sm text-muted-foreground">Khi cấp bộ mới, các mã cũ sẽ hết hiệu lực.</p>}
          {setup ? (
            <div className="space-y-2">
              <p className="text-sm">Quét mã QR bằng ứng dụng xác thực hoặc nhập khóa bên dưới.</p>
              {setup.qr && <img src={setup.qr} alt="Mã QR thiết lập ứng dụng xác thực" width={180} height={180} />}
              <p className="break-all font-mono text-sm">{setup.setupKey}</p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <label htmlFor="profile-mfa-password" className="text-sm font-medium">Mật khẩu hiện tại</label>
              <PasswordInput id="profile-mfa-password" autoComplete="current-password" value={currentPassword}
                onChange={(event) => setPassword(event.target.value)} disabled={pending} />
            </div>
          )}
          {showTotp && (
            <div className="space-y-1.5">
              <label htmlFor="profile-mfa-code" className="text-sm font-medium">
                {setup ? 'Mã 6 chữ số từ ứng dụng vừa thiết lập' : 'Mã 6 chữ số từ ứng dụng xác thực'}
              </label>
              <Input id="profile-mfa-code" autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={totpCode}
                onChange={(event) => setTotp(event.target.value.replace(/\D/g, '').slice(0, 6))} disabled={pending} />
            </div>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={pending} variant={action === 'disable' ? 'destructive' : 'default'}>
              {pending ? 'Đang xử lý...' : setup ? 'Xác nhận thiết lập' : 'Tiếp tục'}
            </Button>
            <Button type="button" variant="ghost" disabled={pending} onClick={reset}>Hủy</Button>
          </div>
        </form>
      ) : currentScope && codes.length === 0 && (
        <div className="flex flex-wrap gap-2">
          {actions.map((item) => <Button type="button" key={item} disabled={pending}
            variant={item === 'enable' ? 'default' : 'outline'} onClick={() => { reset(); setAction(item); }}>
            {actionText[item]}
          </Button>)}
        </div>
      )}
    </section>
  );
}
