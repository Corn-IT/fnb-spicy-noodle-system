import { AUDIT_MODULE_CONFIG, type AuditLogItem } from '@fnb/shared';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatDateTime, getAuditChanges, getModuleMetaTags } from './audit-history-format';

export function AuditHistoryDetail({ item, isSuperAdmin, onClose, onCloseAutoFocus }: {
  item: AuditLogItem | null;
  isSuperAdmin: boolean;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  return (
    <Dialog open={item !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      {item ? (
        <DialogContent
          className="max-w-3xl break-words [overflow-wrap:anywhere]"
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>Chi tiết thao tác</DialogTitle>
            <DialogDescription>{AUDIT_MODULE_CONFIG[item.module].moduleLabel} · {item.action}</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-muted-foreground">Nhân viên</dt><dd>{item.actorFullName} (@{item.actorUsername})</dd></div>
            <div><dt className="text-muted-foreground">Thời gian</dt><dd>{formatDateTime(item.createdAt)}</dd></div>
            <div><dt className="text-muted-foreground">Mã bản ghi</dt><dd>{item.id}</dd></div>
          </dl>
          <section aria-label="Nội dung gốc" className="space-y-2 text-sm">
            <h3 className="font-semibold">Nội dung gốc</h3>
            <p className="whitespace-pre-wrap">{item.summary}</p>
          </section>
          <div className="flex flex-wrap gap-2 text-xs">
            {getModuleMetaTags(item.module, item.metadata).map((tag) => <span key={tag} className="max-w-full rounded border bg-muted/40 px-2 py-1">{tag}</span>)}
          </div>
          {isSuperAdmin && (item.ipAddress || item.deviceLabel) ? (
            <p data-testid={`audit-client-info-${item.id}`} className="text-xs text-muted-foreground">
              {item.ipAddress ? `IP: ${item.ipAddress}` : ''}{item.ipAddress && item.deviceLabel ? ' · ' : ''}{item.deviceLabel}
            </p>
          ) : null}
          {getAuditChanges(item.metadata).length > 0 ? (
            <section aria-label="Các trường thay đổi" data-testid={`audit-changes-${item.id}`} className="space-y-2 text-sm">
              <h3 className="font-semibold">Các trường thay đổi</h3>
              {getAuditChanges(item.metadata).map((change, index) => (
                <div key={`${change.field}-${index}`} className="grid min-w-0 grid-cols-1 gap-2 rounded-md border p-3 sm:grid-cols-3">
                  <p className="font-medium">{change.field}</p>
                  <div><p className="text-xs text-muted-foreground">Trước</p><p className="whitespace-pre-wrap">{change.from || 'Trống'}</p></div>
                  <div><p className="text-xs text-muted-foreground">Sau</p><p className="whitespace-pre-wrap">{change.to || 'Trống'}</p></div>
                </div>
              ))}
            </section>
          ) : null}
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
