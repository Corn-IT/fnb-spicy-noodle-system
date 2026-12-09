import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE_URL, PASSWORD, chromium } from './capture-helpers.mjs';
import { FIXTURES_PATH, OUT_DIR } from './paths.mjs';

async function mustJson(res, label) {
  const txt = await res.text();
  if (!res.ok()) {
    throw new Error(`${label} failed HTTP ${res.status()}: ${txt}`);
  }
  return txt ? JSON.parse(txt) : null;
}

function todayVnDate() {
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
}

function mondayVnDate() {
  const vn = new Date(Date.now() + 7 * 3600_000);
  const dow = vn.getUTCDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  vn.setUTCDate(vn.getUTCDate() + diff);
  return vn.toISOString().slice(0, 10);
}

function buildRequiredOrderItem(product, quantity = 1) {
  const modifiers = [];
  for (const g of product.modifierGroups || []) {
    const reqCount = g.isRequired ? Math.max(1, Number(g.minSelect ?? 1)) : 0;
    const mods = g.modifiers || g.options || [];
    if (reqCount > 0 && mods.length > 0) {
      const avail = mods.filter((o) => o.isAvailable !== false);
      const picked = (avail.length >= reqCount ? avail : mods).slice(0, reqCount);
      for (const opt of picked) {
        modifiers.push({
          groupId: g.id,
          modifierId: opt.id,
          ...(g.allowQuantity ? { quantity: 1 } : {}),
        });
      }
    }
  }
  return { productId: product.id, quantity, modifiers };
}

async function loginApiUser(browser, username) {
  const userCtx = await browser.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: { Origin: BASE_URL },
  });
  const data = await mustJson(
    await userCtx.request.post('/api/v1/auth/login', {
      data: { username, password: PASSWORD, force: true },
    }),
    `login ${username}`,
  );
  return { userCtx, data, headers: { Authorization: `Bearer ${data.accessToken}`, Origin: BASE_URL } };
}

export async function seedFixtures() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: { Origin: BASE_URL },
  });
  let superSession;
  let adminSession;
  try {
    superSession = await loginApiUser(browser, 'superadmin');
    const superH = superSession.headers;

    adminSession = await loginApiUser(browser, 'admin');

    for (let i = 0; i < 2; i++) {
      const tSession = await loginApiUser(browser, 'thungan');
      if (i === 0) {
        await tSession.userCtx.request.post('/api/v1/auth/logout', {
          headers: tSession.headers,
        });
      }
      await tSession.userCtx.close();
    }

    const tablesData = await mustJson(
      await ctx.request.get('/api/v1/pos/tables', { headers: superH }),
      'get tables',
    );
    const tables = tablesData.tables;
    const products = await mustJson(
      await ctx.request.get('/api/v1/menu/products', { headers: superH }),
      'get products',
    );
    const qrAccData = await mustJson(
      await ctx.request.get('/api/v1/payment-qr', { headers: superH }),
      'get payment accounts',
    );
    const qrAccounts = qrAccData.items || qrAccData.accounts || qrAccData;
    const primaryQr = (Array.isArray(qrAccounts) ? qrAccounts : []).find((a) => a.isActive) || qrAccounts[0];

    const availableProds = products.filter((p) => p.isAvailable !== false);
    const noReq = availableProds.filter(
      (p) => !(p.modifierGroups || []).some((g) => Number(g.minSelect ?? 0) > 0 || g.isRequired),
    );
    const withMod =
      availableProds.find((p) => /mì|mi cay/i.test(p.name) && (p.modifierGroups || []).length > 0) ||
      availableProds[0];
    const coca = noReq.find((p) => /coca/i.test(p.name)) || noReq[0] || availableProds[0];
    const side = noReq.find((p) => p.id !== coca.id) || coca;
    const spareStockItem = noReq.find((p) => p.id !== coca.id && p.id !== side.id) || side;

    const byName = (n) => tables.find((t) => t.name === n);
    const tQr = byName('Bàn 03');
    const tQr2 = byName('Bàn 04');
    const tMulti = byName('Bàn 06');
    const tServeA = byName('Bàn 07');
    const tServeB = byName('Bàn 08');
    const tQrApprove = byName('Bàn 09');
    const tDraftTable = byName('Bàn 10');
    const tDetached = byName('Bàn 11');
    const tDual = byName('Bàn 12');

    async function createPaidOrder(tableName, items, paymentInput) {
      const tbl = byName(tableName);
      const o = await mustJson(
        await ctx.request.post('/api/v1/pos/orders', {
          headers: superH,
          data: { orderType: 'DINE_IN', tableId: tbl.id, items },
        }),
        `create order ${tableName}`,
      );
      await mustJson(
        await ctx.request.post(`/api/v1/pos/orders/${o.orderId}/split-kitchen`, { headers: superH }),
        `split-kitchen ${o.orderId}`,
      );
      const ordDetail = await mustJson(
        await ctx.request.get(`/api/v1/pos/orders/${o.orderId}`, { headers: superH }),
        `get order ${o.orderId}`,
      );
      const total = Number(ordDetail.totalAmount ?? ordDetail.order?.totalAmount);
      const payload = { ...paymentInput, printReceipt: false };
      if (payload.paymentMethod === 'CASH') {
        payload.cashAmount = total;
        payload.transferAmount = 0;
      } else if (payload.paymentMethod === 'TRANSFER') {
        payload.cashAmount = 0;
        payload.transferAmount = total;
      } else if (payload.paymentMethod === 'SPLIT') {
        const cashPart = Math.min(30000, Math.floor(total / 2));
        payload.cashAmount = cashPart;
        payload.transferAmount = total - cashPart;
      }
      await mustJson(
        await ctx.request.post(`/api/v1/pos/orders/${o.orderId}/checkout`, {
          headers: superH,
          data: payload,
        }),
        `checkout ${o.orderId}`,
      );
      return { orderId: o.orderId, total };
    }

    const invCash = await createPaidOrder('Bàn 20', [buildRequiredOrderItem(withMod, 2), { productId: coca.id, quantity: 2 }], { paymentMethod: 'CASH' });
    const invTransfer = await createPaidOrder('Bàn 21', [{ productId: coca.id, quantity: 3 }, { productId: side.id, quantity: 1 }], { paymentMethod: 'TRANSFER' });
    const invSplit = await createPaidOrder('Bàn 22', [buildRequiredOrderItem(withMod, 2)], { paymentMethod: 'SPLIT' });
    const invPending = await createPaidOrder('Bàn 23', [{ productId: coca.id, quantity: 4 }], { paymentMethod: 'CASH' });
    const invApproved = await createPaidOrder('Bàn 24', [buildRequiredOrderItem(withMod, 1), { productId: coca.id, quantity: 2 }], { paymentMethod: 'CASH' });
    const invVoided = await createPaidOrder('Bàn 25', [buildRequiredOrderItem(withMod, 1)], { paymentMethod: 'CASH' });

    const usersData = await mustJson(await ctx.request.get('/api/v1/users?limit=50', { headers: superH }), 'list users');
    const thunganUser = (usersData.items || usersData.users || usersData).find((u) => u.username === 'thungan');
    const origThunganPerms = thunganUser?.permissions;
    let thunganSession;
    try {
      await mustJson(
        await ctx.request.put(`/api/v1/users/${thunganUser.id}/permissions`, {
          headers: superH,
          data: {
            permissions: {
              ...origThunganPerms,
              invoices: { ...(origThunganPerms?.invoices || {}), view: true, update: true, approve: false },
            },
          },
        }),
        'grant thungan invoices.update temporarily',
      );
      thunganSession = await loginApiUser(browser, 'thungan');
      const thunganH = thunganSession.headers;

      await mustJson(
        await ctx.request.patch(`/api/v1/invoices/${invPending.orderId}/payment-method`, {
          headers: thunganH,
          data: {
            paymentMethod: 'TRANSFER',
            cashAmount: 0,
            transferAmount: invPending.total,
            reason: 'Khách quét mã VietQR tại quầy sau khi thu ngân bấm tiền mặt',
          },
        }),
        'request payment edit pending',
      );

      const reqApp = await mustJson(
        await ctx.request.patch(`/api/v1/invoices/${invApproved.orderId}/payment-method`, {
          headers: thunganH,
          data: {
            paymentMethod: 'TRANSFER',
            cashAmount: 0,
            transferAmount: invApproved.total,
            reason: 'Điều chỉnh đúng giao dịch chuyển khoản VietQR',
          },
        }),
        'request payment edit approved',
      );
      const reviewVersion = reqApp?.pendingPaymentEdit?.reviewVersion;
      if (!reviewVersion) throw new Error(`Missing pendingPaymentEdit.reviewVersion: ${JSON.stringify(reqApp)}`);
      await mustJson(
        await ctx.request.post(`/api/v1/invoices/${invApproved.orderId}/payment-method/review`, {
          headers: superH,
          data: { decision: 'APPROVE', reviewVersion, reviewNote: 'Đã đối chiếu sao kê ngân hàng' },
        }),
        'approve payment edit',
      );
    } finally {
      await thunganSession?.userCtx?.close().catch(() => {});
      if (thunganUser && origThunganPerms) {
        await ctx.request.put(`/api/v1/users/${thunganUser.id}/permissions`, {
          headers: superH,
          data: { permissions: origThunganPerms },
        });
      }
    }

    await mustJson(
      await ctx.request.post(`/api/v1/invoices/${invVoided.orderId}/void`, {
        headers: superH,
        data: { voidReason: 'Hóa đơn nhập nhầm trước khi chế biến, tạo lại đơn mới cho bàn 25' },
      }),
      'void invoice',
    );

    const today = todayVnDate();
    const invBatch1 = await mustJson(
      await ctx.request.post('/api/v1/inventory-imports', {
        headers: superH,
        data: {
          supplierName: 'NCC Thực Phẩm Minh Phát',
          paymentSource: 'CASH_DRAWER',
          importDate: today,
          note: 'Nhập hàng bổ sung ca sáng (chi tiền két)',
          items: [
            { ingredientName: 'Mì Koreno Hàn Quốc', unitName: 'Thùng', unitPrice: 185000, quantity: 2 },
            { ingredientName: 'Xúc xích Đức', unitName: 'Gói', unitPrice: 45000, quantity: 3 },
          ],
        },
      }),
      'inventory batch CASH_DRAWER',
    );
    const invBatch2 = await mustJson(
      await ctx.request.post('/api/v1/inventory-imports', {
        headers: superH,
        data: {
          supplierName: 'NCC Nước Giải Khát An Bình',
          paymentSource: 'EXTERNAL',
          importDate: today,
          note: 'Nhập nước ngọt thanh toán chuyển khoản công ty',
          items: [
            { ingredientName: 'Coca-Cola lon 320ml', unitName: 'Thùng', unitPrice: 215000, quantity: 2 },
          ],
        },
      }),
      'inventory batch EXTERNAL',
    );

    const preview = await mustJson(
      await ctx.request.get('/api/v1/cashflow/preview?shiftName=CA_SANG', { headers: superH }),
      'cashflow preview',
    );
    const expectedCash = Math.max(0, Number(preview.expectedCash ?? preview.openingBudget ?? 500000));
    const targetCash = Math.max(0, Math.floor((expectedCash - 20000) / 1000) * 1000);
    const denom = {
      '500000': 0,
      '200000': 0,
      '100000': 0,
      '50000': 0,
      '20000': 0,
      '10000': 0,
      '5000': 0,
      '2000': 0,
      '1000': 0,
    };
    let rem = targetCash;
    for (const d of [500000, 200000, 100000, 50000, 20000, 10000, 5000, 2000, 1000]) {
      const cnt = Math.floor(rem / d);
      denom[String(d)] = cnt;
      rem -= cnt * d;
    }
    const settled = await mustJson(
      await ctx.request.post('/api/v1/cashflow/settle', {
        headers: superH,
        data: {
          settlementDate: today,
          shiftName: 'CA_SANG',
          actualCountedCash: targetCash,
          denominationsDetail: denom,
          note: 'Chốt ca sáng bàn giao cho ca chiều',
        },
      }),
      'settle cashflow CA_SANG',
    );

    const monday = mondayVnDate();
    const schedWeek = await mustJson(
      await ctx.request.get(`/api/v1/schedules?weekStartDate=${monday}`, { headers: superH }),
      'get schedule week',
    );
    const empsData = await mustJson(
      await ctx.request.get('/api/v1/employees?limit=50', { headers: superH }),
      'get employees',
    );
    const emps = (empsData.items || empsData.employees || []).filter((e) => e.isActive !== false);
    if (emps.length > 0) {
      const targetEmp = emps[emps.length - 1];
      await ctx.request.put(`/api/v1/employees/${targetEmp.id}`, {
        headers: superH,
        data: { note: 'Đã cập nhật lịch thử việc & hồ sơ ca tối' },
      });
    }
    const timeSlots = Array.isArray(schedWeek?.cells) ? [...new Set(schedWeek.cells.map((c) => c.timeSlot))] : [];
    if (schedWeek?.weekStartDate && emps.length > 0 && timeSlots.length > 0) {
      const e1 = emps[0];
      const e2 = emps[1] || emps[0];
      const slot1 = timeSlots[0];
      const slot2 = timeSlots[1] || timeSlots[0];
      const updatedCells = schedWeek.cells.map((c) => {
        if (c.timeSlot === slot1 && c.dayOfWeek <= 4 && (!c.employeeIds || c.employeeIds.length === 0)) {
          return {
            dayOfWeek: c.dayOfWeek,
            timeSlot: c.timeSlot,
            employeeIds: [e1.id],
            attendances: [{ employeeId: e1.id, mode: 'FULL_SHIFT' }],
          };
        }
        if (c.timeSlot === slot2 && c.dayOfWeek <= 4 && (!c.employeeIds || c.employeeIds.length === 0) && slot2 !== slot1) {
          return {
            dayOfWeek: c.dayOfWeek,
            timeSlot: c.timeSlot,
            employeeIds: [e2.id],
            attendances: [{ employeeId: e2.id, mode: 'CUSTOM_HOURS', startTime: '17:00', endTime: '21:30' }],
          };
        }
        return {
          dayOfWeek: c.dayOfWeek,
          timeSlot: c.timeSlot,
          employeeIds: c.employeeIds || [],
          ...(Array.isArray(c.attendances) && c.attendances.length > 0
            ? {
                attendances: c.attendances.map((a) => ({
                  employeeId: a.employeeId,
                  ...(a.mode ? { mode: a.mode } : {}),
                  ...(a.startTime ? { startTime: a.startTime } : {}),
                  ...(a.endTime ? { endTime: a.endTime } : {}),
                })),
              }
            : {}),
        };
      });
      await mustJson(
        await ctx.request.put('/api/v1/schedules/bulk-save', {
          headers: superH,
          data: { weekStartDate: schedWeek.weekStartDate, cells: updatedCells },
        }),
        'save schedule week',
      );
    }

    const discRes = await mustJson(await ctx.request.get('/api/v1/discounts', { headers: superH }), 'get discounts');
    const discounts = discRes.items || discRes.discounts || discRes;
    let minOrderDiscount = (Array.isArray(discounts) ? discounts : []).find((d) => Number(d.minOrderAmount || 0) >= 80000);
    if (!minOrderDiscount) {
      minOrderDiscount = await mustJson(
        await ctx.request.post('/api/v1/discounts', {
          headers: superH,
          data: {
            code: 'GIAM20K',
            name: 'Giảm 20.000đ đơn từ 150k',
            valueType: 'FIXED',
            value: 20000,
            scope: 'ORDER',
            minOrderAmount: 150000,
            usageLimit: 100,
            isActive: true,
          },
        }),
        'create GIAM20K discount',
      );
    }

    const qrRes1 = await mustJson(
      await ctx.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tQr.qrToken,
          items: [buildRequiredOrderItem(withMod, 1), { productId: coca.id, quantity: 2 }],
        },
      }),
      'qr order Ban 03',
    );
    const qrRes2 = await mustJson(
      await ctx.request.post('/api/v1/public/orders/qr', {
        data: { qrToken: tQr2.qrToken, items: [{ productId: coca.id, quantity: 2 }] },
      }),
      'qr order Ban 04',
    );
    const qrRes3 = await mustJson(
      await ctx.request.post('/api/v1/public/orders/qr', {
        data: { qrToken: tQrApprove.qrToken, items: [buildRequiredOrderItem(withMod, 1)] },
      }),
      'qr order Ban 09',
    );

    const multiOrd = await mustJson(
      await ctx.request.post('/api/v1/pos/orders', {
        headers: superH,
        data: {
          orderType: 'DINE_IN',
          tableId: tMulti.id,
          items: [buildRequiredOrderItem(withMod, 1), { productId: coca.id, quantity: 2 }],
        },
      }),
      'create multi batch Ban 06',
    );
    await mustJson(
      await ctx.request.post(`/api/v1/pos/orders/${multiOrd.orderId}/split-kitchen`, { headers: superH }),
      'split-kitchen batch 1 Ban 06',
    );
    await mustJson(
      await ctx.request.patch(`/api/v1/pos/orders/${multiOrd.orderId}/items`, {
        headers: superH,
        data: {
          addItems: [buildRequiredOrderItem(withMod, 1), { productId: side.id, quantity: 1 }],
        },
      }),
      'add unprinted batch Ban 06',
    );

    const multiDetail = await mustJson(
      await ctx.request.get(`/api/v1/pos/orders/${multiOrd.orderId}`, { headers: superH }),
      'verify multi order items',
    );

    const srvA = await mustJson(
      await ctx.request.post('/api/v1/pos/orders', {
        headers: superH,
        data: {
          orderType: 'DINE_IN',
          tableId: tServeA.id,
          items: [buildRequiredOrderItem(withMod, 2), { productId: coca.id, quantity: 2 }],
        },
      }),
      'create order Ban 07',
    );
    await mustJson(
      await ctx.request.post(`/api/v1/pos/orders/${srvA.orderId}/split-kitchen`, { headers: superH }),
      'split-kitchen Ban 07',
    );

    const srvB = await mustJson(
      await ctx.request.post('/api/v1/pos/orders', {
        headers: superH,
        data: {
          orderType: 'DINE_IN',
          tableId: tServeB.id,
          items: [buildRequiredOrderItem(withMod, 1)],
        },
      }),
      'create order Ban 08',
    );
    await mustJson(
      await ctx.request.post(`/api/v1/pos/orders/${srvB.orderId}/split-kitchen`, { headers: superH }),
      'split-kitchen Ban 08',
    );

    const tkOrd = await mustJson(
      await ctx.request.post('/api/v1/pos/orders', {
        headers: superH,
        data: {
          orderType: 'TAKEAWAY',
          tableId: null,
          items: [buildRequiredOrderItem(withMod, 1), { productId: coca.id, quantity: 1 }],
        },
      }),
      'create takeaway order',
    );

    const draft1 = await mustJson(
      await ctx.request.post('/api/v1/pos/drafts', {
        headers: superH,
        data: {
          orderType: 'DINE_IN',
          tableId: tDraftTable.id,
          items: [buildRequiredOrderItem(withMod, 1), { productId: coca.id, quantity: 2 }],
          note: 'Nhóm bàn đặt trước 19h30',
        },
      }),
      'create draft 1',
    );
    const draft2 = await mustJson(
      await ctx.request.post('/api/v1/pos/drafts', {
        headers: superH,
        data: {
          orderType: 'TAKEAWAY',
          tableId: null,
          items: [{ productId: coca.id, quantity: 3 }],
          note: 'Đơn mang về hẹn lấy sau 15 phút',
        },
      }),
      'create draft 2',
    );

    const qrDetached = await mustJson(
      await ctx.request.post('/api/v1/public/orders/qr', {
        data: { qrToken: tDetached.qrToken, items: [{ productId: coca.id, quantity: 2 }] },
      }),
      'qr order Ban 11 detached',
    );
    await mustJson(
      await ctx.request.post(`/api/v1/pos/orders/${qrDetached.orderId}/approve`, {
        headers: superH,
        data: { approved: true },
      }),
      'approve Ban 11 detached',
    );
    await mustJson(
      await ctx.request.post(`/api/v1/pos/orders/${qrDetached.orderId}/split-kitchen`, {
        headers: superH,
      }),
      'split-kitchen Ban 11 detached',
    );
    await mustJson(
      await ctx.request.post(`/api/v1/pos/orders/${qrDetached.orderId}/release-table`, {
        headers: superH,
        data: { reason: 'Khách ra quầy chờ thanh toán' },
      }),
      'release-table Ban 11',
    );

    const dualSeated = await mustJson(
      await ctx.request.post('/api/v1/pos/orders', {
        headers: superH,
        data: {
          orderType: 'DINE_IN',
          tableId: tDual.id,
          items: [buildRequiredOrderItem(withMod, 1), { productId: coca.id, quantity: 1 }],
        },
      }),
      'create seated order Ban 12',
    );
    await mustJson(
      await ctx.request.post(`/api/v1/pos/orders/${dualSeated.orderId}/split-kitchen`, {
        headers: superH,
      }),
      'split-kitchen Ban 12 seated',
    );
    const dualQueued = await mustJson(
      await ctx.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tDual.qrToken,
          guestIntent: 'NEW_GUEST',
          items: [{ productId: coca.id, quantity: 2 }],
        },
      }),
      'qr queued order Ban 12',
    );

    const out = {
      today,
      products: {
        withModId: withMod.id,
        withModName: withMod.name,
        cocaId: coca.id,
        cocaName: coca.name,
        sideId: side.id,
        sideName: side.name,
        spareStockId: spareStockItem.id,
        spareStockName: spareStockItem.name,
      },
      tables: {
        free1: byName('Bàn 01'),
        free2: byName('Bàn 02'),
        qrPending1: tQr,
        qrPending2: tQr2,
        qrApproveTarget: tQrApprove,
        multiBatch: tMulti,
        serveA: tServeA,
        serveB: tServeB,
        draftTable: tDraftTable,
        detached: tDetached,
        dualQueued: tDual,
        qrMenuOnlyTable: byName('Bàn 05'),
      },
      orders: {
        qr1Id: qrRes1.orderId,
        qr1GuestToken: qrRes1.guestSessionToken,
        qr2Id: qrRes2.orderId,
        qr3Id: qrRes3.orderId,
        multiOrderId: multiOrd.orderId,
        multiItemCount: multiDetail.items?.length ?? multiDetail.order?.items?.length ?? 0,
        serveAId: srvA.orderId,
        serveBId: srvB.orderId,
        takeawayId: tkOrd.orderId,
        invCashId: invCash.orderId,
        invTransferId: invTransfer.orderId,
        invSplitId: invSplit.orderId,
        invPendingId: invPending.orderId,
        invApprovedId: invApproved.orderId,
        invVoidedId: invVoided.orderId,
        detached: {
          orderId: qrDetached.orderId,
          guestSessionToken: qrDetached.guestSessionToken,
        },
        dualSeatedId: dualSeated.orderId,
        dualQueuedId: dualQueued.orderId,
      },
      drafts: { draft1Id: draft1.id, draft2Id: draft2.id },
      settlementId: settled?.settlement?.id ?? settled?.id ?? null,
      inventoryIds: {
        cashDrawerFirstId: invBatch1?.items?.[0]?.id ?? null,
        externalFirstId: invBatch2?.items?.[0]?.id ?? null,
      },
      primaryQrId: primaryQr?.id ?? null,
      minOrderDiscountCode: minOrderDiscount?.code ?? null,
    };

    await fs.mkdir(OUT_DIR, { recursive: true });
    await fs.writeFile(FIXTURES_PATH, JSON.stringify(out, null, 2));
    return out;
  } finally {
    await adminSession?.userCtx?.close().catch(() => {});
    await superSession?.userCtx?.close().catch(() => {});
    await browser.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = await seedFixtures();
  console.log('FIXTURES SEEDED:', JSON.stringify(out.orders), 'multiItemCount=', out.orders.multiItemCount);
}
