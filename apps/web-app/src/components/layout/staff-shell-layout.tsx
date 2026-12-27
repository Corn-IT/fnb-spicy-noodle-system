import { AppShell } from '@/components/layout/app-shell';
import { ThermalPrintProvider } from '@/components/print-slips';

/** Wraps the authenticated staff shell with thermal printing so guest QR routes never load print chunks. */
export function StaffShellLayout() {
  return (
    <ThermalPrintProvider>
      <AppShell />
    </ThermalPrintProvider>
  );
}
