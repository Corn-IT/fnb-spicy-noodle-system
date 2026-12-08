import { existsSync, readFileSync } from 'node:fs';
import {
  HANDBOOK_SURFACES,
  HandbookArticleSchema,
  HandbookArticlesSchema,
  HandbookImageSchema,
  HandbookSectionBaseSchema,
  HandbookSectionVariantSchema,
  defaultUserPermissions,
  handbookSectionSlug,
  validateHandbookSectionSteps,
  type AuthPrincipal,
  type HandbookArticle,
  type HandbookImage,
  type HandbookSectionVariant,
  type HandbookSectionVariants,
  type HandbookSurface,
  type UserPermissions,
} from '@fnb/shared';
import { z } from 'zod';

export const handbookContentRoot = new URL('./content/', import.meta.url);

const permissionNames = new Set(Object.entries(defaultUserPermissions).flatMap(
  ([module, actions]) => Object.keys(actions).map((action) => `${module}.${action}`),
));
const permissionSchema = z.string().refine((permission) => permissionNames.has(permission), {
  message: 'Quyền trong cẩm nang phải tồn tại trong RBAC',
});
const clauseSchema = z.array(permissionSchema).min(1);
const accessSchema = z.union([
  z.enum(['staff', 'superAdmin', 'lona']),
  z.array(clauseSchema).min(1),
  clauseSchema.transform((clause) => [clause]),
]);

const sourceImageSchema = HandbookImageSchema.extend({ access: accessSchema.optional() });
const sourceVariantSchema = HandbookSectionVariantSchema.extend({
  images: z.array(sourceImageSchema).optional(),
});
const sourceVariantsSchema = z
  .object({
    'desktop-wide': sourceVariantSchema.optional(),
    'desktop-narrow': sourceVariantSchema.optional(),
    touch: sourceVariantSchema.optional(),
  })
  .strict();
const sourceSectionSchema = HandbookSectionBaseSchema.extend({
  access: accessSchema,
  images: z.array(sourceImageSchema).optional(),
  variants: sourceVariantsSchema.optional(),
}).superRefine(validateHandbookSectionSteps);
const sourceArticleSchema = HandbookArticleSchema.extend({
  sections: z.array(sourceSectionSchema).min(1),
});
const sourceCatalogSchema = z.array(sourceArticleSchema).min(1);

type ImageDimensions = { readonly width: number; readonly height: number };

export function readImageDimensions(file: string): ImageDimensions | undefined {
  const url = new URL(`images/${file}`, handbookContentRoot);
  if (!existsSync(url)) return undefined;
  const buf = readFileSync(url);
  if (buf.length >= 24 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return undefined;
  }
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const chunk = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (chunk === 'VP8X' && data + 10 <= buf.length) {
      return {
        width: 1 + (buf[data + 4]! | (buf[data + 5]! << 8) | (buf[data + 6]! << 16)),
        height: 1 + (buf[data + 7]! | (buf[data + 8]! << 8) | (buf[data + 9]! << 16)),
      };
    }
    if (chunk === 'VP8L' && data + 5 <= buf.length && buf[data] === 0x2f) {
      const bits = buf.readUInt32LE(data + 1);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8 ' && data + 10 <= buf.length && buf[data + 3] === 0x9d && buf[data + 4] === 0x01 && buf[data + 5] === 0x2a) {
      return { width: buf.readUInt16LE(data + 6) & 0x3fff, height: buf.readUInt16LE(data + 8) & 0x3fff };
    }
    offset = data + size + (size % 2);
  }
  return undefined;
}

type HandbookAccess = z.output<typeof accessSchema>;
type SourceImage = z.output<typeof sourceImageSchema>;
type SourceSection = z.output<typeof sourceSectionSchema>;

type HandbookImageAccess = {
  readonly lightFile: string;
  readonly darkFile?: string;
  readonly dimensions?: ImageDimensions;
  readonly references: HandbookAccess[];
  readonly restrictions: HandbookAccess[];
};

function canRead(access: HandbookAccess, user: AuthPrincipal, lonaEnabled: boolean): boolean {
  if (user.isSuperAdmin) return true;
  if (access === 'staff') return true;
  if (access === 'superAdmin') return false;
  if (access === 'lona') return lonaEnabled;
  return access.some((clause) => clause.every((permission) => {
    const [module, action] = permission.split('.');
    const grants = user.permissions[module as keyof UserPermissions] as Record<string, boolean> | undefined;
    return grants?.[action] === true;
  }));
}

function canReadImage(image: HandbookImageAccess, user: AuthPrincipal, lonaEnabled: boolean): boolean {
  return image.references.some((access) => canRead(access, user, lonaEnabled))
    && image.restrictions.every((access) => canRead(access, user, lonaEnabled));
}

function assignAnchors(sections: SourceSection[]) {
  const used = new Set<string>();
  for (const { anchor } of sections) {
    if (!anchor) continue;
    if (used.has(anchor)) throw new Error(`Mã mục trùng trong cẩm nang: ${anchor}`);
    used.add(anchor);
  }

  return sections.map((section) => {
    if (section.anchor) return { ...section, anchor: section.anchor };
    const base = `muc-${handbookSectionSlug(section.title) || 'huong-dan'}`;
    let anchor = base;
    for (let occurrence = 2; used.has(anchor); occurrence++) anchor = `${base}-${occurrence}`;
    used.add(anchor);
    return { ...section, anchor };
  });
}

function registerImages(
  imageAccess: Map<string, HandbookImageAccess>,
  sectionAccess: HandbookAccess,
  images: readonly SourceImage[] | undefined,
): void {
  for (const { file, darkFile, access: restriction } of images ?? []) {
    const known = imageAccess.get(file);
    if (known && (known.lightFile !== file || known.darkFile !== darkFile)) {
      throw new Error(`Ảnh cẩm nang có cặp sáng tối không nhất quán: ${file}`);
    }

    const image = known ?? {
      lightFile: file,
      darkFile,
      dimensions: readImageDimensions(file),
      references: [],
      restrictions: [],
    };
    imageAccess.set(file, image);
    if (darkFile) {
      const knownDark = imageAccess.get(darkFile);
      if (darkFile === file || (knownDark && knownDark !== image)) {
        throw new Error(`Ảnh tối cẩm nang thuộc nhiều cặp ảnh: ${darkFile}`);
      }
      imageAccess.set(darkFile, image);
    }
    image.references.push(sectionAccess);
    if (restriction) image.restrictions.push(restriction);
  }
}

function filterVisibleImages(
  images: readonly SourceImage[] | undefined,
  imageAccess: Map<string, HandbookImageAccess>,
  user: AuthPrincipal,
  lonaEnabled: boolean,
): HandbookImage[] | undefined {
  if (!images) return undefined;
  return images.flatMap((image) => {
    const rule = imageAccess.get(image.file);
    if (!rule || !canReadImage(rule, user, lonaEnabled)) return [];
    const enriched =
      rule.dimensions && (image.width === undefined || image.height === undefined)
        ? { ...image, width: rule.dimensions.width, height: rule.dimensions.height }
        : image;
    return [HandbookImageSchema.parse(enriched)];
  });
}

export function loadHandbookCatalog() {
  const entries = ['pos.json', 'office.json'].flatMap((file): unknown[] => {
    const contents: unknown = JSON.parse(readFileSync(new URL(file, handbookContentRoot), 'utf8'));
    if (!Array.isArray(contents)) throw new Error(`Tệp cẩm nang phải chứa một danh sách bài: ${file}`);
    return contents;
  });
  const articles = sourceCatalogSchema.parse(entries).map((article) => ({
    ...article,
    sections: assignAnchors(article.sections),
  }));
  HandbookArticlesSchema.parse(articles);

  const imageAccess = new Map<string, HandbookImageAccess>();
  for (const { sections } of articles) {
    for (const { access, images, variants } of sections) {
      registerImages(imageAccess, access, images);
      for (const surface of HANDBOOK_SURFACES) {
        registerImages(imageAccess, access, variants?.[surface]?.images);
      }
    }
  }

  const hasLonaHelp = articles.some(({ sections }) => sections.some(({ access, images, variants }) =>
    access === 'lona'
    || images?.some((image) => image.access === 'lona')
    || HANDBOOK_SURFACES.some((surface) => variants?.[surface]?.images?.some((image) => image.access === 'lona')),
  ));

  return {
    hasLonaHelp,
    getImage(file: string) {
      const image = imageAccess.get(file);
      if (!image) return undefined;
      return {
        requiresLonaSetting: image.references.includes('lona') || image.restrictions.includes('lona'),
        canRead: (user: AuthPrincipal, lonaEnabled: boolean) => canReadImage(image, user, lonaEnabled),
      };
    },
    forReader(user: AuthPrincipal, lonaEnabled: boolean): HandbookArticle[] {
      const allowed = articles.flatMap(({ sections, ...article }) => {
        const visible = sections.flatMap(({ access, images, variants, ...section }) => {
          if (!canRead(access, user, lonaEnabled)) return [];
          const visibleImages = filterVisibleImages(images, imageAccess, user, lonaEnabled);
          let visibleVariants: HandbookSectionVariants | undefined;
          if (variants) {
            const entriesOut: Partial<Record<HandbookSurface, HandbookSectionVariant>> = {};
            for (const surface of HANDBOOK_SURFACES) {
              const variant = variants[surface];
              if (!variant) continue;
              const variantImages = filterVisibleImages(variant.images, imageAccess, user, lonaEnabled);
              entriesOut[surface] = {
                ...(variant.paragraphs ? { paragraphs: variant.paragraphs } : {}),
                ...(variant.steps ? { steps: variant.steps } : {}),
                ...(variantImages ? { images: variantImages } : {}),
                ...(variant.availabilityNote ? { availabilityNote: variant.availabilityNote } : {}),
                ...(variant.supportedSurface ? { supportedSurface: variant.supportedSurface } : {}),
              };
            }
            if (Object.keys(entriesOut).length > 0) {
              visibleVariants = entriesOut;
            }
          }
          return [{
            ...section,
            ...(visibleImages ? { images: visibleImages } : {}),
            ...(visibleVariants ? { variants: visibleVariants } : {}),
          }];
        });
        return visible.length ? [{ ...article, sections: visible }] : [];
      });
      const ids = new Set(allowed.map(({ id }) => id));
      return allowed.map((article) => ({
        ...article,
        related: article.related?.filter((id) => ids.has(id)),
      }));
    },
  };
}
