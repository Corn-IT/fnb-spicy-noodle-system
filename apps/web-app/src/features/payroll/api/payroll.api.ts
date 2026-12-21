import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type CreateSalaryAdvanceInput,
  type PayrollConfig,
  type PayrollQuery,
  type PayrollRow,
  type PayrollSummaryResponse,
  type SalaryAdvance,
  type SalaryAdvanceListResponse,
  type UpdateEmployeePayrollInput,
  type UpdatePayrollConfigInput,
  type UpdateSalaryAdvanceInput,
} from '@fnb/shared';

import { apiClient } from '@/lib/api-client';
import { HR_SOCKET_SYNCED_STALE_TIME_MS } from '@/lib/route-prefetch';

export function usePayrollSummaryQuery(query: PayrollQuery) {
  return useQuery({
    queryKey: ['payroll', query],
    queryFn: () =>
      apiClient.get<PayrollSummaryResponse>('/api/v1/payroll', {
        params: {
          fromDate: query.fromDate,
          toDate: query.toDate,
          keyword: query.keyword || undefined,
        },
      }),
    enabled: Boolean(query.fromDate && query.toDate && query.fromDate <= query.toDate),
    staleTime: HR_SOCKET_SYNCED_STALE_TIME_MS,
    placeholderData: keepPreviousData,
  });
}

export function useUpdatePayrollConfigMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: UpdatePayrollConfigInput) =>
      apiClient.put<PayrollConfig>('/api/v1/payroll/config', body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs', 'PAYROLL'] });
    },
  });
}

export function useUpdateEmployeePayrollMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      employeeId,
      body,
    }: {
      employeeId: number;
      body: UpdateEmployeePayrollInput;
    }) => apiClient.put<PayrollRow | null>(`/api/v1/payroll/employees/${employeeId}`, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs', 'PAYROLL'] });
    },
  });
}

export function useEmployeeAdvancesQuery(
  employeeId: number | null,
  fromDate: string,
  toDate: string,
) {
  return useQuery({
    queryKey: ['payroll-advances', employeeId, fromDate, toDate],
    queryFn: () =>
      apiClient.get<SalaryAdvanceListResponse>(`/api/v1/payroll/employees/${employeeId}/advances`, {
        params: { fromDate, toDate },
      }),
    enabled: Boolean(employeeId && fromDate && toDate && fromDate <= toDate),
    staleTime: HR_SOCKET_SYNCED_STALE_TIME_MS,
  });
}

export function useCreateSalaryAdvanceMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      employeeId,
      body,
    }: {
      employeeId: number;
      body: CreateSalaryAdvanceInput;
    }) => apiClient.post<SalaryAdvance>(`/api/v1/payroll/employees/${employeeId}/advances`, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll'] });
      void queryClient.invalidateQueries({ queryKey: ['payroll-advances'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs', 'PAYROLL'] });
    },
  });
}

export function useUpdateSalaryAdvanceMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      advanceId,
      body,
    }: {
      advanceId: number;
      body: UpdateSalaryAdvanceInput;
    }) => apiClient.put<SalaryAdvance>(`/api/v1/payroll/advances/${advanceId}`, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll'] });
      void queryClient.invalidateQueries({ queryKey: ['payroll-advances'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs', 'PAYROLL'] });
    },
  });
}

export function useDeleteSalaryAdvanceMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (advanceId: number) =>
      apiClient.delete<{ id: number; deleted: true }>(`/api/v1/payroll/advances/${advanceId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll'] });
      void queryClient.invalidateQueries({ queryKey: ['payroll-advances'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs', 'PAYROLL'] });
    },
  });
}
