import * as React from 'react';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';

import {
  AppShellRouteErrorElement,
  NotFoundPage,
  RootRouteErrorElement,
} from '@/components/error-display';
import { RbacRouteGuard } from '@/components/layout/rbac-route-guard';
import { DelayedPageFallback } from '@/components/loading';
import { HANDBOOK_PATH } from '@/lib/app-navigation';
import { resolvePosHomePath } from '@/lib/pos-device-mode';
import {
  loadCashflowPage,
  loadDashboardPage,
  loadDesktopPrinterPage,
  loadDiscountsPage,
  loadEmployeesPage,
  loadHandbookPage,
  loadInventoryPage,
  loadInvoicesPage,
  loadLoginPage,
  loadMasterDataPage,
  loadMenuManagementPage,
  loadPaymentQrPage,
  loadPayrollPage,
  loadPosTouchPage,
  loadPosUnifiedPage,
  loadProfilePage,
  loadQrOrderPage,
  loadRbacUsersPage,
  loadSchedulesMatrixPage,
  loadStoreSettingsPage,
  loadSystemErrorsPage,
  loadTouchHubPage,
  loadTouchPrinterPage,
  loadTouchStockStatusPage,
} from '@/lib/route-prefetch';

const LazyLoginPage = React.lazy(loadLoginPage);
const LazyStaffShellLayout = React.lazy(() =>
  import('@/components/layout/staff-shell-layout').then((m) => ({ default: m.StaffShellLayout })),
);
const LazyTouchShellLayout = React.lazy(() =>
  import('@/components/touch-shell').then((m) => ({ default: m.TouchShellLayout })),
);
const LazyProfilePage = React.lazy(loadProfilePage);
const LazyHandbookPage = React.lazy(loadHandbookPage);
const LazyQrOrderPage = React.lazy(loadQrOrderPage);
const LazyDashboardPage = React.lazy(loadDashboardPage);
const LazyPosUnifiedPage = React.lazy(loadPosUnifiedPage);
const LazyDesktopPrinterPage = React.lazy(loadDesktopPrinterPage);
const LazyPosTouchPage = React.lazy(loadPosTouchPage);
const LazyTouchHubPage = React.lazy(loadTouchHubPage);
const LazyTouchStockStatusPage = React.lazy(loadTouchStockStatusPage);
const LazyTouchPrinterPage = React.lazy(loadTouchPrinterPage);

function PosHomeRedirect() {
  return <Navigate to={resolvePosHomePath()} replace />;
}
const LazyInvoicesPage = React.lazy(loadInvoicesPage);
const LazyInventoryPage = React.lazy(loadInventoryPage);
const LazyCashflowPage = React.lazy(loadCashflowPage);
const LazyPaymentQrPage = React.lazy(loadPaymentQrPage);
const LazyDiscountsPage = React.lazy(loadDiscountsPage);
const LazyEmployeesPage = React.lazy(loadEmployeesPage);
const LazySchedulesMatrixPage = React.lazy(loadSchedulesMatrixPage);
const LazyPayrollPage = React.lazy(loadPayrollPage);
const LazyMasterDataPage = React.lazy(loadMasterDataPage);
const LazyMenuManagementPage = React.lazy(loadMenuManagementPage);
const LazyRbacUsersPage = React.lazy(loadRbacUsersPage);
const LazyStoreSettingsPage = React.lazy(loadStoreSettingsPage);
const LazySystemErrorsPage = React.lazy(loadSystemErrorsPage);

export const appRoutes: RouteObject[] = [
  {
    path: '/q/:token',
    errorElement: <RootRouteErrorElement />,
    element: (
      <React.Suspense
        fallback={<DelayedPageFallback variant="qr" label="Đang tải thực đơn QR..." />}
      >
        <LazyQrOrderPage />
      </React.Suspense>
    ),
  },
  {
    path: '/q',
    errorElement: <RootRouteErrorElement />,
    element: <NotFoundPage variant="guest" />,
  },
  {
    path: '/q/*',
    errorElement: <RootRouteErrorElement />,
    element: <NotFoundPage variant="guest" />,
  },
  {
    path: '/qr/:token',
    errorElement: <RootRouteErrorElement />,
    element: (
      <React.Suspense
        fallback={<DelayedPageFallback variant="qr" label="Đang tải thực đơn QR..." />}
      >
        <LazyQrOrderPage />
      </React.Suspense>
    ),
  },
  {
    path: '/qr',
    errorElement: <RootRouteErrorElement />,
    element: <NotFoundPage variant="guest" />,
  },
  {
    path: '/qr/*',
    errorElement: <RootRouteErrorElement />,
    element: <NotFoundPage variant="guest" />,
  },
  {
    path: '/login',
    errorElement: <RootRouteErrorElement />,
    element: (
      <React.Suspense
        fallback={
          <DelayedPageFallback
            variant="form"
            label="Đang tải màn hình đăng nhập..."
            className="mx-auto max-w-md py-16"
          />
        }
      >
        <LazyLoginPage />
      </React.Suspense>
    ),
  },
  {
    path: '/',
    errorElement: <RootRouteErrorElement />,
    element: (
      <RbacRouteGuard>
        <React.Suspense
          fallback={<DelayedPageFallback variant="pos" label="Đang tải giao diện POS..." />}
        >
          <LazyStaffShellLayout />
        </React.Suspense>
      </RbacRouteGuard>
    ),
    children: [
      {
        errorElement: <AppShellRouteErrorElement />,
        children: [
          {
            index: true,
            element: <PosHomeRedirect />,
          },
          {
            path: 'dashboard',
            element: (
              <RbacRouteGuard module="dashboard">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback
                      variant="pos"
                      label="Đang tải bảng điều khiển tổng quan..."
                    />
                  }
                >
                  <LazyDashboardPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'pos',
            element: (
              <RbacRouteGuard module="pos">
                <React.Suspense
                  fallback={<DelayedPageFallback variant="pos" label="Đang tải màn hình POS..." />}
                >
                  <LazyPosUnifiedPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'pos/printer',
            element: (
              <RbacRouteGuard module="pos">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback variant="form" label="Đang tải cấu hình máy in..." />
                  }
                >
                  <LazyDesktopPrinterPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'pos/touch',
            element: (
              <RbacRouteGuard module="pos">
                <React.Suspense
                  fallback={<DelayedPageFallback variant="pos" label="Đang tải POS cảm ứng..." />}
                >
                  <LazyTouchShellLayout />
                </React.Suspense>
              </RbacRouteGuard>
            ),
            children: [
              {
                index: true,
                element: (
                  <React.Suspense
                    fallback={
                      <DelayedPageFallback variant="pos" label="Đang tải POS cảm ứng..." />
                    }
                  >
                    <LazyPosTouchPage />
                  </React.Suspense>
                ),
              },
              {
                path: 'hub',
                element: (
                  <React.Suspense
                    fallback={
                      <DelayedPageFallback variant="pos" label="Đang tải Trung tâm Quản lý..." />
                    }
                  >
                    <LazyTouchHubPage />
                  </React.Suspense>
                ),
              },
              {
                path: 'stock-status',
                element: (
                  <RbacRouteGuard module="menu">
                    <React.Suspense
                      fallback={
                        <DelayedPageFallback variant="pos" label="Đang tải màn báo hết món..." />
                      }
                    >
                      <LazyTouchStockStatusPage />
                    </React.Suspense>
                  </RbacRouteGuard>
                ),
              },
              {
                path: 'printer',
                element: (
                  <React.Suspense
                    fallback={
                      <DelayedPageFallback variant="form" label="Đang tải cấu hình máy in..." />
                    }
                  >
                    <LazyTouchPrinterPage />
                  </React.Suspense>
                ),
              },
              {
                path: 'invoices',
                element: (
                  <RbacRouteGuard module="invoices">
                    <React.Suspense
                      fallback={
                        <DelayedPageFallback variant="table" label="Đang tải danh sách hoá đơn..." />
                      }
                    >
                      <LazyInvoicesPage />
                    </React.Suspense>
                  </RbacRouteGuard>
                ),
              },
              {
                path: 'cashflow',
                element: (
                  <RbacRouteGuard module="cashflow">
                    <React.Suspense
                      fallback={
                        <DelayedPageFallback variant="table" label="Đang tải dòng tiền kết ca..." />
                      }
                    >
                      <LazyCashflowPage />
                    </React.Suspense>
                  </RbacRouteGuard>
                ),
              },
              {
                path: 'inventory',
                element: (
                  <RbacRouteGuard module="inventory">
                    <React.Suspense
                      fallback={
                        <DelayedPageFallback variant="table" label="Đang tải quản lý nhập hàng..." />
                      }
                    >
                      <LazyInventoryPage />
                    </React.Suspense>
                  </RbacRouteGuard>
                ),
              },
              {
                path: 'dashboard',
                element: (
                  <RbacRouteGuard module="dashboard">
                    <React.Suspense
                      fallback={
                        <DelayedPageFallback
                          variant="pos"
                          label="Đang tải bảng điều khiển tổng quan..."
                        />
                      }
                    >
                      <LazyDashboardPage />
                    </React.Suspense>
                  </RbacRouteGuard>
                ),
              },
              {
                path: 'menu',
                element: (
                  <RbacRouteGuard module="menu">
                    <React.Suspense
                      fallback={
                        <DelayedPageFallback
                          variant="table"
                          label="Đang tải quản trị thực đơn..."
                        />
                      }
                    >
                      <LazyMenuManagementPage />
                    </React.Suspense>
                  </RbacRouteGuard>
                ),
              },
              {
                path: 'discounts',
                element: (
                  <RbacRouteGuard module="discounts">
                    <React.Suspense
                      fallback={
                        <DelayedPageFallback
                          variant="table"
                          label="Đang tải quản lý mã giảm giá..."
                        />
                      }
                    >
                      <LazyDiscountsPage />
                    </React.Suspense>
                  </RbacRouteGuard>
                ),
              },
              {
                path: 'payment-qr',
                element: (
                  <RbacRouteGuard module="paymentQr">
                    <React.Suspense
                      fallback={
                        <DelayedPageFallback
                          variant="table"
                          label="Đang tải quản lý mã QR thanh toán..."
                        />
                      }
                    >
                      <LazyPaymentQrPage />
                    </React.Suspense>
                  </RbacRouteGuard>
                ),
              },
              {
                path: 'settings',
                element: (
                  <RbacRouteGuard module="settings">
                    <React.Suspense
                      fallback={<DelayedPageFallback variant="form" label="Đang tải cài đặt..." />}
                    >
                      <LazyStoreSettingsPage />
                    </React.Suspense>
                  </RbacRouteGuard>
                ),
              },
              {
                path: 'profile',
                element: (
                  <React.Suspense
                    fallback={<DelayedPageFallback variant="form" label="Đang tải hồ sơ..." />}
                  >
                    <LazyProfilePage />
                  </React.Suspense>
                ),
              },
              {
                path: '*',
                element: <Navigate to="/pos/touch" replace />,
              },
            ],
          },
          {
            path: 'menu',
            element: (
              <RbacRouteGuard module="menu">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback variant="table" label="Đang tải quản trị thực đơn..." />
                  }
                >
                  <LazyMenuManagementPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'invoices',
            element: (
              <RbacRouteGuard module="invoices">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback variant="table" label="Đang tải danh sách hoá đơn..." />
                  }
                >
                  <LazyInvoicesPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'inventory',
            element: (
              <RbacRouteGuard module="inventory">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback variant="table" label="Đang tải quản lý nhập hàng..." />
                  }
                >
                  <LazyInventoryPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'cashflow',
            element: (
              <RbacRouteGuard module="cashflow">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback variant="table" label="Đang tải dòng tiền kết ca..." />
                  }
                >
                  <LazyCashflowPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'payment-qr',
            element: (
              <RbacRouteGuard module="paymentQr">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback
                      variant="table"
                      label="Đang tải quản lý mã QR thanh toán..."
                    />
                  }
                >
                  <LazyPaymentQrPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'discounts',
            element: (
              <RbacRouteGuard module="discounts">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback variant="table" label="Đang tải quản lý mã giảm giá..." />
                  }
                >
                  <LazyDiscountsPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'employees',
            element: (
              <RbacRouteGuard module="employees">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback variant="table" label="Đang tải quản lý nhân sự..." />
                  }
                >
                  <LazyEmployeesPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'schedules',
            element: (
              <RbacRouteGuard module="schedules">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback variant="matrix" label="Đang tải bảng tính ngày công..." />
                  }
                >
                  <LazySchedulesMatrixPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'payroll',
            element: (
              <RbacRouteGuard module="payroll">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback variant="table" label="Đang tải bảng tính lương..." />
                  }
                >
                  <LazyPayrollPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'master-data',
            element: (
              <RbacRouteGuard module="mdm">
                <React.Suspense
                  fallback={
                    <DelayedPageFallback variant="table" label="Đang tải quản trị danh mục..." />
                  }
                >
                  <LazyMasterDataPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'rbac',
            element: (
              <RbacRouteGuard module="rbac">
                <React.Suspense
                  fallback={<DelayedPageFallback variant="table" label="Đang tải phân quyền..." />}
                >
                  <LazyRbacUsersPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'settings',
            element: (
              <RbacRouteGuard module="settings">
                <React.Suspense
                  fallback={<DelayedPageFallback variant="form" label="Đang tải cài đặt..." />}
                >
                  <LazyStoreSettingsPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: 'system-errors',
            element: (
              <RbacRouteGuard requireSuperAdmin>
                <React.Suspense
                  fallback={<DelayedPageFallback variant="table" label="Đang tải nhật ký sự cố..." />}
                >
                  <LazySystemErrorsPage />
                </React.Suspense>
              </RbacRouteGuard>
            ),
          },
          {
            path: `${HANDBOOK_PATH.slice(1)}/:articleId?`,
            element: (
              <React.Suspense fallback={<DelayedPageFallback label="Đang tải hướng dẫn sử dụng..." />}>
                <LazyHandbookPage />
              </React.Suspense>
            ),
          },
          {
            path: 'profile',
            element: (
              <React.Suspense
                fallback={<DelayedPageFallback variant="form" label="Đang tải hồ sơ..." />}
              >
                <LazyProfilePage />
              </React.Suspense>
            ),
          },
          {
            path: '*',
            element: <NotFoundPage variant="section" />,
          },
        ],
      },
    ],
  },
  {
    path: '*',
    errorElement: <RootRouteErrorElement />,
    element: <NotFoundPage variant="page" />,
  },
];

export function createAppRouter() {
  return createBrowserRouter(appRoutes);
}
