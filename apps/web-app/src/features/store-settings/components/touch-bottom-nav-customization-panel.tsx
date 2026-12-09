import {
  cloneDefaultTouchBottomNav,
  DEFAULT_TOUCH_BOTTOM_NAV_EXTRA_PATHS,
  MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS,
  TOUCH_BOTTOM_NAV_LABEL_MAX_LENGTH,
  type AllowedTouchBottomNavPath,
  type StoreSettings,
} from '@fnb/shared';
import { ArrowDown, ArrowUp, Lock, PanelBottom, Plus, RotateCcw, X } from 'lucide-react';
import * as React from 'react';

import {
  TOUCH_BOTTOM_NAV_CONFIGURABLE_ROUTES,
  TOUCH_PATHS,
  TOUCH_ROUTE_BY_PATH,
  type TouchRouteMeta,
} from '@/components/touch-shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/utils/cn';

const ROUTE_BY_TOUCH_PATH = new Map<string, TouchRouteMeta>(
  TOUCH_BOTTOM_NAV_CONFIGURABLE_ROUTES.map((route) => [route.touchPath, route]),
);

function areArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, idx) => value === b[idx]);
}

function isDefaultTouchBottomNav(config: StoreSettings['touchBottomNav']): boolean {
  return (
    areArraysEqual(config.extraPaths, DEFAULT_TOUCH_BOTTOM_NAV_EXTRA_PATHS) &&
    Object.keys(config.labels).length === 0
  );
}

export interface TouchBottomNavCustomizationPanelProps {
  draft: StoreSettings;
  setDraft: React.Dispatch<React.SetStateAction<StoreSettings>>;
  canUpdate: boolean;
}

export function TouchBottomNavCustomizationPanel({
  draft,
  setDraft,
  canUpdate,
}: TouchBottomNavCustomizationPanelProps) {
  const posMeta = TOUCH_ROUTE_BY_PATH.get(TOUCH_PATHS.POS);
  const PosIcon = posMeta?.icon;
  const currentConfig = draft.touchBottomNav ?? cloneDefaultTouchBottomNav();
  const pinnedPaths = currentConfig.extraPaths;
  const pinnedSet = new Set<string>(pinnedPaths);

  const pinnedRoutes = pinnedPaths
    .map((path) => ROUTE_BY_TOUCH_PATH.get(path))
    .filter((route): route is TouchRouteMeta => Boolean(route));

  const availableRoutes = TOUCH_BOTTOM_NAV_CONFIGURABLE_ROUTES.filter(
    (route) => !pinnedSet.has(route.touchPath),
  );

  const isAtMaxExtra = pinnedRoutes.length >= MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS;
  const hasCustomization = !isDefaultTouchBottomNav(currentConfig);

  const updateTouchNav = (
    updater: (prev: StoreSettings['touchBottomNav']) => StoreSettings['touchBottomNav'],
  ) => {
    setDraft((prev) => ({
      ...prev,
      touchBottomNav: updater(prev.touchBottomNav ?? cloneDefaultTouchBottomNav()),
    }));
  };

  const handleMoveExtra = (index: number, direction: -1 | 1) => {
    updateTouchNav((prev) => {
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= prev.extraPaths.length) return prev;
      const next = [...prev.extraPaths];
      const [moved] = next.splice(index, 1);
      if (moved !== undefined) {
        next.splice(targetIndex, 0, moved);
      }
      return { ...prev, extraPaths: next };
    });
  };

  const handleRemoveExtra = (path: AllowedTouchBottomNavPath) => {
    updateTouchNav((prev) => ({
      ...prev,
      extraPaths: prev.extraPaths.filter((item) => item !== path),
    }));
  };

  const handleAddExtra = (path: AllowedTouchBottomNavPath) => {
    updateTouchNav((prev) => {
      if (
        prev.extraPaths.includes(path) ||
        prev.extraPaths.length >= MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS
      ) {
        return prev;
      }
      return {
        ...prev,
        extraPaths: [...prev.extraPaths, path],
      };
    });
  };

  const handleChangeLabel = (path: AllowedTouchBottomNavPath, nextVal: string) => {
    updateTouchNav((prev) => {
      const nextLabels = { ...prev.labels };
      if (nextVal.trim().length === 0) {
        delete nextLabels[path];
      } else {
        nextLabels[path] = nextVal;
      }
      return { ...prev, labels: nextLabels };
    });
  };

  const handleReset = () => {
    updateTouchNav(() => cloneDefaultTouchBottomNav());
  };

  const previewTabCount = 1 + pinnedRoutes.length;

  return (
    <section
      id="touch-bottom-nav"
      data-testid="touch-bottom-nav-customization-panel"
      className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-5 shadow-xs"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
            <PanelBottom className="h-4 w-4 text-accent-text shrink-0" />
            <span>Thanh điều hướng đáy POS Cảm ứng (/pos/touch)</span>
          </h3>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Tab <strong>Bán hàng</strong> luôn cố định ở vị trí đầu tiên. Bạn có thể thêm tối đa{' '}
            {MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS} tab phụ (tổng 1–{1 + MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS}{' '}
            tab), đổi vị trí hoặc đặt nhãn ngắn (tối đa {TOUCH_BOTTOM_NAV_LABEL_MAX_LENGTH} ký tự).
            Màn hình vẫn được lọc theo quyền tài khoản khi đăng nhập.
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canUpdate || !hasCustomization}
          data-testid="touch-nav-reset-btn"
          onClick={handleReset}
          className="h-8 shrink-0 gap-1.5 self-start px-3 text-xs sm:self-center"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Khôi phục mặc định</span>
        </Button>
      </div>

      {/* Live Preview */}
      <div className="space-y-1.5 rounded-xl border bg-muted/30 p-3">
        <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
          <span>Xem trước thanh đáy ({previewTabCount} tab)</span>
          <span>Tab phụ: {pinnedRoutes.length}/{MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS}</span>
        </div>
        <div
          data-testid="touch-nav-live-preview"
          className="grid min-h-14 rounded-xl border bg-card px-1.5 shadow-xs"
          style={{ gridTemplateColumns: `repeat(${previewTabCount}, minmax(0, 1fr))` }}
        >
          <div className="relative flex flex-col items-center justify-center gap-0.5 px-1.5 py-1.5 text-xs font-bold text-accent-text">
            <span aria-hidden="true" className="absolute inset-x-3 top-0 h-1 rounded-b-full bg-primary" />
            {PosIcon ? <PosIcon className="h-4 w-4 shrink-0" /> : null}
            <span className="truncate">{posMeta?.shortLabel ?? 'Bán hàng'}</span>
          </div>
          {pinnedRoutes.map((route) => {
            const Icon = route.icon;
            const customLabel = currentConfig.labels[route.touchPath]?.trim();
            return (
              <div
                key={route.touchPath}
                className="flex flex-col items-center justify-center gap-0.5 px-1.5 py-1.5 text-xs font-bold text-muted-foreground"
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{customLabel || route.shortLabel}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Danh sách tab đang hiển thị */}
      <div className="overflow-hidden rounded-xl border divide-y bg-background/40">
        {/* Tab Bán hàng cố định */}
        <div
          data-testid="touch-nav-fixed-pos-row"
          className="flex flex-wrap items-center justify-between gap-2 bg-muted/30 p-3"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground">
              <Lock className="h-3.5 w-3.5" />
            </span>
            {PosIcon ? <PosIcon className="h-4 w-4 shrink-0 text-accent-text" /> : null}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-foreground">
                  {posMeta?.shortLabel ?? 'Bán hàng'}
                </span>
                <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold text-accent-text">
                  Cố định (#1)
                </span>
                <span className="text-[11px] font-mono text-muted-foreground">
                  {TOUCH_PATHS.POS}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Luôn nằm đầu thanh đáy và không cho phép ẩn, đổi vị trí hoặc đổi tên.
              </p>
            </div>
          </div>
        </div>

        {/* Các tab phụ có thể chỉnh */}
        {pinnedRoutes.length === 0 ? (
          <div className="p-4 text-center text-xs text-muted-foreground">
            Chưa ghim tab phụ nào — thanh đáy chỉ hiển thị nút <strong>Bán hàng</strong>.
          </div>
        ) : (
          pinnedRoutes.map((route, index) => {
            const Icon = route.icon;
            const path = route.touchPath as AllowedTouchBottomNavPath;
            const labelValue = currentConfig.labels[path] ?? '';
            return (
              <div
                key={path}
                data-testid={`touch-nav-row-${route.key}`}
                className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <div
                    className="flex shrink-0 items-center gap-1"
                    role="group"
                    aria-label={`Sắp xếp tab ${route.shortLabel}`}
                  >
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      className="h-7 w-7"
                      disabled={!canUpdate || index === 0}
                      data-testid={`touch-nav-move-up-${route.key}`}
                      aria-label={`Đưa tab ${route.shortLabel} sang trái`}
                      onClick={() => handleMoveExtra(index, -1)}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      className="h-7 w-7"
                      disabled={!canUpdate || index === pinnedRoutes.length - 1}
                      data-testid={`touch-nav-move-down-${route.key}`}
                      aria-label={`Đưa tab ${route.shortLabel} sang phải`}
                      onClick={() => handleMoveExtra(index, 1)}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                  </div>

                  <Icon className="h-4 w-4 shrink-0 text-accent-text" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-foreground">{route.label}</span>
                      <span className="text-[11px] font-mono text-muted-foreground">{path}</span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-1 items-center gap-2 sm:max-w-xs sm:justify-end">
                  <Input
                    aria-label={`Nhãn ngắn tab ${route.shortLabel}`}
                    data-testid={`touch-nav-label-${route.key}`}
                    maxLength={TOUCH_BOTTOM_NAV_LABEL_MAX_LENGTH}
                    disabled={!canUpdate}
                    value={labelValue}
                    onChange={(e) => handleChangeLabel(path, e.target.value)}
                    placeholder={route.shortLabel}
                    className="h-8 text-xs sm:text-sm"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!canUpdate}
                    data-testid={`touch-nav-remove-${route.key}`}
                    aria-label={`Bỏ tab ${route.shortLabel}`}
                    onClick={() => handleRemoveExtra(path)}
                    className="h-8 shrink-0 gap-1 px-2 text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-700"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Bỏ</span>
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Thêm màn hình vào thanh đáy */}
      {availableRoutes.length > 0 ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">
              Thêm màn hình vào thanh đáy ({pinnedRoutes.length}/{MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS}):
            </span>
            {isAtMaxExtra ? (
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                Đã đạt tối đa {MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS} tab phụ — hãy bỏ bớt nếu muốn đổi tab khác.
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {availableRoutes.map((route) => {
              const Icon = route.icon;
              const path = route.touchPath as AllowedTouchBottomNavPath;
              return (
                <Button
                  key={path}
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!canUpdate || isAtMaxExtra}
                  data-testid={`touch-nav-add-${route.key}`}
                  onClick={() => handleAddExtra(path)}
                  className={cn(
                    'h-8 gap-1.5 rounded-lg px-2.5 text-xs font-semibold',
                  )}
                >
                  <Plus className="h-3.5 w-3.5 text-accent-text" />
                  <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>{route.shortLabel}</span>
                </Button>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}
