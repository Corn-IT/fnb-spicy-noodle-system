import {
  DEFAULT_QR_QUICK_NOTE_CHIPS,
  DEFAULT_QR_QUICK_NOTE_CHIPS_PACKAGED_DRINK,
  DEFAULT_STORE_SETTINGS,
  analyzeQrItemNote,
  analyzeQrTakeawayNote,
  buildProductNoteGuardIndex,
  cleanQrNoteForIssues,
  resolveQrNoteProductContext,
  resolveQrQuickNoteChipsForProduct,
  type QrNoteGuardProductLike,
} from '@fnb/shared';
import { describe, expect, it } from 'vitest';
import { productSeed, type ProductSeed } from '../../../../prisma/seed-data';

function seedToGuardProduct(seed: ProductSeed, idx: number): QrNoteGuardProductLike {
  return {
    id: idx + 1,
    name: seed.name,
    categoryName: seed.categoryName,
    station: seed.station,
    price: Number(seed.price),
    isAvailable: true,
    modifierGroups: (seed.modifierGroups ?? []).map((group, gIdx) => ({
      id: (idx + 1) * 100 + gIdx + 1,
      name: group.name,
      isRequired: group.isRequired,
      maxSelect: group.maxSelect,
      isAutoSelect: group.isAutoSelect ?? false,
      allowSubstitution: group.allowSubstitution ?? false,
      allowQuantity: group.allowQuantity ?? false,
      modifiers: group.modifiers.map((mod, mIdx) => ({
        id: (idx + 1) * 10000 + (gIdx + 1) * 100 + mIdx + 1,
        name: mod.name,
        extraPrice: Number(mod.extraPrice),
        isDefaultChecked: mod.isDefaultChecked ?? false,
        isAvailable: true,
      })),
    })),
  };
}

function defaultSelectionForProduct(product: QrNoteGuardProductLike): Record<number, number[]> {
  const selectedByGroup: Record<number, number[]> = {};
  for (const group of product.modifierGroups) {
    const defaults = group.modifiers
      .filter((m) => Boolean(m.isDefaultChecked || group.isAutoSelect || group.allowSubstitution))
      .map((m) => m.id);
    if (defaults.length > 0) {
      selectedByGroup[group.id] =
        group.maxSelect === 1 && !group.isAutoSelect && !group.allowSubstitution
          ? [defaults[0]!]
          : defaults;
    }
  }
  return selectedByGroup;
}

describe('QR Note Guard — Live 164-Dish Seed Menu Corpus & Adversarial Verification', () => {
  const allSeedProducts = productSeed.map((s, idx) => seedToGuardProduct(s, idx));

  it('guarantees ZERO false positives across all 164 real dishes for quick prep chips, homonyms, and safe negations', () => {
    expect(allSeedProducts).toHaveLength(164);

    const safeNotes = [
      ...DEFAULT_QR_QUICK_NOTE_CHIPS,
      DEFAULT_QR_QUICK_NOTE_CHIPS.join(', '),
      'Ít dầu mỡ, đau bụng không cay',
      'Cho năm bát con, thêm rau mùi và tương ớt, thêm nước dùng',
      'Không hành lá, ít cay hơn, không ăn rau, để riêng nước',
      'Bỏ ớt bột giúp em',
    ];

    for (const product of allSeedProducts) {
      const index = buildProductNoteGuardIndex(product);
      const selectedByGroup = defaultSelectionForProduct(product);
      const ctx = resolveQrNoteProductContext(product);
      const stationChips = resolveQrQuickNoteChipsForProduct(
        product,
        DEFAULT_STORE_SETTINGS.qr.noteGuard,
      );

      if (product.station === 'COMBO') {
        expect(ctx.label).toBe('Ghi chú chế biến & pha chế');
      } else if (
        product.station === 'PHA_CHE' &&
        !product.categoryName?.toLowerCase().includes('ăn vặt')
      ) {
        if (product.categoryName?.toLowerCase().includes('nước ngọt')) {
          expect(ctx.label).toBe('Ghi chú đồ uống');
          expect(stationChips).toEqual(DEFAULT_QR_QUICK_NOTE_CHIPS_PACKAGED_DRINK);
        } else {
          expect(ctx.label).toBe('Ghi chú pha chế');
        }
      } else {
        expect(ctx.label).toBe('Ghi chú chế biến');
      }

      for (const note of [
        ...safeNotes,
        stationChips.join(', '),
        'Cắt nhỏ ra, một phần chia 2 bát, ít đường',
        'Ăn kèm trụng kỹ, cho năm bát con, thêm nước, thêm thịt, không nấm',
        'Lấy thêm nước, ít cay, để riêng nấm kim châm',
      ]) {
        const res = analyzeQrItemNote({ product, index, itemNote: note, selectedByGroup });
        expect(
          res.hasBlockingIssue,
          `False positive on dish "${product.name}" [${product.station}] with note "${note}": ${JSON.stringify(res.blockingIssues)}`,
        ).toBe(false);
      }
    }
  });

  it('catches sneaky paid modifier bypasses and validates cooking exceptions across Mì Cay, Bánh Mì Chảo, Lẩu, Pizza, Drinks & Takeaway', () => {
    const findDish = (name: string) => {
      const found = allSeedProducts.find((p) => p.name === name);
      if (!found) throw new Error(`Missing seeded dish: ${name}`);
      return found;
    };

    const miHaiSan = findDish('Mì Hải Sản');
    const miHaiSanSelected = defaultSelectionForProduct(miHaiSan);
    // Paid sneak variants on Mì Hải Sản
    for (const cheatNote of [
      'Lấy thêm nấm kim châm',
      'bỏ 2 xúc xích vào tô',
      'them 2xx, cho namkimcham',
      'Đổi sang bò mỹ, + đậu hũ',
      'Lấy thêm tôm, xúc xích, nấm',
      'Lấy thêm tôm, bò mỹ, nấm kim châm',
    ]) {
      const res = analyzeQrItemNote({
        product: miHaiSan,
        itemNote: cheatNote,
        selectedByGroup: miHaiSanSelected,
      });
      expect(res.hasBlockingIssue, `Expected block for "${cheatNote}"`).toBe(true);
      const cleaned = cleanQrNoteForIssues(cheatNote, res.blockingIssues);
      expect(
        analyzeQrItemNote({ product: miHaiSan, itemNote: cleaned, selectedByGroup: miHaiSanSelected })
          .hasBlockingIssue,
      ).toBe(false);
    }

    // Free substitution without "không" on Mì Hải Sản
    expect(
      analyzeQrItemNote({
        product: miHaiSan,
        itemNote: 'Đổi tôm sang mực giúp em',
        selectedByGroup: miHaiSanSelected,
      }).hasBlockingIssue,
    ).toBe(false);

    // Bánh Mì Chảo pure cooking prep vs paid add-on
    const banhMiChao = findDish('Bánh Mì Chảo Truyền Thống');
    const prepBmc = analyzeQrItemNote({
      product: banhMiChao,
      itemNote: 'Pate chín kỹ, xúc xích cắt nhỏ, bánh mì giòn',
      selectedByGroup: {},
    });
    expect(prepBmc.hasBlockingIssue).toBe(false);
    expect(prepBmc.posReviewFlags.length).toBeGreaterThan(0);
    expect(
      analyzeQrItemNote({
        product: banhMiChao,
        itemNote: 'Thêm 2 bánh mì với thêm pate',
        selectedByGroup: {},
      }).blockingIssues,
    ).toHaveLength(2);

    // Lẩu Thái sizes + Kim chi/Nấm + Rau/Đậu vs "Ít dầu mỡ"
    const lauThai = findDish('Lẩu Thái');
    const lauSelected = defaultSelectionForProduct(lauThai);
    expect(
      analyzeQrItemNote({
        product: lauThai,
        itemNote: 'Đổi lên cỡ lớn, thêm kim chi',
        selectedByGroup: lauSelected,
      }).blockingIssues.length,
    ).toBe(2);
    expect(
      analyzeQrItemNote({
        product: lauThai,
        itemNote: 'Cỡ vừa hoặc cỡ lớn đều được',
        selectedByGroup: lauSelected,
      }).hasConflictingSingleSelect,
    ).toBe(true);

    // Pizza double cheese vs regular cheese
    const pizza = findDish('Pizza Thập Cẩm Size M');
    const pizzaDouble = analyzeQrItemNote({
      product: pizza,
      itemNote: 'Cho thêm phô mai gấp đôi nha',
      selectedByGroup: {},
    });
    expect(pizzaDouble.blockingIssues[0]?.modifierName).toContain('Gấp Đôi');

    // Drink Size L tricks vs free ice/sugar preferences
    const traDao = findDish('Trà Đào');
    const traSelected = defaultSelectionForProduct(traDao);
    expect(
      analyzeQrItemNote({
        product: traDao,
        itemNote: 'Làm ly lớn ít đá, upsize',
        selectedByGroup: traSelected,
      }).blockingIssues[0]?.modifierName,
    ).toBe('Size L');
    expect(
      analyzeQrItemNote({
        product: traDao,
        itemNote: 'Ít đá ít đường nhé shop',
        selectedByGroup: traSelected,
      }).hasBlockingIssue,
    ).toBe(false);

    // Takeaway cart with 0-modifier fried chicken asking for standalone seeded Topping Nấm Kim Châm
    const duiGa = findDish('Đùi Gà KFC');
    const standaloneRes = analyzeQrTakeawayNote({
      note: 'Thêm 2 Topping Nấm Kim Châm',
      cartProducts: [{ product: duiGa }],
      standaloneAddonProducts: allSeedProducts,
    });
    expect(standaloneRes.hasBlockingIssue).toBe(true);
    expect(standaloneRes.blockingIssues[0]).toMatchObject({
      standaloneProductName: 'Topping Nấm Kim Châm',
      detectedQuantity: 2,
    });
  });
});
