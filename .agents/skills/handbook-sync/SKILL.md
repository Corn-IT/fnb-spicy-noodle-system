---
name: handbook-sync
description: Incrementally detect impacted /handbook modules after system changes, capture selective responsive screenshots via an isolated ephemeral stack, inspect Before/After visual diffs, and verify handbook integrity. Use when UI, routes, POS/RBAC/office workflows, or handbook content change.
---

# Handbook Incremental Sync Skill

Use this skill whenever you modify UI, routes, workflows, permissions, or copy in features covered by `/handbook` (`apps/web-app`, `apps/api-server/src/modules/handbook`, `packages/shared`).

## 1. Detect Impact

Run the impact check against the base branch (or default `manifest.lastSyncedCommit`):

```bash
pnpm handbook:impact --base origin/main
```

This prints:
- `Impacted modules`: module keys from `scripts/handbook/manifest.json` whose `watchPaths` matched changed files.
- `Impacted articles`: `/handbook` article IDs owned by those modules.
- `Suggested command`: exact selective `pnpm handbook:sync --modules ...` command.

## 2. Check Static Integrity (Fast)

Verify counts, Light/Dark dimensions, `rbacAliases` integrity, module coverage, and in-app route parity against `apps/web-app/src/router.tsx`:

```bash
pnpm handbook:check
```

## 3. Run Selective Capture Sync

### Dry run (inspect plan without booting PostgreSQL or servers)

```bash
pnpm handbook:sync --modules <mod1>,<mod2> --dry-run
```

### Full isolated ephemeral sync (recommended)

`pnpm handbook:sync` automatically creates a temporary database (`fnb_handbook_sync_tmp`), runs Prisma migrations + demo seed + deterministic fixtures, launches isolated API (`:3014`) + Vite (`:5174`) servers, captures only the selected modules across their supported surfaces (`desktop`, `mobile`, `touch`), applies the pixel-diff gate (`<= 0.1%` delta leaves existing WebP untouched, storing replaced originals in `handbook-sync-out/before/`), syncs `rbacAliases`, generates `handbook-sync-out/gallery.html`, runs `handbook:check`, and tears down the temporary database and servers on exit:

```bash
pnpm handbook:sync --modules <mod1>,<mod2>
# Or sync every impacted module automatically:
pnpm handbook:sync --changed --base origin/main
```

Optional flags:
- `--surface desktop,mobile` — restrict surfaces captured.
- `--force` — bypass pixel-diff gate and rewrite every captured WebP.
- `--reuse-servers` — reuse already running dev API/Web servers (still resets demo fixtures cleanly).
- `--update-commit` — update `manifest.lastSyncedCommit` to current `HEAD` after a verified sync.

## 4. Review Text, Step Copy, and Visual Diff Gallery

1. Inspect `handbook-sync-out/diff-report.json` to see which screenshots were `added`, `updated`, `resized`, or `unchanged`.
2. Inspect `handbook-sync-out/gallery.html` (top **Last Sync Diff Report (Before vs After)** section) and verify changed Light/Dark screenshots visually (`read_file` on changed `.webp` files in `apps/api-server/src/modules/handbook/content/images/`).
3. If routes, labels, steps, or rules changed in code, update the corresponding sections in `apps/api-server/src/modules/handbook/content/pos.json` or `office.json`, and update `scripts/handbook/manifest.json` `expectedCounts` if you added/removed articles or images.

## 5. Final Verification

```bash
pnpm handbook:check
pnpm -r typecheck && pnpm -r test
```
