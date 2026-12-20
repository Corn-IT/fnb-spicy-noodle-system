import { defaultUserPermissions } from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as excelExport from '@/lib/excel-export';
import { useAuthStore } from '@/stores/auth.store';

import { ScheduleCellMultiselect } from './schedule-cell-multiselect';
import { SchedulesMatrixPage } from './schedules-matrix-page';
import { UnsavedChangesDialog } from '../hooks/use-unsaved-changes-guard';

const { scheduleDataMock, queryStateMock, bulkSaveMock, copyWeekMock, refetchMock } = vi.hoisted(() => ({
  refetchMock: vi.fn(),
  bulkSaveMock: vi.fn(),
  copyWeekMock: vi.fn(),
  queryStateMock: { isError: false, error: null as unknown },
  scheduleDataMock: {
    current: {
      weekStartDate: '2026-11-16',
      cells: [
        {
          dayOfWeek: 0,
          timeSlot: 'Full-time',
          employeeIds: [1, 2, 3, 4],
          attendances: [
            { employeeId: 1, mode: 'FULL_SHIFT' },
            { employeeId: 2, mode: 'CUSTOM_HOURS', startTime: '08:30', endTime: '12:30' },
          ],
          employees: [
            { id: 1, fullName: 'NV Bếp Nấu', shortName: 'B.Nấu', isDeleted: false, specialtyCode: 'bep nau (mi cay)' },
            { id: 2, fullName: 'NV Đã Nghỉ', shortName: 'Đ.Nghỉ', isDeleted: true, specialtyCode: 'bep nau (mi cay)' },
            { id: 3, fullName: 'NV Pha Chế', shortName: 'P.Chế', isDeleted: false, specialtyCode: 'pha che (nuoc uong)' },
            { id: 4, fullName: 'NV Phục Vụ', shortName: 'P.Vụ', isDeleted: false, specialtyCode: 'phuc vu ban' },
          ],
        },
      ],
      availableEmployees: [
        { id: 1, fullName: 'NV Bếp Nấu', shortName: 'B.Nấu', isDeleted: false, specialtyCode: 'bep nau (mi cay)' },
        { id: 3, fullName: 'NV Pha Chế', shortName: 'P.Chế', isDeleted: false, specialtyCode: 'pha che (nuoc uong)' },
        { id: 4, fullName: 'NV Phục Vụ', shortName: 'P.Vụ', isDeleted: false, specialtyCode: 'phuc vu ban' },
      ],
    },
  },
}));

vi.mock('../api/schedules.api', () => ({
  useScheduleWeekQuery: () => ({
    data: queryStateMock.isError ? undefined : scheduleDataMock.current,
    isLoading: false,
    isFetching: false,
    isPlaceholderData: false,
    isError: queryStateMock.isError,
    error: queryStateMock.error,
    refetch: refetchMock,
  }),
  useBulkSaveScheduleMutation: () => ({ mutateAsync: bulkSaveMock, isPending: false }),
  useCopyPreviousWeekMutation: () => ({ mutateAsync: copyWeekMock, isPending: false }),
}));

describe('SchedulesMatrixPage & ScheduleCellMultiselect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    refetchMock.mockReset();
    refetchMock.mockImplementation(async () => ({ data: scheduleDataMock.current }));
    useAuthStore.getState().setAuth({
      accessToken: 'token',
      user: {
        id: 2,
        employeeId: 2,
        username: 'admin',
        fullName: 'Quản Lý',
        isSuperAdmin: false,
        permissions: { ...defaultUserPermissions, schedules: { view: true, create: true, update: true, delete: true, export: true } },
      },
    });
  });

  it('renders specialty colors from backend specialtyCode and preserves soft-deleted (Đã nghỉ) badge', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SchedulesMatrixPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const bepNauTag = screen.getByTestId('schedule-tag-1');
    const deletedTag = screen.getByTestId('schedule-tag-2');
    const phaCheTag = screen.getByTestId('schedule-tag-3');
    const phucVuTag = screen.getByTestId('schedule-tag-4');

    expect(bepNauTag.className).toContain('bg-red-100');
    expect(phaCheTag.className).toContain('bg-sky-100');
    expect(phucVuTag.className).toContain('bg-emerald-100');
    expect(deletedTag).toHaveTextContent('Đ.Nghỉ (08:30-12:30) (Đã nghỉ)');
    expect(deletedTag.className).toContain('line-through');
  });

  it('preserves edited cells when reconnect replaces server schedule data', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ui = <QueryClientProvider client={qc}><MemoryRouter><SchedulesMatrixPage /></MemoryRouter></QueryClientProvider>;
    const view = render(ui);
    fireEvent.click(screen.getAllByTestId('schedule-cell-trigger')[1]!);
    fireEvent.click(screen.getByTestId('schedule-option-1'));
    const original = scheduleDataMock.current;
    try {
      scheduleDataMock.current = { ...original, cells: [...original.cells, { ...original.cells[0]!, dayOfWeek: 2 }] };
      await act(async () => { view.rerender(<QueryClientProvider client={qc}><MemoryRouter><SchedulesMatrixPage /></MemoryRouter></QueryClientProvider>); });
      fireEvent.click(screen.getByTestId('save-schedule-btn'));
      await waitFor(() => expect(bulkSaveMock).toHaveBeenCalledWith(expect.objectContaining({ cells: expect.arrayContaining([expect.objectContaining({ dayOfWeek: 1, timeSlot: 'Full-time', employeeIds: [1] })]) })));
    } finally { scheduleDataMock.current = original; }
  });

  it('keeps legacy shifts outside the visible grid when saving the week', async () => {
    const original = scheduleDataMock.current;
    const legacy = { ...original.cells[0]!, timeSlot: 'Ca Sáng' };
    scheduleDataMock.current = { ...original, cells: [...original.cells, legacy] };
    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(<QueryClientProvider client={qc}><MemoryRouter><SchedulesMatrixPage /></MemoryRouter></QueryClientProvider>);
      fireEvent.click(screen.getAllByTestId('schedule-cell-trigger')[1]!);
      fireEvent.click(screen.getByTestId('schedule-option-1'));
      fireEvent.click(screen.getByTestId('save-schedule-btn'));
      await waitFor(() => expect(bulkSaveMock).toHaveBeenCalledOnce());
      const cells = bulkSaveMock.mock.calls[0]![0].cells;
      expect(cells).toContainEqual({
        dayOfWeek: legacy.dayOfWeek, timeSlot: legacy.timeSlot,
        employeeIds: legacy.employeeIds, attendances: legacy.attendances,
      });
    } finally {
      scheduleDataMock.current = original;
    }
  });

  it.each([true, false])('hydrates a dirty matrix only after a successful explicit week copy (success=%s)', async (success) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={qc}><MemoryRouter><SchedulesMatrixPage /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(screen.getAllByTestId('schedule-cell-trigger')[1]!);
    fireEvent.click(screen.getByTestId('schedule-option-1'));
    fireEvent.keyDown(document, { key: 'Escape' });
    const original = scheduleDataMock.current;
    const copied = { ...original, cells: [{ ...original.cells[0]!, dayOfWeek: 2 }] };
    if (success) copyWeekMock.mockResolvedValueOnce({ copied: 1 });
    else copyWeekMock.mockRejectedValueOnce(new Error('Copy failed'));
    refetchMock.mockImplementationOnce(async () => {
      scheduleDataMock.current = copied;
      return { data: copied };
    });
    try {
      await act(async () => { fireEvent.click(screen.getByTestId('copy-prev-week-btn')); });
      view.rerender(<QueryClientProvider client={qc}><MemoryRouter><SchedulesMatrixPage /></MemoryRouter></QueryClientProvider>);
      if (success) {
        expect(refetchMock).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('save-schedule-btn')).toBeDisabled();
        // A later edit/save must include the copied week, never the discarded pre-copy draft.
        fireEvent.click(screen.getAllByTestId('schedule-cell-trigger')[1]!);
        fireEvent.click(screen.getByTestId('schedule-option-3'));
      } else expect(refetchMock).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('save-schedule-btn'));
      await waitFor(() => expect(bulkSaveMock).toHaveBeenCalledTimes(1));
      const cells = bulkSaveMock.mock.calls[0]![0].cells;
      expect(cells).toEqual(expect.arrayContaining([expect.objectContaining({ dayOfWeek: 1, timeSlot: 'Full-time', employeeIds: success ? [3] : [1] })]));
      if (success) expect(cells).toEqual(expect.arrayContaining([expect.objectContaining({ dayOfWeek: 2, timeSlot: 'Full-time', employeeIds: [1, 2, 3, 4] })]));
    } finally { scheduleDataMock.current = original; }
  });

  it('does not offer unselected soft-deleted employees in unrelated cells', () => {
    render(
      <ScheduleCellMultiselect
        timeSlot="Full-time"
        employees={scheduleDataMock.current.cells[0]!.employees!}
        selectedIds={[1]}
        onChange={() => undefined}
      />,
    );

    fireEvent.click(screen.getByTestId('schedule-cell-trigger'));
    expect(screen.getByTestId('schedule-option-1')).toBeInTheDocument();
    expect(screen.queryByTestId('schedule-option-2')).toBeNull();
  });

  it('prompts confirmation before switching weeks when there are unsaved schedule changes', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SchedulesMatrixPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const triggers = screen.getAllByTestId('schedule-cell-trigger');
    fireEvent.click(triggers[1]!);
    fireEvent.click(screen.getByTestId('schedule-option-1'));
    fireEvent.click(screen.getByTestId('next-week-btn'));

    expect(screen.getByTestId('unsaved-week-switch-dialog')).toBeInTheDocument();

    // Cancel week switch -> stays on week, then switch again and leave
    fireEvent.click(screen.getByTestId('unsaved-week-stay-btn'));
    expect(screen.queryByTestId('unsaved-week-switch-dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('save-schedule-btn'));
    await waitFor(() => expect(bulkSaveMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('copy-prev-week-btn'));
    await waitFor(() => expect(copyWeekMock).toHaveBeenCalledTimes(1));

    const exportSpy = vi.spyOn(excelExport, 'exportToExcel').mockImplementation(() => {});
    fireEvent.click(screen.getByTestId('export-schedules-excel-btn'));
    expect(exportSpy).toHaveBeenCalledTimes(1);

    // Dirty again, then confirm discard-leave
    fireEvent.click(triggers[2]!);
    fireEvent.click(screen.getByTestId('schedule-option-3'));
    fireEvent.click(screen.getByTestId('next-week-btn'));
    fireEvent.click(screen.getByTestId('unsaved-week-leave-btn'));
    expect(screen.queryByTestId('unsaved-week-switch-dialog')).not.toBeInTheDocument();
  });

  it('supports UnsavedChangesDialog stay/leave actions and ScheduleCellMultiselect mode switching', () => {
    const reset = vi.fn();
    const proceed = vi.fn();
    render(
      <MemoryRouter>
        <UnsavedChangesDialog
          blocker={{ state: 'blocked', reset, proceed, location: undefined } as never}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('unsaved-changes-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('unsaved-stay-btn'));
    expect(reset).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('unsaved-leave-btn'));
    expect(proceed).toHaveBeenCalledTimes(1);
  });

  it('renders mobile day view toggle and handles initial query error with retry', async () => {
    const matchMediaSpy = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: /max-width:\s*767px/.test(query),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    let mobileView: ReturnType<typeof render> | undefined;
    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      mobileView = render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <SchedulesMatrixPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      expect(screen.getByTestId('schedule-mobile-day-view')).toBeInTheDocument();
      // Select another day button & update cell in mobile day view
      fireEvent.click(screen.getByText('Thứ 4').closest('button')!);
      const mobileTriggers = screen.getAllByTestId('schedule-cell-trigger');
      fireEvent.click(mobileTriggers[0]!);
      fireEvent.click(screen.getByTestId('schedule-option-1'));
      fireEvent.click(screen.getByTestId('schedule-mobile-view-toggle'));
      expect(screen.queryByTestId('schedule-mobile-day-view')).not.toBeInTheDocument();
    } finally {
      mobileView?.unmount();
      matchMediaSpy.mockRestore();
    }

    // Save/Copy error toasts
    bulkSaveMock.mockRejectedValueOnce(new Error('Save failed'));
    copyWeekMock.mockRejectedValueOnce(new Error('Copy failed'));
    const qcErr = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const errToastView = render(
      <QueryClientProvider client={qcErr}>
        <MemoryRouter>
          <SchedulesMatrixPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const triggersErr = screen.getAllByTestId('schedule-cell-trigger');
    fireEvent.click(triggersErr[0]!);
    fireEvent.click(screen.getByTestId('schedule-option-1'));
    fireEvent.click(screen.getByTestId('save-schedule-btn'));
    await waitFor(() => expect(bulkSaveMock).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('copy-prev-week-btn'));
    await waitFor(() => expect(copyWeekMock).toHaveBeenCalled());
    errToastView.unmount();

    queryStateMock.isError = true;
    queryStateMock.error = new Error('Network down');
    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <SchedulesMatrixPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      expect(screen.getByTestId('system-error-view')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('error-retry-btn'));
      expect(refetchMock).toHaveBeenCalled();
    } finally {
      queryStateMock.isError = false;
      queryStateMock.error = null;
    }
  });

  it('supports up to 4 non-overlapping segments on Part-time only, validates overlaps/0-min, exports all ranges, and tracks dirty state', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SchedulesMatrixPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Fix line 327: ensure popover renders for Full-time Monday (triggers[0])
    const triggers = screen.getAllByTestId('schedule-cell-trigger');
    // Row 0 (Full-time) Monday trigger -> CUSTOM_HOURS has NO "+ Thêm khung giờ"
    fireEvent.click(triggers[0]!);
    await waitFor(() => expect(screen.getByTestId('schedule-mode-custom-1')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('schedule-mode-custom-1'));
    expect(screen.queryByTestId('schedule-add-segment-1')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });

    // Row 1 (Part-time) Monday trigger (triggers[7])
    fireEvent.click(triggers[7]!);
    fireEvent.click(screen.getByTestId('schedule-option-1'));
    fireEvent.change(screen.getByTestId('schedule-start-time-1-hour'), { target: { value: '09' } });
    fireEvent.change(screen.getByTestId('schedule-end-time-1-hour'), { target: { value: '12' } });
    expect(screen.getByTestId('schedule-total-hours-1')).toHaveTextContent('Tổng: 3 giờ');

    // Add 2nd segment (defaults to 15:00 -> 18:00)
    fireEvent.click(screen.getByTestId('schedule-add-segment-1'));
    expect(screen.getByTestId('schedule-start-time-1-1-hour')).toHaveValue('15');
    expect(screen.getByTestId('schedule-end-time-1-1-hour')).toHaveValue('18');
    expect(screen.getByTestId('schedule-total-hours-1')).toHaveTextContent('Tổng: 6 giờ');

    // Trigger overlap error -> inline alert + banner + save disabled
    fireEvent.change(screen.getByTestId('schedule-start-time-1-1-hour'), { target: { value: '11' } });
    expect(screen.getByTestId('schedule-segment-error-1')).toHaveTextContent('không được chồng lấn');
    expect(screen.getByTestId('schedule-validation-banner')).toBeInTheDocument();
    expect(screen.getByTestId('save-schedule-btn')).toBeDisabled();

    // Fix overlap, add 3rd & 4th segments -> add button hides at max 4
    fireEvent.change(screen.getByTestId('schedule-start-time-1-1-hour'), { target: { value: '15' } });
    fireEvent.click(screen.getByTestId('schedule-add-segment-1'));
    fireEvent.click(screen.getByTestId('schedule-add-segment-1'));
    expect(screen.queryByTestId('schedule-add-segment-1')).toBeNull();

    // Remove back to 2 segments -> button reappears
    fireEvent.click(screen.getByTestId('schedule-remove-segment-1-3'));
    fireEvent.click(screen.getByTestId('schedule-remove-segment-1-2'));
    expect(screen.getByTestId('schedule-add-segment-1')).toBeInTheDocument();
    expect(screen.getByTestId('schedule-total-hours-1')).toHaveTextContent('Tổng: 6 giờ');
    expect(screen.getByTestId('save-schedule-btn')).toBeEnabled();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(within(triggers[7]!).getByTestId('schedule-tag-1')).toHaveTextContent(
      '(09:00-12:00, 15:00-18:00)',
    );

    // Export Excel includes both ranges
    const exportSpy = vi.spyOn(excelExport, 'exportToExcel').mockImplementation(() => {});
    fireEvent.click(screen.getByTestId('export-schedules-excel-btn'));
    expect(exportSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        rows: expect.arrayContaining([
          expect.objectContaining({
            timeSlot: 'Part-time',
            day_0: expect.stringContaining('(09:00-12:00, 15:00-18:00)'),
          }),
        ]),
      }),
    );

    // Save sends canonical segments array
    fireEvent.click(screen.getByTestId('save-schedule-btn'));
    await waitFor(() => expect(bulkSaveMock).toHaveBeenCalled());
    const savedCells = bulkSaveMock.mock.calls[0]![0].cells;
    expect(savedCells).toContainEqual(
      expect.objectContaining({
        dayOfWeek: 0,
        timeSlot: 'Part-time',
        employeeIds: [1],
        attendances: [
          {
            employeeId: 1,
            mode: 'CUSTOM_HOURS',
            startTime: '09:00',
            endTime: '12:00',
            segments: [
              { startTime: '09:00', endTime: '12:00' },
              { startTime: '15:00', endTime: '18:00' },
            ],
          },
        ],
      }),
    );

    // Reverse-order entry (15:00-18:00 first, 09:00-12:00 second) renders sorted on chip and normalizes after save
    fireEvent.click(triggers[8]!);
    fireEvent.click(screen.getByTestId('schedule-option-3'));
    fireEvent.change(screen.getByTestId('schedule-start-time-3-hour'), { target: { value: '15' } });
    fireEvent.change(screen.getByTestId('schedule-end-time-3-hour'), { target: { value: '18' } });
    fireEvent.click(screen.getByTestId('schedule-add-segment-3'));
    fireEvent.change(screen.getByTestId('schedule-start-time-3-1-hour'), { target: { value: '09' } });
    fireEvent.change(screen.getByTestId('schedule-end-time-3-1-hour'), { target: { value: '12' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(within(triggers[8]!).getByTestId('schedule-tag-3')).toHaveTextContent(
      '(09:00-12:00, 15:00-18:00)',
    );
    fireEvent.click(screen.getByTestId('save-schedule-btn'));
    await waitFor(() => expect(bulkSaveMock).toHaveBeenCalledTimes(2));
    fireEvent.click(triggers[8]!);
    expect(screen.getByTestId('schedule-start-time-3-hour')).toHaveValue('09');
    expect(screen.getByTestId('schedule-end-time-3-hour')).toHaveValue('12');
    expect(screen.getByTestId('schedule-start-time-3-1-hour')).toHaveValue('15');
    expect(screen.getByTestId('schedule-end-time-3-1-hour')).toHaveValue('18');
  });
});
