import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api-client';
import {
  useBulkSaveScheduleMutation,
  useCopyPreviousWeekMutation,
  useScheduleWeekQuery,
} from '../schedules.api';

function makeWrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe('schedules.api hooks', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches week schedule and invalidates schedules/payroll/audit queries on bulk-save & copy-week', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      weekStartDate: '2026-11-23',
      cells: [],
      availableEmployees: [],
    });
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ saved: 3 });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ copied: 5 });

    const { result } = renderHook(
      () => ({
        query: useScheduleWeekQuery('2026-11-23'),
        bulkSave: useBulkSaveScheduleMutation(),
        copyPrev: useCopyPreviousWeekMutation(),
      }),
      { wrapper: makeWrapper(client) },
    );

    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(getSpy).toHaveBeenCalledWith('/api/v1/schedules', { params: { weekStartDate: '2026-11-23' } });

    await result.current.bulkSave.mutateAsync({ weekStartDate: '2026-11-23', cells: [] });
    expect(putSpy).toHaveBeenCalledWith('/api/v1/schedules/bulk-save', { weekStartDate: '2026-11-23', cells: [] });

    await result.current.copyPrev.mutateAsync({
      sourceWeekStartDate: '2026-11-16',
      targetWeekStartDate: '2026-11-23',
    });
    expect(postSpy).toHaveBeenCalledWith('/api/v1/schedules/copy-previous-week', {
      sourceWeekStartDate: '2026-11-16',
      targetWeekStartDate: '2026-11-23',
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['schedules'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['payroll'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['audit-logs', 'SCHEDULES'] });
    client.clear();
  });
});
