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
    <div data-testid={`pos-draft-card-${draft.id}`} className={`relative aspect-square min-w-0 overflow-hidden rounded-2xl border-2 border-indigo-500/60 bg-indigo-50 text-indigo-950 shadow-xs dark:bg-indigo-950/45 dark:text-indigo-100 ${active ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : ''}`}>
      <button type="button" data-testid={`pos-resume-draft-${draft.id}`} onClick={() => onResume(draft)} disabled={disabled} aria-pressed={active}
        className="absolute inset-0 flex w-full min-w-0 flex-col justify-between gap-2 p-4 text-left transition-transform active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:opacity-50">
        <span className="block truncate text-2xl font-extrabold leading-tight">Lưu tạm</span>
        <span className="block min-w-0">
          <span className="block truncate text-sm font-medium opacity-75" title={target}>{target}</span>
          <span className="flex items-end justify-between gap-2">
            <span className="text-base font-semibold">{draft.items.length} món</span>
            <span className="shrink-0 text-xs font-medium opacity-75">{new Date(draft.updatedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span>
          </span>
        </span>
      </button>
    </div>
  );
}
