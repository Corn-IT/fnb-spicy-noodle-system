import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api-client';
import {
  useCreateEmployeeMutation,
  useDeleteEmployeeMutation,
  useEmployeeDetailQuery,
  useEmployeesQuery,
  useMdmLookupForEmployeesQuery,
  usePermanentDeleteEmployeeMutation,
  useSetEmployeeActiveMutation,
  useUpdateEmployeeMutation,
} from '../employees.api';

function makeWrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe('employees.api hooks', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('exercises employee queries and mutations with expected API endpoints and cache invalidations', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/employees') return { page: 1, limit: 20, total: 0, items: [] };
      if (url === '/api/v1/employees/12') return { id: 12, fullName: 'Nguyễn A', shortName: 'A' };
      return [];
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({ id: 12 });
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValue({ id: 12 });
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({ id: 12, isActive: false });
    const delSpy = vi.spyOn(apiClient, 'delete').mockResolvedValue({ id: 12, deleted: true });

    const { result } = renderHook(
      () => ({
        list: useEmployeesQuery({ page: 1, limit: 20, includeDeleted: false, inactiveOnly: false }),
        detail: useEmployeeDetailQuery(12),
        mdm: useMdmLookupForEmployeesQuery('POSITION'),
        create: useCreateEmployeeMutation(),
        update: useUpdateEmployeeMutation(12),
        softDelete: useDeleteEmployeeMutation(),
        permDelete: usePermanentDeleteEmployeeMutation(),
        setActive: useSetEmployeeActiveMutation(),
      }),
      { wrapper: makeWrapper(client) },
    );

    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.detail.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.mdm.isSuccess).toBe(true));
    expect(getSpy).toHaveBeenCalledWith('/api/v1/employees/12');
    expect(getSpy).toHaveBeenCalledWith('/api/v1/mdm/lookup', {
      params: { category: 'POSITION', page: 1, limit: 100 },
    });

    await result.current.create.mutateAsync({ fullName: 'Test', positionId: 1, specialtyId: 1 } as never);
    await result.current.update.mutateAsync({ fullName: 'Test 2' } as never);
    await result.current.softDelete.mutateAsync(12);
    await result.current.permDelete.mutateAsync(12);
    await result.current.setActive.mutateAsync({ employeeId: 12, isActive: false });

    expect(postSpy).toHaveBeenCalledWith('/api/v1/employees', expect.objectContaining({ fullName: 'Test' }));
    expect(putSpy).toHaveBeenCalledWith('/api/v1/employees/12', expect.objectContaining({ fullName: 'Test 2' }));
    expect(delSpy).toHaveBeenCalledWith('/api/v1/employees/12');
    expect(delSpy).toHaveBeenCalledWith('/api/v1/employees/12/permanent');
    expect(patchSpy).toHaveBeenCalledWith('/api/v1/employees/12/status', { isActive: false });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['employees'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['schedules'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['payroll'] });
    client.clear();
  });
});
