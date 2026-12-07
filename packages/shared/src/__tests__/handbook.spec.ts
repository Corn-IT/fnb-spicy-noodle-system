import { describe, expect, it } from 'vitest';
import { HandbookArticlesSchema } from '../schemas/handbook.schema';

const image = { file: 'split-checkout.png', alt: 'Bàn đang phục vụ', caption: 'Kết quả tách món' };

function article(imageOverrides: { afterStep?: number }) {
  return [{
    id: 'split-checkout',
    kind: 'workflow',
    title: 'Tách thanh toán',
    summary: 'Thu tiền cho phần món đã chọn.',
    sections: [{
      title: 'Kiểm tra kết quả',
      paragraphs: [],
      steps: ['Chọn món.', 'Xác nhận thanh toán.'],
      images: [{ ...image, ...imageOverrides }],
    }],
  }];
}

describe('Handbook image placement', () => {
  it('accepts an overview image and retains a valid step position', () => {
    expect(HandbookArticlesSchema.safeParse(article({})).success).toBe(true);
    const result = HandbookArticlesSchema.parse(article({ afterStep: 2 }));
    expect(result[0]?.sections[0]?.images?.[0]?.afterStep).toBe(2);
  });

  it.each([0, 1.5, 3])('rejects step position %s outside the section', (afterStep) => {
    expect(HandbookArticlesSchema.safeParse(article({ afterStep })).success).toBe(false);
  });
});
