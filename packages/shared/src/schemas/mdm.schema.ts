import { z } from 'zod';
import { stripStrictForResponse } from './response-compat.util';
import { MdmCategorySchema } from '../enums/mdm-cashflow.enum';
import { isUsableMdmKey, normalizeMdmName } from '../utils/normalize-mdm-name';
import { IdSchema, IsoDateTimeSchema, PaginationFields } from './common.schema';

const MetadataSchema = z.record(z.string(), z.unknown()).default({});
const BooleanQuerySchema = z.union([
  z.boolean(),
  z.enum(['true', 'false']).transform((value) => value === 'true'),
]).default(true);

export const MdmItemSchema = z.object({
  id: IdSchema,
  category: MdmCategorySchema,
  name: z.string().trim().min(1),
  normalizedName: z.string().trim().min(1),
  metadata: MetadataSchema,
  isActive: z.boolean(),
  createdAt: IsoDateTimeSchema,
});
export type MdmItem = z.infer<typeof MdmItemSchema>;

export const MdmLookupQuerySchema = z.object({
  ...PaginationFields,
  category: MdmCategorySchema,
  keyword: z.string().trim().min(1).optional(),
  activeOnly: BooleanQuerySchema,
});
export type MdmLookupQuery = z.infer<typeof MdmLookupQuerySchema>;

export const MdmListResponseSchema = stripStrictForResponse(z.object({
  page: z.number().int().positive(),
  limit: z.number().int().positive().max(100),
  total: z.number().int().nonnegative(),
  items: z.array(MdmItemSchema),
}));
export type MdmListResponse = z.infer<typeof MdmListResponseSchema>;

export const MdmNameSchema = z.string().trim()
  .min(1, 'Vui lòng nhập tên hiển thị.')
  .max(120, 'Tên hiển thị không được vượt quá 120 ký tự.')
  .refine((name) => isUsableMdmKey(normalizeMdmName(name)), {
    message: 'Tên danh mục này được hệ thống sử dụng hoặc không hợp lệ.',
  });

export const UpsertMdmSchema = z.object({
  category: MdmCategorySchema,
  name: MdmNameSchema,
  metadata: MetadataSchema,
}).strict();
export type UpsertMdmInput = z.infer<typeof UpsertMdmSchema>;

export const UpdateMdmSchema = z.object({
  name: MdmNameSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  isActive: z.boolean().optional(),
}).strict().refine(
  (input) =>
    input.name !== undefined ||
    input.metadata !== undefined ||
    input.isActive !== undefined,
  {
    message: 'Phải cung cấp tên, thông tin phụ hoặc trạng thái cần cập nhật',
  },
);
export type UpdateMdmInput = z.infer<typeof UpdateMdmSchema>;
