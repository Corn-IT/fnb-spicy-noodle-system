import type * as React from 'react';
import type { PosDraftResponse } from '@fnb/shared';


export interface PosDraftsPanelProps {
  drafts: PosDraftResponse[];
  activeDraftId?: string | null;
  canDelete: boolean;
  disabled?: boolean;
  gridStyle?: React.CSSProperties;
  onResume: (draft: PosDraftResponse) => void;
  onDelete: (draft: PosDraftResponse) => void;
}

export function PosDraftsPanel({ drafts, activeDraftId, disabled = false, gridStyle, onResume }: PosDraftsPanelProps) {
  if (drafts.length === 0) return null;
  return (
    <section data-testid="pos-parked-drafts" className="border-t pt-3">
      <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
        Giỏ tạm đã lưu ({drafts.length})
      </h3>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(144px,1fr))] gap-3" style={gridStyle}>
        {drafts.map((draft) => <PosDraftCard key={draft.id} draft={draft} active={activeDraftId === draft.id} disabled={disabled} onResume={onResume} />)}
      </div>
    </section>
  );
}

export function PosDraftCard({ draft, active, disabled, onResume }: { draft: PosDraftResponse; active: boolean; disabled?: boolean; onResume: (draft: PosDraftResponse) => void }) {
  const target = draft.orderType === 'TAKEAWAY' ? 'Mang về' : draft.orderType === 'DINE_IN' ? draft.tableName ?? 'Chưa gán bàn' : 'Chưa gán bàn';
  return (
    <div data-testid={`pos-draft-card-${draft.id}`} className={`relative aspect-square min-w-0 overflow-hidden rounded-2xl border-2 shadow-xs ${active ? 'border-primary bg-primary/10' : 'border-indigo-500/60 bg-indigo-500/5'}`}>
      <button type="button" data-testid={`pos-resume-draft-${draft.id}`} onClick={() => onResume(draft)} disabled={disabled} aria-pressed={active}
        className="absolute inset-0 flex w-full min-w-0 flex-col justify-between p-3 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:opacity-50">
        <span className="block w-full truncate text-base font-bold" title={target}>Lưu tạm · {target}</span>
        <span className="block text-sm font-medium">{draft.items.length} món</span>
        <span className="block text-xs text-muted-foreground">Đã lưu {new Date(draft.updatedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span>
      </button>
    </div>
  );
}
