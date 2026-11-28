import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api-client';
import * as menuSync from '@/lib/menu-sync';
import {
  useCreateMenuCategoryMutation,
  useCreateMenuStationMutation,
  useCreateProductMutation,
  useDeleteMenuCategoryMutation,
  useDeleteMenuStationMutation,
  useDeleteProductMutation,
  useImportMenuExcelMutation,
  useMenuCategoriesQuery,
  useMenuProductsQuery,
  useMenuStationsQuery,
  useUpdateMenuCategoryMutation,
  useUpdateMenuStationMutation,
  useUpdateProductMutation,
} from '../menu-admin.api';

describe('menu-admin.api hooks & cache invalidation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('invokes product, category, and station mutations and invalidates menu caches', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const broadcastSpy = vi.spyOn(menuSync, 'broadcastMenuSync').mockImplementation(() => undefined);
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue([]);
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({ id: 1 } as never);
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValue({ id: 1 } as never);
    const delSpy = vi.spyOn(apiClient, 'delete').mockResolvedValue({ deleted: true } as never);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => ({
        products: useMenuProductsQuery(),
        categories: useMenuCategoriesQuery(),
        stations: useMenuStationsQuery(),
        createProd: useCreateProductMutation(),
        updateProd: useUpdateProductMutation(),
        deleteProd: useDeleteProductMutation(),
        importExcel: useImportMenuExcelMutation(),
        createCat: useCreateMenuCategoryMutation(),
        updateCat: useUpdateMenuCategoryMutation(),
        deleteCat: useDeleteMenuCategoryMutation(),
        createStation: useCreateMenuStationMutation(),
        updateStation: useUpdateMenuStationMutation(),
        deleteStation: useDeleteMenuStationMutation(),
      }),
      { wrapper },
    );

    await act(async () => {
      await result.current.createProd.mutateAsync({ name: 'Mì cay bò' } as never);
      await result.current.updateProd.mutateAsync({ id: 5, body: { name: 'Mì mới' } as never });
      await result.current.deleteProd.mutateAsync(5);
      await result.current.importExcel.mutateAsync({ rows: [] } as never);
      await result.current.createCat.mutateAsync({ name: 'Mì cay' } as never);
      await result.current.updateCat.mutateAsync({ id: 2, body: { name: 'Mì trộn' } as never });
      await result.current.deleteCat.mutateAsync(2);
      await result.current.createStation.mutateAsync({ name: 'Bếp phụ' } as never);
      await result.current.updateStation.mutateAsync({ id: 3, body: { name: 'Bếp chiên' } as never });
      await result.current.deleteStation.mutateAsync(3);
    });

    expect(getSpy).toHaveBeenCalledWith('/api/v1/menu/products');
    expect(postSpy).toHaveBeenCalledWith('/api/v1/menu/products', { name: 'Mì cay bò' });
    expect(putSpy).toHaveBeenCalledWith('/api/v1/menu/products/5', { name: 'Mì mới' });
    expect(delSpy).toHaveBeenCalledWith('/api/v1/menu/products/5');
    expect(postSpy).toHaveBeenCalledWith('/api/v1/menu/products/import-excel', { rows: [] });
    expect(postSpy).toHaveBeenCalledWith('/api/v1/menu/categories', { name: 'Mì cay' });
    expect(putSpy).toHaveBeenCalledWith('/api/v1/menu/categories/2', { name: 'Mì trộn' });
    expect(delSpy).toHaveBeenCalledWith('/api/v1/menu/categories/2');
    expect(postSpy).toHaveBeenCalledWith('/api/v1/menu/stations', { name: 'Bếp phụ' });
    expect(putSpy).toHaveBeenCalledWith('/api/v1/menu/stations/3', { name: 'Bếp chiên' });
    expect(delSpy).toHaveBeenCalledWith('/api/v1/menu/stations/3');
    expect(broadcastSpy).toHaveBeenCalledTimes(10);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['public-menu'] });
  });
});
