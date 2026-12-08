import { z } from 'zod';

const HandbookIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const HandbookTextSchema = z.string().trim().min(1);

const HandbookImageFileSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:png|webp|jpe?g)$/);

export const HANDBOOK_SURFACES = ['desktop-wide', 'desktop-narrow', 'touch'] as const;

export const HandbookSurface = {
  DESKTOP_WIDE: 'desktop-wide',
  DESKTOP_NARROW: 'desktop-narrow',
  TOUCH: 'touch',
} as const;
export type HandbookSurface = (typeof HandbookSurface)[keyof typeof HandbookSurface];
export const HandbookSurfaceSchema = z.enum(HANDBOOK_SURFACES);

export const HandbookSurfaceChoice = {
  AUTO: 'auto',
  DESKTOP_WIDE: 'desktop-wide',
  DESKTOP_NARROW: 'desktop-narrow',
  TOUCH: 'touch',
} as const;
export type HandbookSurfaceChoice =
  (typeof HandbookSurfaceChoice)[keyof typeof HandbookSurfaceChoice];
export const HandbookSurfaceChoiceSchema = z.enum(['auto', ...HANDBOOK_SURFACES]);

export const HandbookImageSchema = z.object({
  file: HandbookImageFileSchema,
  darkFile: HandbookImageFileSchema.optional(),
  alt: HandbookTextSchema,
  caption: HandbookTextSchema,
  afterStep: z.number().int().positive().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  sourceSurface: HandbookSurfaceSchema.optional(),
});

export const HandbookSectionVariantSchema = z.object({
  paragraphs: z.array(HandbookTextSchema).optional(),
  steps: z.array(HandbookTextSchema).optional(),
  images: z.array(HandbookImageSchema).optional(),
  availabilityNote: HandbookTextSchema.optional(),
  supportedSurface: HandbookSurfaceSchema.optional(),
});

export const HandbookSectionVariantsSchema = z
  .object({
    'desktop-wide': HandbookSectionVariantSchema.optional(),
    'desktop-narrow': HandbookSectionVariantSchema.optional(),
    touch: HandbookSectionVariantSchema.optional(),
  })
  .strict();

export const HandbookSectionBaseSchema = z.object({
  anchor: z.string().regex(/^muc-[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  title: HandbookTextSchema,
  paragraphs: z.array(HandbookTextSchema),
  steps: z.array(HandbookTextSchema).optional(),
  images: z.array(HandbookImageSchema).optional(),
  availabilityNote: HandbookTextSchema.optional(),
  supportedSurface: HandbookSurfaceSchema.optional(),
  variants: HandbookSectionVariantsSchema.optional(),
});

export function validateHandbookSectionSteps(
  section: {
    steps?: readonly string[];
    images?: ReadonlyArray<{ afterStep?: number }>;
    variants?: Partial<
      Record<
        HandbookSurface,
        {
          steps?: readonly string[];
          images?: ReadonlyArray<{ afterStep?: number }>;
        }
      >
    >;
  },
  context: z.RefinementCtx,
): void {
  const baseSteps = section.steps ?? [];
  section.images?.forEach(({ afterStep }, index) => {
    if (afterStep !== undefined && afterStep > baseSteps.length) {
      context.addIssue({
        code: 'custom',
        path: ['images', index, 'afterStep'],
        message: 'Ảnh phải gắn với một bước có trong mục',
      });
    }
  });

  for (const surface of HANDBOOK_SURFACES) {
    const variant = section.variants?.[surface];
    if (!variant) continue;
    const resolvedSteps = variant.steps ?? baseSteps;
    const resolvedImages = variant.images ?? section.images ?? [];
    resolvedImages.forEach(({ afterStep }, index) => {
      if (afterStep !== undefined && afterStep > resolvedSteps.length) {
        context.addIssue({
          code: 'custom',
          path: variant.images
            ? ['variants', surface, 'images', index, 'afterStep']
            : ['variants', surface, 'steps'],
          message: `Ảnh biến thể "${surface}" phải gắn với một bước có trong mục`,
        });
      }
    });
  }
}

export const HandbookSectionSchema = HandbookSectionBaseSchema.superRefine(
  validateHandbookSectionSteps,
);

export const HandbookArticleSchema = z.object({
  id: HandbookIdSchema,
  kind: z.enum(['module', 'workflow']),
  title: HandbookTextSchema,
  summary: HandbookTextSchema,
  sections: z.array(HandbookSectionSchema).min(1),
  related: z.array(HandbookIdSchema).optional(),
});

export const HandbookArticlesSchema = z
  .array(HandbookArticleSchema)
  .refine((articles) => new Set(articles.map(({ id }) => id)).size === articles.length, {
    message: 'Mỗi bài hướng dẫn phải có mã riêng',
  })
  .refine(
    (articles) => {
      const ids = new Set(articles.map(({ id }) => id));
      return articles.every(
        ({ id, related }) => related?.every((target) => target !== id && ids.has(target)) ?? true,
      );
    },
    { message: 'Liên kết bài liên quan phải trỏ đến một bài hướng dẫn khác' },
  );

export type HandbookImage = z.infer<typeof HandbookImageSchema>;
export type HandbookSectionVariant = z.infer<typeof HandbookSectionVariantSchema>;
export type HandbookSectionVariants = z.infer<typeof HandbookSectionVariantsSchema>;
export type HandbookSection = z.infer<typeof HandbookSectionSchema>;
export type HandbookArticle = z.infer<typeof HandbookArticleSchema>;

export interface ResolvedHandbookSection {
  anchor?: string;
  title: string;
  paragraphs: string[];
  steps?: string[];
  images?: HandbookImage[];
  availabilityNote?: string;
  supportedSurface?: HandbookSurface;
  hasVariant: boolean;
}

export function resolveHandbookSection(
  section: HandbookSection,
  surface: HandbookSurface,
): ResolvedHandbookSection {
  const variant = section.variants?.[surface];
  return {
    anchor: section.anchor,
    title: section.title,
    paragraphs: variant?.paragraphs ?? section.paragraphs,
    steps: variant?.steps ?? section.steps,
    images: variant?.images ?? section.images,
    availabilityNote: variant?.availabilityNote ?? section.availabilityNote,
    supportedSurface: variant?.supportedSurface ?? section.supportedSurface,
    hasVariant: Boolean(variant),
  };
}

export function collectHandbookArticleSearchFields(
  article: HandbookArticle,
  surface?: HandbookSurface,
): string[] {
  const fields: string[] = [article.title, article.summary];
  for (const section of article.sections) {
    fields.push(section.title);
    if (surface) {
      const resolved = resolveHandbookSection(section, surface);
      fields.push(...resolved.paragraphs, ...(resolved.steps ?? []));
      if (resolved.availabilityNote) fields.push(resolved.availabilityNote);
      for (const image of resolved.images ?? []) {
        fields.push(image.alt, image.caption);
      }
    }
    fields.push(...section.paragraphs, ...(section.steps ?? []));
    if (section.availabilityNote) fields.push(section.availabilityNote);
    for (const candidate of HANDBOOK_SURFACES) {
      if (candidate === surface) continue;
      const variant = section.variants?.[candidate];
      if (!variant) continue;
      if (variant.paragraphs) fields.push(...variant.paragraphs);
      if (variant.steps) fields.push(...variant.steps);
      if (variant.availabilityNote) fields.push(variant.availabilityNote);
    }
  }
  return fields;
}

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
