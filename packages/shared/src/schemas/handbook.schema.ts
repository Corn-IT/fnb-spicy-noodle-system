import { z } from 'zod';

const HandbookIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const HandbookTextSchema = z.string().trim().min(1);

const HandbookImageFileSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:png|webp|jpe?g)$/);

export const HandbookImageSchema = z.object({
  file: HandbookImageFileSchema,
  darkFile: HandbookImageFileSchema.optional(),
  alt: HandbookTextSchema,
  caption: HandbookTextSchema,
  afterStep: z.number().int().positive().optional(),
});

export const HandbookSectionSchema = z.object({
  anchor: z.string().regex(/^muc-[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  title: HandbookTextSchema,
  paragraphs: z.array(HandbookTextSchema),
  steps: z.array(HandbookTextSchema).optional(),
  images: z.array(HandbookImageSchema).optional(),
}).superRefine(({ steps, images }, context) => {
  images?.forEach(({ afterStep }, index) => {
    if (afterStep !== undefined && afterStep > (steps?.length ?? 0)) {
      context.addIssue({
        code: 'custom',
        path: ['images', index, 'afterStep'],
        message: 'Ảnh phải gắn với một bước có trong mục',
      });
    }
  });
});

export const HandbookArticleSchema = z.object({
  id: HandbookIdSchema,
  kind: z.enum(['module', 'workflow']),
  title: HandbookTextSchema,
  summary: HandbookTextSchema,
  sections: z.array(HandbookSectionSchema).min(1),
  related: z.array(HandbookIdSchema).optional(),
});

export const HandbookArticlesSchema = z.array(HandbookArticleSchema).refine(
  (articles) => new Set(articles.map(({ id }) => id)).size === articles.length,
  { message: 'Mỗi bài hướng dẫn phải có mã riêng' },
).refine((articles) => {
  const ids = new Set(articles.map(({ id }) => id));
  return articles.every(({ id, related }) =>
    related?.every((target) => target !== id && ids.has(target)) ?? true,
  );
}, { message: 'Liên kết bài liên quan phải trỏ đến một bài hướng dẫn khác' });

export type HandbookImage = z.infer<typeof HandbookImageSchema>;
export type HandbookSection = z.infer<typeof HandbookSectionSchema>;
export type HandbookArticle = z.infer<typeof HandbookArticleSchema>;

export function handbookSectionSlug(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/y/g, 'i')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
