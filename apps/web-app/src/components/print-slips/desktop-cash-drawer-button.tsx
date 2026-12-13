import { isAllowedLanPrinterHost } from '@fnb/shared';
import { Loader2, Vault } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { useAuthStore } from '@/stores/auth.store';
import { cn } from '@/utils/cn';
import { useThermalPrinterConfigStore } from './printer-config.store';
import { useThermalPrinter } from './thermal-print-provider';

export interface DesktopCashDrawerButtonProps {
  className?: string;
}

/**
 * Nút "Mở két" 1 chạm trên thanh header POS Desktop (`/pos`), đồng bộ với `/pos/touch`.
 * Chỉ hiển thị khi tài khoản có quyền `pos.openCashDrawer` hoặc là Super Admin.
 */
export function DesktopCashDrawerButton({ className }: DesktopCashDrawerButtonProps) {
  const user = useAuthStore((state) => state.user);
  const canOpenCashDrawer = Boolean(
    user?.isSuperAdmin || user?.permissions?.pos?.openCashDrawer,
  );
  const { kickCashDrawerNow } = useThermalPrinter();
  const [isKicking, setIsKicking] = React.useState(false);

  if (!canOpenCashDrawer) {
    return null;
  }

  const handleOpenCashDrawer = async () => {
    if (isKicking) return;
    const config = useThermalPrinterConfigStore.getState().config;

    if (config.driver === 'LAN_ESCPOS' && !isAllowedLanPrinterHost(config.lanHost)) {
      toast({
        variant: 'destructive',
        title: 'IP máy in LAN không hợp lệ',
        description:
          'Vui lòng mở Máy in thiết bị này để kiểm tra lại địa chỉ IP nội bộ của máy in.',
      });
      return;
    }

    setIsKicking(true);
    try {
      const res = await kickCashDrawerNow();
      let description = 'Đã phát xung RJ11 mở ngăn kéo tiền mặt trên máy POS.';
      if (res?.transport === 'LAN_ESCPOS') {
        description = `Đã phát xung RJ11 qua máy in LAN (${config.lanHost}:${config.lanPort}).`;
      } else if (res?.transport === 'LOCAL_BRIDGE_OS_PRINTER') {
        description = `Đã phát xung RJ11 qua Cầu nối PC tới máy in "${res.target ?? config.localBridgePrinterName}".`;
      } else if (res?.transport === 'LOCAL_BRIDGE_LAN_TCP') {
        description = `Đã phát xung RJ11 qua Cầu nối PC tới máy in LAN (${res.target ?? `${config.localBridgeLanHost}:${config.localBridgeLanPort}`}).`;
      }

      toast({
        variant: 'success',
        title: 'Đã gửi lệnh mở két tiền',
        description,
        duration: 2500,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Không thể mở két đựng tiền',
        description:
          err instanceof Error
            ? err.message
            : 'Vui lòng kiểm tra kết nối máy in / Cầu nối PC trong mục Máy in thiết bị này.',
      });
    } finally {
      setIsKicking(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={isKicking}
      aria-label="Mở két tiền"
      title="Mở két đựng tiền"
      data-testid="pos-desktop-open-cash-drawer-btn"
      onClick={() => void handleOpenCashDrawer()}
      className={cn(
        'h-10 min-w-10 lg:h-8 lg:min-w-0 gap-1.5 px-2.5 text-xs font-semibold',
        className,
      )}
    >
      {isKicking ? (
        <Loader2 className="h-3.5 w-3.5 text-accent-text shrink-0 animate-spin" />
      ) : (
        <Vault className="h-3.5 w-3.5 text-accent-text shrink-0" />
      )}
      <span className="hidden sm:inline">Mở két</span>
    </Button>
  );
}
