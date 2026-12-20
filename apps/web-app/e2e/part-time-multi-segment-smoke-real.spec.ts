import { ErrorCodes, type ScheduleAttendanceEntry } from '@fnb/shared';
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

function getMondayIso(offsetWeeks = 0): { monday: string; sunday: string } {
  const d = new Date();
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff + offsetWeeks * 7);
  const fmt = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const sun = new Date(d);
  sun.setDate(d.getDate() + 6);
  return { monday: fmt(d), sunday: fmt(sun) };
}

test.describe('@real Story 29: Part-time multi-segment schedule & payroll smoke (Isolated DB)', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('persists sorted segments, aggregates exact payroll hours, copies week, records audit diff, and enforces negative 422s', async ({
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
      const { monday, sunday } = getMondayIso(2);
      const nextWeek = getMondayIso(3);

      const initialWeek = (await (
        await admin.request.get(`/api/v1/schedules?weekStartDate=${monday}`, { headers })
      ).json()) as {
        availableEmployees: Array<{ id: number; shortName: string }>;
      };
      expect(initialWeek.availableEmployees.length).toBeGreaterThanOrEqual(1);
      const empId = initialWeek.availableEmployees[0]!.id;

      // Save unsorted 2 segments (15:00-18:00 & 09:00-12:00) on Part-time Monday
      const makeCells = (
        timeSlot: string,
        attendances?: ScheduleAttendanceEntry[],
        employeeIds: number[] = [],
      ) =>
        Array.from({ length: 7 }, (_, dayOfWeek) => ({
          dayOfWeek,
          timeSlot,
          employeeIds: dayOfWeek === 0 ? employeeIds : [],
          ...(dayOfWeek === 0 && attendances ? { attendances } : {}),
        }));

      const saveRes = await admin.request.put('/api/v1/schedules/bulk-save', {
        headers,
        data: {
          weekStartDate: monday,
          cells: makeCells(
            'Part-time',
            [
              {
                employeeId: empId,
                mode: 'CUSTOM_HOURS',
                startTime: '15:00',
                endTime: '18:00',
                segments: [
                  { startTime: '15:00', endTime: '18:00' },
                  { startTime: '09:00', endTime: '12:00' },
                ],
              },
            ],
            [empId],
          ),
        },
      });
      expect(saveRes.status()).toBe(200);

      // Reload confirms segments sorted ascending in PostgreSQL JSONB
      const reloaded = (await (
        await admin.request.get(`/api/v1/schedules?weekStartDate=${monday}`, { headers })
      ).json()) as {
        cells: Array<{ dayOfWeek: number; timeSlot: string; attendances: ScheduleAttendanceEntry[] }>;
      };
      const ptMonday = reloaded.cells.find((c) => c.dayOfWeek === 0 && c.timeSlot === 'Part-time');
      expect(ptMonday?.attendances).toEqual([
        {
          employeeId: empId,
          mode: 'CUSTOM_HOURS',
          startTime: '09:00',
          endTime: '12:00',
          segments: [
            { startTime: '09:00', endTime: '12:00' },
            { startTime: '15:00', endTime: '18:00' },
          ],
        },
      ]);

      // Payroll aggregates exact 6 hours
      const payrollRes = await admin.request.get(
        `/api/v1/payroll?fromDate=${monday}&toDate=${sunday}`,
        { headers },
      );
      expect(payrollRes.ok()).toBeTruthy();
      const payroll = (await payrollRes.json()) as {
        config: { defaultPartTimeHourlyRate: number };
        items: Array<{
          employeeId: number;
          scheduleCustomHours: number;
          customHours: number;
          totalSalary: number;
        }>;
      };
      const empPayroll = payroll.items.find((r) => r.employeeId === empId);
      expect(empPayroll?.scheduleCustomHours).toBe(6);
      expect(empPayroll?.customHours).toBe(6);
      expect(empPayroll?.totalSalary).toBe(6 * payroll.config.defaultPartTimeHourlyRate);

      // Copy previous week keeps both segments
      const copyRes = await admin.request.post('/api/v1/schedules/copy-previous-week', {
        headers,
        data: { sourceWeekStartDate: monday, targetWeekStartDate: nextWeek.monday },
      });
      expect(copyRes.ok()).toBeTruthy();
      const nextLoaded = (await (
        await admin.request.get(`/api/v1/schedules?weekStartDate=${nextWeek.monday}`, { headers })
      ).json()) as {
        cells: Array<{ dayOfWeek: number; timeSlot: string; attendances: ScheduleAttendanceEntry[] }>;
      };
      expect(
        nextLoaded.cells.find((c) => c.dayOfWeek === 0 && c.timeSlot === 'Part-time')?.attendances[0]?.segments,
      ).toEqual([
        { startTime: '09:00', endTime: '12:00' },
        { startTime: '15:00', endTime: '18:00' },
      ]);

      // Audit log captures multi-segment diff text
      const auditRes = await admin.request.get('/api/v1/audit-logs/SCHEDULES', { headers });
      expect(auditRes.ok()).toBeTruthy();
      expect(JSON.stringify(await auditRes.json())).toContain('09:00-12:00, 15:00-18:00');

      // Negative API validations (422)
      const negativePayloads = [
        // Full-time > 1 segment
        makeCells(
          'Full-time',
          [
            {
              employeeId: empId,
              mode: 'CUSTOM_HOURS',
              segments: [
                { startTime: '09:00', endTime: '12:00' },
                { startTime: '15:00', endTime: '18:00' },
              ],
            },
          ],
          [empId],
        ),
        // Overlapping Part-time segments
        makeCells(
          'Part-time',
          [
            {
              employeeId: empId,
              mode: 'CUSTOM_HOURS',
              segments: [
                { startTime: '09:00', endTime: '13:00' },
                { startTime: '12:00', endTime: '16:00' },
              ],
            },
          ],
          [empId],
        ),
        // 0-minute segment
        makeCells(
          'Part-time',
          [
            {
              employeeId: empId,
              mode: 'CUSTOM_HOURS',
              segments: [{ startTime: '09:00', endTime: '09:00' }],
            },
          ],
          [empId],
        ),
        // 5 segments (> max 4)
        makeCells(
          'Part-time',
          [
            {
              employeeId: empId,
              mode: 'CUSTOM_HOURS',
              segments: [
                { startTime: '06:00', endTime: '07:00' },
                { startTime: '08:00', endTime: '09:00' },
                { startTime: '10:00', endTime: '11:00' },
                { startTime: '12:00', endTime: '13:00' },
                { startTime: '14:00', endTime: '15:00' },
              ],
            },
          ],
          [empId],
        ),
      ];

      for (const cells of negativePayloads) {
        const badRes = await admin.request.put('/api/v1/schedules/bulk-save', {
          headers,
          data: { weekStartDate: monday, cells },
        });
        expect(badRes.status()).toBe(422);
        expect((await badRes.json()).code).toBe(ErrorCodes.VALIDATION_FAILED);
      }

      // RBAC 403: read-only viewer cannot save multi-segment schedules
      const forbiddenRes = await viewer.request.put('/api/v1/schedules/bulk-save', {
        headers: viewerHeaders,
        data: {
          weekStartDate: monday,
          cells: makeCells('Part-time', [{ employeeId: empId, mode: 'CUSTOM_HOURS', startTime: '09:00', endTime: '12:00' }], [empId]),
        },
      });
      expect(forbiddenRes.status()).toBe(403);
      expect((await forbiddenRes.json()).code).toBe(ErrorCodes.RBAC_PERMISSION_DENIED);

      // Check UI renders chip & payroll row cleanly after DB save (reuses authenticated refresh cookie)
      const page = await admin.newPage();
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto('/schedules', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('schedule-matrix-table')).toBeVisible();
      await page.getByTestId('next-week-btn').click();
      await page.getByTestId('next-week-btn').click();
      await expect(page.getByTestId(`schedule-tag-${empId}`)).toContainText('(09:00-12:00, 15:00-18:00)');

      await page.goto('/payroll', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('payroll-page')).toBeVisible();
      await page.getByTestId('payroll-from-date').fill(monday);
      await page.getByTestId('payroll-to-date').fill(sunday);
      const row = page.locator('tr', { has: page.getByTestId(`payroll-short-name-${empId}`) });
      await expect(row).toContainText('6 giờ');
    } finally {
      await viewer.close();
      await admin.close();
    }
  });
});
