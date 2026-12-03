export function assertDemoSeedAllowed(): void {
  if (process.env.NODE_ENV === 'production' || process.env.FNB_DEMO_SEED_ISOLATED !== '1') {
    throw new Error('Demo seed requires a non-production environment and FNB_DEMO_SEED_ISOLATED=1.');
  }
}
