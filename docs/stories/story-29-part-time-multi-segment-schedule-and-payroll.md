# Story 29 · Nhiều khung giờ lệch cho Ca Part-time & Tổng hợp phút nguyên trên Bảng lương

## Phạm vi

Cho phép nhân viên ở hàng **Ca Part-time** làm việc nhiều khung giờ lệch nhau trong cùng 1 ngày (ví dụ `09:00-12:00` và `15:00-18:00`, tổng `6 giờ`), đồng thời bảo đảm **Bảng tính lương (`/payroll`)**, **Sao chép tuần trước**, **Xuất Excel**, **AuditLog**, **Lịch cá nhân / AI** hoạt động chính xác 100% mà không cần migration bảng DB.

## Thiết kế & Thay đổi chính

1. **Dùng chung (`packages/shared`):**
   - Utility `packages/shared/src/utils/schedule-attendance.util.ts` (`MAX_PART_TIME_SEGMENTS = 4`, `validateScheduleTimeSegments`, `sortScheduleTimeSegments`, `extractScheduleTimeSegments`, `computeSegmentDurationMinutes`, `computeAttendanceTotalMinutes`, `formatScheduleSegmentsText`, `formatScheduleHoursVi`, `suggestNextScheduleSegment`).
   - Mở rộng `ScheduleAttendanceEntrySchema` thêm `segments?: { startTime, endTime }[]` và `.superRefine` trên `ScheduleCellSchema`:
     - **Chỉ áp dụng nhiều khung giờ cho hàng `Part-time`** (`Full-time` chặn chặt `> 1` khung).
     - Chặn `> 4` khung giờ, `FULL_SHIFT` kèm `segments`, khung 0 phút (`startTime === endTime`), chồng lấn giờ, và tổng thời lượng `> 24` giờ.
     - Vẫn hỗ trợ **khung cuối qua nửa đêm** (ví dụ `09:00-12:00, 21:00-01:00`) miễn không chồng sang khung đầu ngày kế tiếp.
2. **Backend (`apps/api-server`):**
   - `SchedulesService`: đọc/ghi JSONB `work_schedules.employee_ids` tương thích ngược 100% (1 khung giữ nguyên dạng legacy `{ employeeId, mode, startTime, endTime }`, >= 2 khung tự sắp xếp tăng dần theo `startTime` và lưu kèm `segments`). Chuẩn hoá `scheduleAssignments()` để kiểm tra quyền RBAC chính xác, ghi diff AuditLog dạng `An (09:00-12:00, 15:00-18:00)`, giữ nguyên `segments` trong `copyPreviousWeek` và `getOwnScheduleWeek`.
   - `PayrollService`: cộng dồn **tổng phút nguyên** (`customMinutes`) xuyên suốt mọi khung giờ trong kỳ rồi mới quy đổi `Math.round((customMinutes / 60) * 100) / 100` để triệt tiêu lỗi làm tròn số thực (ví dụ `20p + 20p + 20p = 1 giờ` tuyệt đối).
   - `LocalAiEngineService`: hiển thị đủ các khung giờ khi nhân viên hỏi lịch cá nhân.
3. **Frontend (`apps/web-app`):**
   - `ScheduleCellMultiselect`: nút `+ Thêm khung giờ` (chỉ ở hàng `Part-time`, ẩn khi đạt 4 khung), nút xoá từng khung khi có >= 2 khung, gợi ý khung giờ tiếp theo không trùng, hiển thị huy hiệu `Tổng: X giờ`, chip `An (09:00-12:00, 15:00-18:00)`, cảnh báo lỗi `role="alert"` ngay trong popover (không tự nhảy thứ tự dòng khi đang chọn giờ), rộng `w-[22rem] max-w-[calc(100vw-1rem)]` gọn trên màn di động.
   - `SchedulesMatrixPage`: canonical `serializeCell` theo dõi bẩn cho 3 lớp Unsaved Changes Guard, banner cảnh báo `schedule-validation-banner` và khoá nút **Lưu thay đổi** khi còn khung giờ không hợp lệ, tự sắp xếp khung giờ khi lưu và xuất Excel đầy đủ các khung.

## Kiểm thử nghiệm thu

- Unit tests: `packages/shared/src/__tests__/schedule-attendance.util.spec.ts`, `hr-schedule.service.spec.ts`, `payroll.service.spec.ts`, `schedules-matrix.test.tsx`.
- Playwright Mock E2E & Mobile responsive: `e2e/part-time-multi-segment-flow.spec.ts` (`1366x768` & `390x844`).
- Playwright `@real` full-stack smoke (isolated DB `fnb_pos_e2e_story29`): `e2e/part-time-multi-segment-smoke-real.spec.ts` (save/sort, reload, payroll `6 giờ`, copy week, audit diff, 422 negatives, 403 RBAC).
