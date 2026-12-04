import { ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { useStoreSettings } from '@/hooks/use-store-settings';
import { useAuthStore } from '@/stores/auth.store';
import { PrinterHardwareSettingsPanel } from './printer-hardware-settings-panel';

/**
 * Màn cấu hình Máy in & Két tiền của thiết bị hiện tại dành cho POS Desktop (`/pos/printer`).
 * Giúp thu ngân có quyền `pos.configureDevicePrinter` tự cài đặt máy mình dùng mà không cần quyền `/settings`.
 */
export function DesktopPrinterPage() {
  const navigate = useNavigate();
  const { settings } = useStoreSettings();
  const user = useAuthStore((state) => state.user);
  const canKickCashDrawer = Boolean(
    user?.isSuperAdmin ||
      user?.permissions?.pos?.openCashDrawer ||
      user?.permissions?.settings?.update,
  );

  return (
    <div
      data-testid="desktop-printer-page"
      className="mx-auto flex w-full max-w-[1200px] flex-col gap-4"
    >
      <PageHeader
        path="/pos/printer"
        defaultTitle="Máy in thiết bị này"
        defaultSubtitle="Cấu hình kết nối máy in nhiệt & két tiền lưu riêng trên trình duyệt và thiết bị này."
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="btn-back-to-pos-desktop"
            onClick={() => navigate('/pos')}
            className="gap-1.5"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Quay lại POS</span>
          </Button>
        }
      />

      <PrinterHardwareSettingsPanel
        storeSettings={settings}
        canKickCashDrawer={canKickCashDrawer}
      />
    </div>
  );
}
