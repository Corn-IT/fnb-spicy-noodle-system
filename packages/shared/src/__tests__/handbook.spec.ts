import { describe, expect, it } from 'vitest';
import {
  HandbookArticlesSchema,
  HandbookSurface,
  collectHandbookArticleSearchFields,
  resolveHandbookSection,
} from '../schemas/handbook.schema';

const image = { file: 'split-checkout.webp', darkFile: 'split-checkout-dark.webp', alt: 'Bàn đang phục vụ', caption: 'Kết quả tách món' };
const touchImage = { file: 'split-touch.webp', darkFile: 'split-touch-dark.webp', alt: 'Mở tách món cảm ứng', caption: 'Chọn trong Thêm…', afterStep: 1 };

function article(
  imageOverrides: { afterStep?: number },
  variants?: Record<string, unknown>,
) {
  return [{
    id: 'split-checkout',
    kind: 'workflow',
    title: 'Tách thanh toán',
    summary: 'Thu tiền cho phần món đã chọn.',
    sections: [{
      title: 'Kiểm tra kết quả',
      paragraphs: ['Đơn đang phục vụ.'],
      steps: ['Chọn món.', 'Xác nhận thanh toán.'],
      images: [{ ...image, ...imageOverrides }],
      ...(variants ? { variants } : {}),
    }],
  }];
}

describe('Handbook image placement and surface variants', () => {
  it('accepts an overview image and retains a valid step position', () => {
    expect(HandbookArticlesSchema.safeParse(article({})).success).toBe(true);
    const result = HandbookArticlesSchema.parse(article({ afterStep: 2 }));
    expect(result[0]?.sections[0]?.images?.[0]?.afterStep).toBe(2);
  });

  it.each([0, 1.5, 3])('rejects step position %s outside the section', (afterStep) => {
    expect(HandbookArticlesSchema.safeParse(article({ afterStep })).success).toBe(false);
  });

  it('resolves surface-specific variants and honors fixedSurface overrides', () => {
    const parsed = HandbookArticlesSchema.parse(article({ afterStep: 2 }, {
      touch: {
        steps: ['Mở Thêm… và chọn Thanh toán tách món.', 'Xác nhận thu tiền.'],
        images: [{ ...touchImage, width: 1024, height: 768, sourceSurface: HandbookSurface.TOUCH }],
        availabilityNote: 'Trên màn cảm ứng thấp (≤ 640px), một số nút nằm trong Thêm…',
      },
    }));
    const section = parsed[0]!.sections[0]!;

    const wide = resolveHandbookSection(section, HandbookSurface.DESKTOP_WIDE);
    expect(wide.hasVariant).toBe(false);
    expect(wide.resolvedSurface).toBe(HandbookSurface.DESKTOP_WIDE);
    expect(wide.steps).toEqual(['Chọn món.', 'Xác nhận thanh toán.']);
    expect(wide.images?.[0]?.file).toBe('split-checkout.webp');

    const touch = resolveHandbookSection(section, HandbookSurface.TOUCH);
    expect(touch.hasVariant).toBe(true);
    expect(touch.resolvedSurface).toBe(HandbookSurface.TOUCH);
    expect(touch.paragraphs).toEqual(['Đơn đang phục vụ.']);
    expect(touch.steps?.[0]).toContain('Thêm…');
    expect(touch.images?.[0]?.file).toBe('split-touch.webp');
    expect(touch.images?.[0]?.width).toBe(1024);
    expect(touch.images?.[0]?.sourceSurface).toBe(HandbookSurface.TOUCH);
    expect(touch.availabilityNote).toContain('640px');

    const fixedSection = { ...section, fixedSurface: HandbookSurface.TOUCH };
    const fixedOnNarrow = resolveHandbookSection(fixedSection, HandbookSurface.DESKTOP_NARROW);
    expect(fixedOnNarrow.resolvedSurface).toBe(HandbookSurface.TOUCH);
    expect(fixedOnNarrow.images?.[0]?.file).toBe('split-touch.webp');

    const searchable = collectHandbookArticleSearchFields(parsed[0]!, HandbookSurface.DESKTOP_WIDE).join(' ');
    expect(searchable).toContain('Thanh toán tách món');

    const withParagraphVariant = HandbookArticlesSchema.parse([{
      ...article({}, {
        touch: {
          paragraphs: ['Đoạn riêng cảm ứng.'],
          steps: ['Bước cảm ứng.'],
          availabilityNote: 'Ghi chú biến thể.',
        },
      })[0]!,
    }]);
    withParagraphVariant[0]!.sections[0]!.availabilityNote = 'Ghi chú chung.';
    const searchAll = collectHandbookArticleSearchFields(withParagraphVariant[0]!, HandbookSurface.DESKTOP_WIDE).join(' ');
    expect(searchAll).toContain('Đoạn riêng cảm ứng.');
    expect(searchAll).toContain('Ghi chú chung.');
    expect(searchAll).toContain('Ghi chú biến thể.');
    expect(resolveHandbookSection({ ...withParagraphVariant[0]!.sections[0]!, variants: undefined }, HandbookSurface.TOUCH).hasVariant).toBe(false);
    expect(collectHandbookArticleSearchFields(parsed[0]!).join(' ')).toContain('Tách thanh toán');
  });

  it('rejects variant images pointing to a step outside the variant steps', () => {
    const invalidVariantImage = article({}, {
      touch: {
        steps: ['Chỉ có một bước.'],
        images: [{ ...touchImage, afterStep: 2 }],
      },
    });
    expect(HandbookArticlesSchema.safeParse(invalidVariantImage).success).toBe(false);

    const shortenedVariantSteps = article({ afterStep: 2 }, {
      'desktop-narrow': {
        steps: ['Chỉ còn một bước nhưng kế thừa ảnh ở bước 2.'],
      },
    });
    expect(HandbookArticlesSchema.safeParse(shortenedVariantSteps).success).toBe(false);
  });
});
