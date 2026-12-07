import { readFileSync } from 'node:fs';
import {
  HandbookArticleSchema,
  HandbookArticlesSchema,
  HandbookImageSchema,
  HandbookSectionSchema,
  defaultUserPermissions,
  handbookSectionSlug,
  type AuthPrincipal,
  type HandbookArticle,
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
const sourceSectionSchema = HandbookSectionSchema.safeExtend({
  access: accessSchema,
  images: z.array(sourceImageSchema).optional(),
});
const sourceArticleSchema = HandbookArticleSchema.extend({
  sections: z.array(sourceSectionSchema).min(1),
});
const sourceCatalogSchema = z.array(sourceArticleSchema).min(1);
type HandbookAccess = z.output<typeof accessSchema>;
type SourceSection = z.output<typeof sourceSectionSchema>;

type HandbookImageAccess = {
  readonly lightFile: string;
  readonly darkFile?: string;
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
    for (const { access, images } of sections) {
      for (const { file, darkFile, access: restriction } of images ?? []) {
        const known = imageAccess.get(file);
        if (known && (known.lightFile !== file || known.darkFile !== darkFile)) {
          throw new Error(`Ảnh cẩm nang có cặp sáng tối không nhất quán: ${file}`);
        }

        const image = known ?? { lightFile: file, darkFile, references: [], restrictions: [] };
        imageAccess.set(file, image);
        if (darkFile) {
          const knownDark = imageAccess.get(darkFile);
          if (darkFile === file || (knownDark && knownDark !== image)) {
            throw new Error(`Ảnh tối cẩm nang thuộc nhiều cặp ảnh: ${darkFile}`);
          }
          imageAccess.set(darkFile, image);
        }
        image.references.push(access);
        if (restriction) image.restrictions.push(restriction);
      }
    }
  }

  return {
    hasLonaHelp: articles.some(({ sections }) => sections.some(({ access, images }) =>
      access === 'lona' || images?.some((image) => image.access === 'lona'))),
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
        const visible = sections.flatMap(({ access, images, ...section }) => {
          if (!canRead(access, user, lonaEnabled)) return [];
          const visibleImages = images?.flatMap((image) => {
            const rule = imageAccess.get(image.file);
            return rule && canReadImage(rule, user, lonaEnabled) ? [HandbookImageSchema.parse(image)] : [];
          });
          return [{ ...section, images: visibleImages }];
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
