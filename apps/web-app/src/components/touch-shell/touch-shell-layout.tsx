import { MonitorSmartphone } from 'lucide-react';
import * as React from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { useFoodWallpaper } from '@/hooks/use-food-wallpaper';
import { useScreenWakeLock } from '@/hooks/use-screen-wake-lock';
import { cn } from '@/utils/cn';
import { transitionBetweenPosModes } from './pos-mode-transition';
import { TouchBottomNav } from './touch-bottom-nav';
import {
  resolveDesktopFallbackPath,
  TOUCH_PATHS,
} from './touch-routes';
import { TouchShellProvider, useTouchShell } from './touch-shell-context';
import { TouchSubpageHeader } from './touch-subpage-header';
import { TOO_NARROW_QUERY, useMediaQuery } from './use-media-query';
import { useTouchUiRoot } from './use-touch-ui-root';

function stripTrailingSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

function TouchShellInner() {
  useTouchUiRoot(true);
  useScreenWakeLock(true);

  const location = useLocation();
  const navigate = useNavigate();
  const { enabled: wallpaperEnabled } = useFoodWallpaper();
  const isTooNarrow = useMediaQuery(TOO_NARROW_QUERY);
  const { hideBottomNav, setHideBottomNav } = useTouchShell();

  const currentPath = stripTrailingSlash(location.pathname);
  const isPosBoard = currentPath === TOUCH_PATHS.POS;
  const isHub = currentPath === TOUCH_PATHS.HUB;
  const showSubpageHeader = !isPosBoard && !isHub;
  const shellRef = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    if (shellRef.current) shellRef.current.scrollTop = 0;
  }, [currentPath, hideBottomNav]);

  // Đảm bảo luôn hiện lại thanh đáy khi rời khỏi màn đặt món sang route khác.
  React.useEffect(() => {
    if (!isPosBoard) {
      setHideBottomNav(false);
    }
  }, [isPosBoard, setHideBottomNav]);

  const handleExitToDesktop = () => {
    void transitionBetweenPosModes({
      direction: 'exit-touch',
      targetPath: resolveDesktopFallbackPath(location.pathname),
      navigate,
    });
  };

  if (isTooNarrow) {
    return (
      <div
        data-testid="touch-too-narrow"
        className="flex min-h-0 w-full flex-1 flex-col items-center gap-4 overflow-y-auto p-4 text-center [@media(min-height:421px)]:justify-center sm:p-6"
      >
        <MonitorSmartphone className="h-12 w-12 shrink-0 text-muted-foreground" />
        <p className="text-lg font-bold">Màn POS cảm ứng dành cho màn hình ngang (từ 768px)</p>
        <p className="text-sm text-muted-foreground">
          Trên điện thoại, hãy dùng giao diện thường — đã tối ưu cho màn hình nhỏ.
        </p>
        <Button type="button" className="h-auto min-h-12 max-w-full shrink-0 whitespace-normal px-4 py-2 text-base font-bold" onClick={handleExitToDesktop}>
          {isPosBoard ? 'Mở POS thường' : 'Mở giao diện thường'}
        </Button>
      </div>
    );
  }

  return (
    <div
      ref={shellRef}
      data-testid="pos-touch-shell"
      data-pos-wallpaper={wallpaperEnabled ? 'enabled' : 'disabled'}
      className={cn(
        'animate-pos-shell-enter flex h-full min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden',
        isPosBoard && '[@media(max-height:360px)]:overflow-y-auto [@media(max-height:360px)]:overscroll-contain',
        wallpaperEnabled ? 'bg-transparent' : 'bg-background',
      )}
    >
      {showSubpageHeader ? <TouchSubpageHeader /> : null}

      <div
        data-testid="touch-shell-body"
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col scroll-pb-6',
          isPosBoard
            ? 'overflow-hidden p-0 [@media(max-height:360px)]:h-[26rem] [@media(max-height:360px)]:flex-none'
            : isHub
              ? 'overflow-y-auto overscroll-contain p-0 pb-6'
              : 'overflow-y-auto overscroll-contain p-3 pb-6 sm:p-4 sm:pb-6',
        )}
      >
        <Outlet />
      </div>

      {!hideBottomNav ? <TouchBottomNav /> : null}
    </div>
  );
}

export function TouchShellLayout() {
  return (
    <TouchShellProvider>
      <TouchShellInner />
    </TouchShellProvider>
  );
}
