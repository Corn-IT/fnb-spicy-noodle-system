import * as React from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import { SystemErrorView } from '@/components/error-display';
import { DelayedPageFallback } from '@/components/loading';
import { type PermissionModuleKey } from '@/lib/app-navigation';
import { AuthRecoveryContext } from '@/lib/auth-recovery-context';
import { useAuthStore } from '@/stores/auth.store';

export interface RbacRouteGuardProps {
  module?: PermissionModuleKey;
  requireSuperAdmin?: boolean;
  children: React.ReactNode;
}

export function RbacRouteGuard({
  module,
  requireSuperAdmin = false,
  children,
}: RbacRouteGuardProps) {
  const user = useAuthStore((state) => state.user);
  const authNotice = useAuthStore((state) => state.authNotice);
  const location = useLocation();

  const recoveringSession = React.useContext(AuthRecoveryContext);
  if (!user && recoveringSession) return <DelayedPageFallback label="Đang khôi phục phiên đăng nhập..." />;
  if (!user) {
    const resolvedNotice =
      authNotice ?? (location.pathname !== '/' ? 'UNAUTHENTICATED' : undefined);
    return (
      <Navigate
        to="/login"
        state={{ from: location, ...(resolvedNotice ? { authNotice: resolvedNotice } : {}) }}
        replace
      />
    );
  }

  // Đã đăng nhập nhưng thiếu quyền RBAC -> Hiển thị 403 Forbidden tại chỗ, TUYỆT ĐỐI KHÔNG đá ra /login
  const isAllowed =
    user.isSuperAdmin ||
    (!requireSuperAdmin && (!module || Boolean(user.permissions?.[module]?.view)));

  if (!isAllowed) {
    return (
      <SystemErrorView
        variant="section"
        statusKeyOverride="403"
        testId="rbac-forbidden-screen"
        accountContextNote={
          <>
            Tài khoản <span className="font-semibold text-foreground">@{user.username}</span>{' '}
            không được cấp quyền xem màn hình này. Vui lòng liên hệ Quản lý hoặc Chủ quán.
          </>
        }
      />
    );
  }

  return <>{children}</>;
}
