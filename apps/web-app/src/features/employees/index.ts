export { EmployeesPage } from './components/employees-page';
export {
  EmployeeFormDrawer,
  type EmployeeFormDrawerProps,
} from './components/employee-form-drawer';
export {
  useEmployeesQuery,
  useCreateEmployeeMutation,
  useUpdateEmployeeMutation,
  useDeleteEmployeeMutation,
  useSetEmployeeActiveMutation,
  useMdmLookupForEmployeesQuery,
  type EmployeeRecord,
} from './api/employees.api';
export type { EmployeeListResponse } from '@fnb/shared';
