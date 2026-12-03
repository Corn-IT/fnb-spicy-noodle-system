/* Service Worker for POS QR Order Web Push Notifications (Layer 3 safety net) */

const PENDING_CHECK_TIMEOUT_MS = 1200;
const FOREGROUND_AUDIO_ACK_TIMEOUT_MS = 350;
const alertClients = new Map();

function isSameOriginWindow(client) {
  try {
    return client?.type === 'window' && new URL(client.url).origin === self.location.origin;
  } catch {
    return false;
  }
}

function isStaffAlertWindow(client) {
  if (!isSameOriginWindow(client)) return false;
  try {
    const [, route] = decodeURIComponent(new URL(client.url).pathname).toLowerCase().split('/');
    return !['login', 'q', 'qr'].includes(route);
  } catch {
    return false;
  }
}

function isValidOrderId(value) {
  return Number.isInteger(value) && value > 0 && value <= 2_147_483_647;
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function parsePushPayload(event) {
  const fallback = {
    kind: 'QR_NEW',
    title: 'Có đơn QR mới',
    body: 'Khách vừa gửi đơn QR. Chạm để mở quầy POS xác nhận.',
    tag: 'pos-qr-order',
    url: '/pos',
  };

  if (!event.data) return fallback;
  try {
    const parsed = event.data.json();
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      kind: typeof parsed.kind === 'string' ? parsed.kind : fallback.kind,
      title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : fallback.title,
      body: typeof parsed.body === 'string' && parsed.body.trim() ? parsed.body : fallback.body,
      tag: typeof parsed.tag === 'string' && parsed.tag.trim() ? parsed.tag : fallback.tag,
      url: typeof parsed.url === 'string' && parsed.url.startsWith('/') ? parsed.url : fallback.url,
      orderId: isValidOrderId(parsed.orderId) ? parsed.orderId : undefined,
      tableLabel: typeof parsed.tableLabel === 'string' ? parsed.tableLabel : undefined,
      batchNo: typeof parsed.batchNo === 'number' ? parsed.batchNo : undefined,
      timestamp: typeof parsed.timestamp === 'string' ? parsed.timestamp : new Date().toISOString(),
    };
  } catch {
    try {
      const text = event.data.text();
      if (text && text.trim()) {
        return { ...fallback, body: text.trim() };
      }
    } catch {
      // Ignore malformed payload
    }
    return fallback;
  }
}

function posNotificationTarget(value) {
  if (typeof value !== 'string') return '/pos';
  try {
    const url = new URL(value, self.location.origin);
    if (url.origin !== self.location.origin || !['/pos', '/pos/touch'].includes(url.pathname)) return '/pos';
    const [orderId, ...extraIds] = url.searchParams.getAll('orderId');
    return extraIds.length === 0 && /^[1-9]\d*$/.test(orderId ?? '') && isValidOrderId(Number(orderId))
      ? `${url.pathname}?orderId=${orderId}`
      : url.pathname;
  } catch {
    return '/pos';
  }
}

async function closeOrderNotifications(orderId) {
  if (!isValidOrderId(orderId) || !self.registration || typeof self.registration.getNotifications !== 'function') {
    return;
  }
  try {
    const existing = await self.registration.getNotifications();
    const prefixes = [`qr-new-${orderId}`, `qr-addon-${orderId}`, `qr-reminder-${orderId}`];
    for (const notification of existing) {
      const tag = typeof notification.tag === 'string' ? notification.tag : '';
      if (prefixes.some((prefix) => tag === prefix || tag.startsWith(`${prefix}-`))) {
        notification.close();
      }
    }
  } catch {
    // Ignore notification cleanup errors
  }
}

/**
 * Verifies with the server whether a delayed QR push notification is still pending confirmation.
 * Fails OPEN (returns true) if offline or slower than 1.2s so real pending orders are never lost.
 */
async function isOrderStillPending(payload) {
  if (typeof payload.orderId !== 'number' || payload.orderId <= 0) return true;
  if (typeof fetch !== 'function') return true;

  const params = new URLSearchParams({
    orderId: String(payload.orderId),
    kind: String(payload.kind || 'QR_NEW'),
  });
  if (typeof payload.batchNo === 'number' && payload.batchNo > 0) {
    params.set('batchNo', String(payload.batchNo));
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), PENDING_CHECK_TIMEOUT_MS) : null;
  try {
    const res = await fetch(
      `${self.location.origin}/api/v1/public/orders/qr-pending-check?${params.toString()}`,
      {
        method: 'GET',
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      },
    );
    if (!res || !res.ok) return true;
    const data = await res.json();
    if (data && typeof data.stillPending === 'boolean') {
      return data.stillPending;
    }
    return true;
  } catch {
    return true;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

/**
 * POS clients refresh the authorized grid themselves. Keep the push payload inside the worker.
 */
async function canReceiveAlertSignal(client) {
  if (!isStaffAlertWindow(client)) return false;
  const token = alertClients.get(client.id);
  if (!token) return false;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), PENDING_CHECK_TIMEOUT_MS) : null;
  try {
    const response = await fetch(`${self.location.origin}/api/v1/pos/push/subscriptions/status`, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (alertClients.get(client.id) !== token) return false;
    if (response.status === 401 || response.status === 403) alertClients.delete(client.id);
    return response.ok;
  } catch {
    return false;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function notifyAndCheckForegroundAudioHandled(windowClients) {
  const results = await Promise.all(
    windowClients.map(async (client) => {
      if (!(await canReceiveAlertSignal(client))) return false;
      const signal = { type: 'POS_PUSH_REFRESH' };
      if (client.visibilityState !== 'visible' || !client.focused || typeof MessageChannel !== 'function') {
        try { client.postMessage(signal); } catch { /* Window closed. */ }
        return false;
      }
      return new Promise((resolve) => {
        let settled = false;
        const channel = new MessageChannel();
        const finish = (handled) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          channel.port1.close();
          resolve(Boolean(handled));
        };
        const timer = setTimeout(() => finish(false), FOREGROUND_AUDIO_ACK_TIMEOUT_MS);
        try {
          channel.port1.onmessage = (msgEvent) => finish(msgEvent.data?.handledByAudio === true);
          client.postMessage(signal, [channel.port2]);
        } catch {
          finish(false);
        }
      });
    }),
  );

  return results.some(Boolean);
}

self.addEventListener('push', (event) => {
  const payload = parsePushPayload(event);

  event.waitUntil(
    (async () => {
      const isTestPing = payload.kind === 'TEST_PING';
      const windowClients = await self.clients.matchAll({
        type: 'window',
      });
      const liveIds = new Set(windowClients.map((client) => client.id));
      for (const id of alertClients.keys()) if (!liveIds.has(id)) alertClients.delete(id);

      // Anti-stale-alert: if FCM/APNs delivered a QR order push after the cashier already
      // approved / printed / paid it, silently skip and close any older banner for that order.
      if (!isTestPing && typeof payload.orderId === 'number') {
        const stillPending = await isOrderStillPending(payload);
        if (!stillPending) {
          await closeOrderNotifications(payload.orderId);
          return;
        }
      }

      // A foreground refresh can replace the native banner only for a fresh order/add-on
      // alert. Keep overdue reminders visible as a separate safety net.
      if (!isTestPing && ['QR_NEW', 'QR_ADDON'].includes(payload.kind) && windowClients.length > 0) {
        const handledByForegroundAudio = await notifyAndCheckForegroundAudioHandled(windowClients);
        if (handledByForegroundAudio) {
          return;
        }
      }

      await self.registration.showNotification(payload.title, {
        body: payload.body,
        tag: payload.tag,
        icon: '/images/logo-icon-square.png',
        badge: '/images/logo-icon-square.png',
        vibrate: [220, 100, 220, 100, 320],
        requireInteraction: true,
        renotify: true,
        data: {
          url: posNotificationTarget(payload.url),
          posShownAt: Date.now(),
        },
      });
    })(),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  const source = event.source;
  if (!isSameOriginWindow(source) || !source.id) return;
  if (data?.type === 'POS_ALERTS_UNREGISTER') {
    alertClients.delete(source.id);
    return;
  }
  if (!isStaffAlertWindow(source)) return;
  if (data?.type === 'POS_ALERTS_REGISTER' && typeof data.token === 'string'
      && /^[A-Za-z0-9_.-]{1,8192}$/.test(data.token)) {
    alertClients.set(source.id, data.token);
  }
  if (data?.type === 'POS_CLOSE_ORDER_NOTIFICATIONS' && isValidOrderId(data.orderId)) {
    event.waitUntil((async () => {
      if (!(await canReceiveAlertSignal(source))) return;
      await closeOrderNotifications(data.orderId);
    })());
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    let target = posNotificationTarget(event.notification.data?.url);
    const clients = await self.clients.matchAll({ type: 'window' });
    const touch = clients.find((client) => {
      if (!isSameOriginWindow(client) || !alertClients.has(client.id)) return false;
      const pathname = new URL(client.url).pathname;
      return pathname === '/pos/touch' || pathname.startsWith('/pos/touch/');
    });
    if (touch && target !== '/pos/touch' && !target.startsWith('/pos/touch?') && await canReceiveAlertSignal(touch)) {
      target = target.replace(/^\/pos/, '/pos/touch');
    }
    await self.clients.openWindow(target);
  })());
});
