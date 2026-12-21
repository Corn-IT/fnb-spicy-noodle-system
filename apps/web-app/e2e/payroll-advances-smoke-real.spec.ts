import { expect, test, type BrowserContext } from '@playwright/test';

async function loginRealStaff(context: BrowserContext, baseURL: string, username: string) {
  const res = await context.request.post('/api/v1/auth/login', {
    headers: { Origin: new URL(baseURL).origin },
    data: {
      username,
      password: process.env.E2E_TEST_PASSWORD ?? 'Password@123',
      force: true,
    },
  });
  expect(res.ok(), `Staff login failed for ${username} (${res.status()})`).toBeTruthy();
  const body = (await res.json()) as { accessToken: string };
  return {
    Authorization: `Bearer ${body.accessToken}`,
    Origin: new URL(baseURL).origin,
  };
}

function getCurrentMonthRange(): { fromDate: string; toDate: string; midDate: string } {
  const nowStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [yStr = '2026', mStr = '12'] = nowStr.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    fromDate: `${yStr}-${mStr}-01`,
    toDate: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`,
    midDate: `${yStr}-${mStr}-15`,
  };
}

test.describe('@real Payroll — Salary Advances & Note smoke (Isolated DB)', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('persists advances in PostgreSQL, preserves gross totalSalary for profit, enforces RBAC/422, records AuditLog, and renders /payroll UI', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const admin = await browser.newContext({ baseURL: resolvedBaseUrl });
    const viewer = await browser.newContext({ baseURL: resolvedBaseUrl });

    try {
      const headers = await loginRealStaff(admin, resolvedBaseUrl, 'admin');
      const viewerHeaders = await loginRealStaff(viewer, resolvedBaseUrl, 'adminview');
      const { fromDate, toDate, midDate } = getCurrentMonthRange();

      // Baseline payroll
      const baselineRes = await admin.request.get(
        `/api/v1/payroll?fromDate=${fromDate}&toDate=${toDate}`,
        { headers },
      );
      expect(baselineRes.ok()).toBeTruthy();
      const baseline = (await baselineRes.json()) as {
        items: Array<{
          employeeId: number;
          fullName: string;
          totalSalary: number;
          totalAdvances: number;
          advanceCount: number;
          netSalary: number;
        }>;
      };
      expect(baseline.items.length).toBeGreaterThanOrEqual(1);
      const target = baseline.items[0]!;
      const initialTotalSalary = target.totalSalary;

      // Save a period note so we verify Ghi chú renders in UI
      const noteText = 'Ghi chú kiểm thử khói bảng lương';
      const editPayrollRes = await admin.request.put(`/api/v1/payroll/employees/${target.employeeId}`, {
        headers,
        data: {
          fromDate,
          toDate,
          shiftType: 'FULL_TIME',
          useCustomRate: false,
          bonusOrAdjustment: 0,
          note: noteText,
        },
      });
      expect(editPayrollRes.ok()).toBeTruthy();

      // Negative 422 check (amount <= 0)
      const invalidRes = await admin.request.post(
        `/api/v1/payroll/employees/${target.employeeId}/advances`,
        {
          headers,
          data: { advanceDate: midDate, amount: 0, paymentMethod: 'TRANSFER' },
        },
      );
      expect(invalidRes.status()).toBe(422);

      // RBAC: viewer cannot create
      const viewerCreateRes = await viewer.request.post(
        `/api/v1/payroll/employees/${target.employeeId}/advances`,
        {
          headers: viewerHeaders,
          data: { advanceDate: midDate, amount: 100000, paymentMethod: 'TRANSFER' },
        },
      );
      expect(viewerCreateRes.status()).toBe(403);

      // Create 2 advances (TRANSFER + CASH)
      const adv1Res = await admin.request.post(
        `/api/v1/payroll/employees/${target.employeeId}/advances`,
        {
          headers,
          data: {
            advanceDate: fromDate,
            amount: 200000,
            paymentMethod: 'TRANSFER',
            note: 'Smoke ứng đợt 1 CK',
          },
        },
      );
      expect(adv1Res.status()).toBe(201);
      const adv1 = (await adv1Res.json()) as { id: number };

      const adv2Res = await admin.request.post(
        `/api/v1/payroll/employees/${target.employeeId}/advances`,
        {
          headers,
          data: {
            advanceDate: midDate,
            amount: 150000,
            paymentMethod: 'CASH',
            note: 'Smoke ứng đợt 2 TM',
          },
        },
      );
      expect(adv2Res.status()).toBe(201);
      const adv2 = (await adv2Res.json()) as { id: number };

      // Viewer CAN read advance list
      const viewerListRes = await viewer.request.get(
        `/api/v1/payroll/employees/${target.employeeId}/advances?fromDate=${fromDate}&toDate=${toDate}`,
        { headers: viewerHeaders },
      );
      expect(viewerListRes.status()).toBe(200);
      const viewerList = (await viewerListRes.json()) as { totalAdvances: number; items: unknown[] };
      expect(viewerList.totalAdvances).toBe(350000);
      expect(viewerList.items).toHaveLength(2);

      // Verify payroll summary reflects exact advances while gross totalSalary stays unchanged
      const afterCreate = (await (
        await admin.request.get(`/api/v1/payroll?fromDate=${fromDate}&toDate=${toDate}`, { headers })
      ).json()) as {
        items: Array<{
          employeeId: number;
          totalSalary: number;
          totalAdvances: number;
          advanceCount: number;
          netSalary: number;
          note: string | null;
        }>;
      };
      const updatedTarget = afterCreate.items.find((r) => r.employeeId === target.employeeId)!;
      expect(updatedTarget.totalSalary).toBe(initialTotalSalary);
      expect(updatedTarget.totalAdvances).toBe(350000);
      expect(updatedTarget.advanceCount).toBe(2);
      expect(updatedTarget.netSalary).toBe(initialTotalSalary - 350000);
      expect(updatedTarget.note).toBe(noteText);

      // Edit advance 1 -> 250,000
      const editAdvRes = await admin.request.put(`/api/v1/payroll/advances/${adv1.id}`, {
        headers,
        data: {
          advanceDate: fromDate,
          amount: 250000,
          paymentMethod: 'TRANSFER',
          note: 'Smoke ứng đợt 1 đã sửa',
        },
      });
      expect(editAdvRes.status()).toBe(200);

      // Soft-delete advance 2
      const delAdvRes = await admin.request.delete(`/api/v1/payroll/advances/${adv2.id}`, {
        headers,
      });
      expect(delAdvRes.status()).toBe(200);

      // Viewer cannot delete
      const viewerDelRes = await viewer.request.delete(`/api/v1/payroll/advances/${adv1.id}`, {
        headers: viewerHeaders,
      });
      expect(viewerDelRes.status()).toBe(403);

      // Verify AuditLog recorded CREATE/UPDATE/DELETE
      const auditRes = await admin.request.get('/api/v1/audit-logs/PAYROLL', { headers });
      expect(auditRes.ok()).toBeTruthy();
      const auditText = JSON.stringify(await auditRes.json());
      expect(auditText).toContain('Ghi nhận ứng lương');
      expect(auditText).toContain('Chỉnh sửa phiếu ứng lương');
      expect(auditText).toContain('Xoá phiếu ứng lương');

      // Browser UI check on /payroll (admin context already holds the HttpOnly refresh cookie)
      const page = await admin.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto('/payroll', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId(`payroll-note-${target.employeeId}`)).toContainText(noteText);
      await expect(page.getByTestId(`payroll-advances-cell-${target.employeeId}`)).toContainText('250.000');

      await page.getByTestId(`open-advances-btn-${target.employeeId}`).click();
      await expect(page.getByTestId('salary-advance-dialog')).toBeVisible();
      await expect(page.getByTestId(`advance-item-${adv1.id}`)).toContainText('Smoke ứng đợt 1 đã sửa');
      await expect(page.getByTestId(`advance-item-${adv2.id}`)).toHaveCount(0);
    } finally {
      await admin.close();
      await viewer.close();
    }
  });
});
