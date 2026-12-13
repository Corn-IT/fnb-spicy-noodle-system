import { RevokeOwnSessionSchema } from '@fnb/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { useAuthStore } from '@/stores/auth.store';
import { revokeMySession } from '../api/profile.api';

export function ProfileSessionRevoke({ requiresTotp }: { requiresTotp: boolean }) {
  const queryClient = useQueryClient();
  const revoke = useMutation({
    mutationFn: (input: ReturnType<typeof RevokeOwnSessionSchema.parse>) => revokeMySession(input, queryClient),
    gcTime: 0,
    retry: false,
  });
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState('');

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = RevokeOwnSessionSchema.safeParse({
      currentPassword: password,
      ...(requiresTotp ? { totpCode } : {}),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]!.message);
      return;
    }
    setError('');
    const revision = useAuthStore.getState().sessionRevision;
    try {
      await revoke.mutateAsync(parsed.data);
    } catch (cause) {
      if (useAuthStore.getState().sessionRevision === revision) {
        setError(cause instanceof Error ? cause.message : 'Không thể thu hồi phiên.');
      }
    } finally {
      setPassword('');
      setTotpCode('');
      revoke.reset();
    }
  };

  if (!open) {
    return (
      <Button
        type="button"
        variant="outline"
        className="h-auto min-h-9 max-w-full whitespace-normal py-1.5"
        onClick={() => setOpen(true)}
      >
        Thu hồi phiên của tôi
      </Button>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="max-w-md space-y-3 rounded-lg border bg-muted/20 p-4">
      <p className="text-sm text-muted-foreground">Thao tác này đăng xuất phiên hiện tại trên mọi tab và thiết bị đang dùng phiên đó.</p>
      <div className="space-y-1.5">
        <label htmlFor="profile-session-password" className="text-sm font-medium">Mật khẩu hiện tại để thu hồi phiên</label>
        <PasswordInput id="profile-session-password" autoComplete="current-password" required value={password}
          onChange={(event) => setPassword(event.target.value)} />
      </div>
      {requiresTotp ? (
        <div className="space-y-1.5">
          <label htmlFor="profile-session-totp" className="text-sm font-medium">Mã xác thực để thu hồi phiên</label>
          <Input id="profile-session-totp" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required
            value={totpCode} maxLength={6} onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="destructive"
          className="h-auto min-h-9 max-w-full whitespace-normal py-1.5"
          disabled={revoke.isPending}
        >
          Xác nhận thu hồi phiên
        </Button>
        <Button type="button" variant="ghost" disabled={revoke.isPending} onClick={() => {
          setOpen(false);
          setError('');
          setPassword('');
          setTotpCode('');
        }}>Hủy</Button>
      </div>
    </form>
  );
}
