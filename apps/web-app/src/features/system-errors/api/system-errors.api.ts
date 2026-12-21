import {
  BulkUpdateSystemErrorStatusResponseSchema,
  SystemErrorIssueDetailResponseSchema,
  SystemErrorIssueSummarySchema,
  SystemErrorListResponseSchema,
  type BulkUpdateSystemErrorStatusRequest,
  type BulkUpdateSystemErrorStatusResponse,
  type ListSystemErrorsQuery,
  type SystemErrorIssueDetailResponse,
  type SystemErrorIssueSummary,
  type SystemErrorListResponse,
  type UpdateSystemErrorStatusRequest,
} from '@fnb/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '@/lib/api-client';

export const SYSTEM_ERRORS_QUERY_KEY = ['system-errors'] as const;

export function useSystemErrorsList(filter: ListSystemErrorsQuery) {
  return useQuery<SystemErrorListResponse>({
    queryKey: [...SYSTEM_ERRORS_QUERY_KEY, 'list', filter],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const data = await apiClient.get('/api/v1/system-errors', {
        params: {
          status: filter.status,
          source: filter.source,
          severity: filter.severity,
          ...(filter.category && filter.category !== 'ALL' ? { category: filter.category } : {}),
          ...(filter.keyword ? { keyword: filter.keyword } : {}),
          page: filter.page,
          limit: filter.limit,
        },
      });
      return SystemErrorListResponseSchema.parse(data);
    },
  });
}

export function useSystemErrorIssueDetail(issueId: string | null, eventId?: string | null) {
  return useQuery<SystemErrorIssueDetailResponse>({
    queryKey: [...SYSTEM_ERRORS_QUERY_KEY, 'issue', issueId, eventId ?? 'latest'],
    enabled: Boolean(issueId),
    queryFn: async () => {
      const data = await apiClient.get(`/api/v1/system-errors/${issueId}`, {
        params: eventId ? { eventId } : undefined,
      });
      return SystemErrorIssueDetailResponseSchema.parse(data);
    },
  });
}

export function useSystemErrorEventDetail(eventId: string | null) {
  return useQuery<SystemErrorIssueDetailResponse>({
    queryKey: [...SYSTEM_ERRORS_QUERY_KEY, 'event', eventId],
    enabled: Boolean(eventId),
    queryFn: async () => {
      const data = await apiClient.get(`/api/v1/system-errors/events/${eventId}`);
      return SystemErrorIssueDetailResponseSchema.parse(data);
    },
  });
}

export function useUpdateSystemErrorStatus() {
  const queryClient = useQueryClient();

  return useMutation<
    SystemErrorIssueSummary,
    Error,
    { issueId: string; payload: UpdateSystemErrorStatusRequest }
  >({
    mutationFn: async ({ issueId, payload }) => {
      const data = await apiClient.patch(`/api/v1/system-errors/${issueId}/status`, payload);
      return SystemErrorIssueSummarySchema.parse(data);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SYSTEM_ERRORS_QUERY_KEY });
    },
  });
}

export function useBulkUpdateSystemErrorStatus() {
  const queryClient = useQueryClient();

  return useMutation<
    BulkUpdateSystemErrorStatusResponse,
    Error,
    BulkUpdateSystemErrorStatusRequest
  >({
    mutationFn: async (payload) => {
      const data = await apiClient.patch('/api/v1/system-errors/bulk-status', payload);
      return BulkUpdateSystemErrorStatusResponseSchema.parse(data);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SYSTEM_ERRORS_QUERY_KEY });
    },
  });
}
