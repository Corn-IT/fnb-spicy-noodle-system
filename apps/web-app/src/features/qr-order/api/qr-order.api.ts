import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import * as React from 'react';
import {
  CreateQrOrderSchema,
  PublicMenuResponseSchema,
  QrOrderResponseSchema,
  QR_GUEST_SESSION_HEADER,
  type CreateQrOrderInput,
  type PublicMenuResponse,
  type QrOrderResponse,
} from '@fnb/shared';

import { apiClient } from '@/lib/api-client';
import { reloadWithCooldown } from '@/lib/app-version-sync';

function createQrVersionMismatchError(message: string, cause?: unknown): Error {
  const err = new Error(message, cause !== undefined ? { cause } : undefined);
  err.name = 'AppVersionMismatchError';
  return err;
}

export interface GuestQrCoordinates {
  lat: number;
  lng: number;
}

export interface GuestQrSessionFilter {
  activeOrderId?: number | null;
  guestSessionToken?: string | null;
  joinCurrentOrder?: boolean;
}

const queriedOrderIdByResponse = new WeakMap<PublicMenuResponse, number | null>();

export function markPublicMenuQueriedOrderId(
  response: PublicMenuResponse,
  orderId: number | null,
): void {
  queriedOrderIdByResponse.set(response, orderId);
}

export const qrOrderQueryKeys = {
  publicMenu: (qrToken: string, coords?: GuestQrCoordinates | null) =>
    coords ? (['public-menu', qrToken, coords] as const) : (['public-menu', qrToken] as const),
};

export async function fetchPublicMenu(
  qrToken: string,
  coords?: GuestQrCoordinates | null,
  session?: GuestQrSessionFilter | null,
): Promise<PublicMenuResponse> {
  const activeOrderId = session?.activeOrderId ?? null;
  const guestSessionToken = session?.guestSessionToken ?? null;
  const joinCurrentOrder = !activeOrderId && Boolean(session?.joinCurrentOrder);
  const raw = await apiClient.get<unknown>('/api/v1/public/menu', {
    params: {
      token: qrToken,
      lat: coords?.lat,
      lng: coords?.lng,
      ...(activeOrderId ? { activeOrderId } : {}),
      ...(joinCurrentOrder ? { joinCurrentOrder: '1' } : {}),
    },
    ...(activeOrderId && guestSessionToken ? { headers: { [QR_GUEST_SESSION_HEADER]: guestSessionToken } } : {}),
    skipAuthRefresh: true,
  });
  const parsed = PublicMenuResponseSchema.safeParse(raw);
  if (!parsed.success) {
    if (reloadWithCooldown()) {
      return new Promise<PublicMenuResponse>(() => undefined);
    }
    throw createQrVersionMismatchError(
      'Phiên bản trang gọi món đã cũ so với máy chủ. Vui lòng tải lại trang và thử lại.',
      parsed.error,
    );
  }
  return parsed.data;
}

export async function submitQrOrder(input: CreateQrOrderInput): Promise<QrOrderResponse> {
  const parsed = CreateQrOrderSchema.parse(input);
  const raw = await apiClient.post<unknown>('/api/v1/public/orders/qr', parsed, {
    skipAuthRefresh: true,
  });
  const parsedResponse = QrOrderResponseSchema.safeParse(raw);
  if (!parsedResponse.success) {
    if (reloadWithCooldown()) {
      return new Promise<QrOrderResponse>(() => undefined);
    }
    throw createQrVersionMismatchError(
      'Phiên bản trang gọi món đã cũ so với máy chủ. Vui lòng tải lại trang và kiểm tra lại đơn.',
      parsedResponse.error,
    );
  }
  return parsedResponse.data;
}

export function usePublicMenuQuery(
  qrToken: string,
  coords?: GuestQrCoordinates | null,
  session?: GuestQrSessionFilter | (() => GuestQrSessionFilter | undefined) | null,
) {
  const sessionGetter = typeof session === 'function' ? session : undefined;
  const sessionRef = React.useRef<GuestQrSessionFilter | null | undefined>(
    typeof session === 'function' ? session() : session,
  );
  if (typeof session !== 'function') {
    sessionRef.current = session;
  }

  const fetchedTokenRef = React.useRef(qrToken);
  if (fetchedTokenRef.current !== qrToken) {
    fetchedTokenRef.current = qrToken;
  }

  const query = useQuery({
    queryKey: qrOrderQueryKeys.publicMenu(qrToken, coords),
    queryFn: async () => {
      const filter = sessionGetter ? sessionGetter() : sessionRef.current;
      const requestedOrderId = filter?.activeOrderId ?? null;
      const result = await fetchPublicMenu(qrToken, coords, filter);
      queriedOrderIdByResponse.set(result, requestedOrderId);
      return result;
    },
    enabled: Boolean(qrToken),
    staleTime: 0,
    retry: false,
    structuralSharing: false,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const queriedOrderId =
    query.data && !query.isPlaceholderData
      ? (queriedOrderIdByResponse.get(query.data) ?? null)
      : null;

  return {
    ...query,
    queriedOrderId,
  };
}

export function useSubmitQrOrderMutation() {
  return useMutation({
    mutationFn: submitQrOrder,
  });
}
