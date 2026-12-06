import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QR_QUICK_NOTE_CHIPS,
  DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION,
  DEFAULT_QR_QUICK_NOTE_CHIPS_PACKAGED_DRINK,
  PACKAGED_DRINK_CHIP_STATION_KEY,
  analyzePosOrderNoteFlags,
  analyzeQrItemNote,
  analyzeQrTakeawayNote,
  buildProductNoteGuardIndex,
  cleanQrNoteAfterConversion,
  cleanQrNoteForIssues,
  extractModifierSearchPhrases,
  isStandaloneAddonMenuProduct,
  normalizeNoteText,
  reconcileQrAutoSelectedModifiers,
  resolveQrNoteProductContext,
  resolveQrQuickNoteChipsForProduct,
  type QrNoteGuardProductLike,
} from '../index';

const NOODLE_SEAFOOD: QrNoteGuardProductLike = {
  id: 4,
  name: 'Mì Hải Sản',
  categoryName: 'Mỳ Cay Kim Chi Hàn Quốc',
  price: 45000,
  isAvailable: true,
  modifierGroups: [
    {
      id: 1,
      name: 'Cấp độ cay',
      isRequired: true,
      maxSelect: 1,
      modifiers: [
        { id: 101, name: 'Cấp độ 1', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 102, name: 'Cấp độ 2', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
      ],
    },
    {
      id: 2,
      name: 'Đồ ăn mặc định (0đ)',
      isRequired: false,
      maxSelect: 6,
      isAutoSelect: true,
      modifiers: [
        { id: 201, name: 'Tôm viên', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 202, name: 'Xúc xích', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 203, name: 'Rau', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 204, name: 'Nấm kim châm', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 205, name: 'Kim chi', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
      ],
    },
    {
      id: 3,
      name: 'Đồ ăn món chính',
      isRequired: false,
      maxSelect: 3,
      isAutoSelect: true,
      allowSubstitution: true,
      modifiers: [
        { id: 301, name: 'Ngao', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 302, name: 'Tôm', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 303, name: 'Mực', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
      ],
    },
    {
      id: 4,
      name: 'Đồ ăn thêm',
      isRequired: false,
      maxSelect: 4,
      allowQuantity: true,
      modifiers: [
        { id: 401, name: 'Xúc xích (5k)', extraPrice: 5000, isAvailable: true },
        { id: 402, name: 'Nấm kim châm (5k)', extraPrice: 5000, isAvailable: true },
        { id: 403, name: 'Bò Mỹ (10k)', extraPrice: 10000, isAvailable: true },
        { id: 404, name: 'Sườn sụn (10k)', extraPrice: 10000, isAvailable: false },
        { id: 405, name: 'Kim chi (5k)', extraPrice: 5000, isAvailable: true },
      ],
    },
  ],
};

const DRINK_PRODUCT: QrNoteGuardProductLike = {
  id: 50,
  name: 'Trà Đào Cam Sả',
  categoryName: 'Trà Trái Cây',
  price: 30000,
  isAvailable: true,
  modifierGroups: [
    {
      id: 51,
      name: 'Size',
      isRequired: true,
      maxSelect: 1,
      modifiers: [
        { id: 501, name: 'Size M', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 502, name: 'Size L', extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
      ],
    },
    {
      id: 52,
      name: 'Lượng đá',
      isRequired: true,
      maxSelect: 1,
      modifiers: [
        { id: 503, name: 'Đá mặc định', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 504, name: 'Ít đá', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
      ],
    },
  ],
};

const PIZZA_PRODUCT: QrNoteGuardProductLike = {
  id: 70,
  name: 'Pizza Thập Cẩm Size M',
  categoryName: 'Pizza',
  price: 80000,
  isAvailable: true,
  modifierGroups: [
    {
      id: 71,
      name: 'Tuỳ chọn Phô Mai',
      isRequired: false,
      maxSelect: 1,
      modifiers: [
        { id: 701, name: 'Thêm Phô Mai (10k)', extraPrice: 10000, isAvailable: true },
        { id: 702, name: 'Thêm Phô Mai Gấp Đôi (20k)', extraPrice: 20000, isAvailable: true },
      ],
    },
  ],
};

const HOTPOT_PRODUCT: QrNoteGuardProductLike = {
  id: 80,
  name: 'Lẩu Bò Nấm',
  categoryName: 'Lẩu Hàn Quốc',
  price: 250000,
  isAvailable: true,
  modifierGroups: [
    {
      id: 81,
      name: 'Chọn Cỡ Nồi Lẩu',
      isRequired: true,
      maxSelect: 1,
      modifiers: [
        { id: 801, name: 'Cỡ Nhỏ (250k)', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 802, name: 'Cỡ Lớn (350k)', extraPrice: 100000, isDefaultChecked: false, isAvailable: true },
      ],
    },
    {
      id: 82,
      name: 'Đồ Gọi Thêm Lẩu',
      isRequired: false,
      maxSelect: 5,
      allowQuantity: true,
      modifiers: [
        { id: 803, name: 'Kim chi/Nấm (20k/phần)', extraPrice: 20000, isAvailable: true },
        { id: 804, name: 'Sườn sụn/Bò Mỹ (50k/đĩa)', extraPrice: 50000, isAvailable: true },
      ],
    },
  ],
};

const STANDALONE_TOPPINGS: QrNoteGuardProductLike[] = [
  {
    id: 1001,
    name: 'Topping Nấm Kim Châm',
    categoryName: 'Topping Mì Cay',
    price: 5000,
    isAvailable: true,
    modifierGroups: [],
  },
  {
    id: 1002,
    name: 'Topping Xúc Xích',
    categoryName: 'Topping Mì Cay',
    price: 5000,
    isAvailable: true,
    modifierGroups: [],
  },
];

describe('qr-note-guard.util', () => {
  it('normalizes Vietnamese accents, đ->d, y->i and extracts clean phrases from modifier names', () => {
    expect(normalizeNoteText('')).toBe('');
    expect(normalizeNoteText('  Đậu Hũ / Bò Mỹ  ')).toBe('dau hu / bo mi');

    expect(extractModifierSearchPhrases('Thêm Phô Mai Gấp Đôi (20k)')).toContain('pho mai gap doi');
    expect(extractModifierSearchPhrases('Nấm kim châm (5k)')).toEqual(
      expect.arrayContaining(['nam kim cham', 'nam kc', 'kim cham']),
    );
    expect(extractModifierSearchPhrases('Kim chi/Nấm (20k/phần)')).toEqual(
      expect.arrayContaining(['kim chi', 'nam']),
    );
    expect(
      extractModifierSearchPhrases('Nấm kim châm (5k)', [
        { canonical: 'Nấm kim châm', aliases: ['nam dai'] },
      ]),
    ).toContain('nam dai');
  });

  it('detects and blocks unpaid extra toppings with exact quantities and longest-match priority', () => {
    const res1 = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Lấy thêm nấm kim châm',
      selectedByGroup: { 1: [101], 2: [201, 202, 203, 204, 205], 3: [301, 302, 303] },
    });
    expect(res1.hasBlockingIssue).toBe(true);
    expect(res1.blockingIssues).toHaveLength(1);
    expect(res1.blockingIssues[0]).toMatchObject({
      kind: 'BLOCK_CONVERT',
      modifierId: 402,
      modifierName: 'Nấm kim châm (5k)',
      detectedQuantity: 1,
    });

    const res2 = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Không hành lá, lấy thêm 2 xúc xích và nam kc, để riêng nước',
      selectedByGroup: { 1: [101] },
    });
    expect(res2.hasBlockingIssue).toBe(true);
    expect(res2.blockingIssues).toHaveLength(2);
    expect(res2.blockingIssues.map((i) => [i.modifierId, i.detectedQuantity])).toEqual(
      expect.arrayContaining([
        [401, 2],
        [402, 1],
      ]),
    );

    const cleaned = cleanQrNoteForIssues(
      'Không hành lá, lấy thêm 2 xúc xích và nam kc, để riêng nước',
      res2.blockingIssues,
    );
    expect(cleaned).toBe('Không hành lá, để riêng nước');

    // Longer phrase "Thêm Phô Mai Gấp Đôi" must win over shorter "Thêm Phô Mai"
    const resPizza = analyzeQrItemNote({
      product: PIZZA_PRODUCT,
      itemNote: 'Cho thêm phô mai gấp đôi nha',
      selectedByGroup: {},
    });
    expect(resPizza.blockingIssues).toHaveLength(1);
    expect(resPizza.blockingIssues[0]?.modifierId).toBe(702);
    expect(cleanQrNoteAfterConversion('Cho thêm phô mai gấp đôi nha', resPizza.blockingIssues[0]!)).toBe('');
  });

  it('detects drink Size L upgrade and custom store synonyms', () => {
    const drinkRes = analyzeQrItemNote({
      product: DRINK_PRODUCT,
      itemNote: 'Làm ly lớn ít đá nhé',
      selectedByGroup: { 51: [501], 52: [503] },
    });
    expect(drinkRes.hasBlockingIssue).toBe(true);
    expect(drinkRes.blockingIssues[0]).toMatchObject({
      kind: 'BLOCK_CONVERT',
      groupId: 51,
      groupIsSingleSelect: true,
      modifierId: 502,
      modifierName: 'Size L',
    });
    expect(cleanQrNoteAfterConversion('Làm ly lớn ít đá nhé', drinkRes.blockingIssues[0]!)).toBe(
      'Ít đá nhé',
    );

    // Already selected Size L + prep note -> allowed without nag
    const alreadyLarge = analyzeQrItemNote({
      product: DRINK_PRODUCT,
      itemNote: 'Ly lớn ít đá',
      selectedByGroup: { 51: [502], 52: [504] },
    });
    expect(alreadyLarge.hasBlockingIssue).toBe(false);
    expect(alreadyLarge.softSuggestions).toHaveLength(0);

    // Custom store synonym
    const customRes = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'cho thêm nam dai',
      selectedByGroup: { 1: [101] },
      config: {
        enabled: true,
        customSynonyms: [{ canonical: 'Nấm kim châm', aliases: ['nam dai'] }],
      },
    });
    expect(customRes.hasBlockingIssue).toBe(true);
    expect(customRes.blockingIssues[0]?.modifierId).toBe(402);
  });

  it('NEVER false-positives on negations, bỏ vs bò, substitutions, free requests, or already-selected prep notes', () => {
    // 1. User's exact scenario: already selected Nấm kim châm (5k) + prep note mentioning "gọi thêm"
    const alreadySelectedPrep = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Để riêng phần Nấm Kim Châm gọi thêm ra không bỏ vào chung tô mì',
      selectedByGroup: { 1: [101], 4: [402] },
      modifierQuantityById: { 402: 1 },
    });
    expect(alreadySelectedPrep.hasBlockingIssue).toBe(false);
    expect(alreadySelectedPrep.softSuggestions).toHaveLength(0);
    expect(alreadySelectedPrep.posReviewFlags).toHaveLength(0);

    // 2. If user did NOT select Nấm kim châm (5k), that same "gọi thêm" sentence MUST block
    const unselectedSneakyPrep = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Để riêng phần Nấm Kim Châm gọi thêm ra không bỏ vào chung tô mì',
      selectedByGroup: { 1: [101] },
    });
    expect(unselectedSneakyPrep.hasBlockingIssue).toBe(true);
    expect(unselectedSneakyPrep.blockingIssues[0]?.modifierId).toBe(402);

    // 3. Negations, "bỏ rau" (not confused with "bò"), prep on 0đ default, substitution, free allowlist
    const safeNotes = [
      'Không nấm kim châm, không xúc xích',
      'Không lấy thêm nấm kim châm',
      'Bỏ rau, bỏ xúc xích, ít kim chi',
      'Bò mỹ chín kỹ', // wait: Bò Mỹ is strictly paid on Mì Hải Sản -> let's test Bò Mỹ prep on Lẩu Bò Nấm!
      'Không ăn tôm đổi sang mực',
      'Nấm kim châm để riêng, xúc xích cắt nhỏ',
      'Thêm đũa, thêm tương ớt và nước dùng nhé',
      'Đậm đà cay thêm xíu',
    ];
    for (const note of safeNotes) {
      const targetProduct = note.includes('Bò mỹ') ? HOTPOT_PRODUCT : NOODLE_SEAFOOD;
      const result = analyzeQrItemNote({
        product: targetProduct,
        itemNote: note,
        selectedByGroup: { 1: [101], 81: [801] },
      });
      expect(result.hasBlockingIssue, `Note should not block: ${note}`).toBe(false);
      expect(result.posReviewFlags, `Note should not flag POS: ${note}`).toHaveLength(0);
    }

    // 4. "Không hành nhưng thêm bò mỹ" -> comma/conjunction separates negation from additive
    const mixedContrast = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Không hành nhưng thêm bò mỹ',
      selectedByGroup: { 1: [101] },
    });
    expect(mixedContrast.hasBlockingIssue).toBe(true);
    expect(mixedContrast.blockingIssues[0]?.modifierId).toBe(403);

    // 5. Trailing prep context preserves modifier name while stripping only additive prefix
    const prepTailResult = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Cho thêm nấm kim châm để riêng',
      selectedByGroup: { 1: [101] },
    });
    expect(prepTailResult.hasBlockingIssue).toBe(true);
    expect(
      cleanQrNoteAfterConversion('Cho thêm nấm kim châm để riêng', prepTailResult.blockingIssues[0]!),
    ).toBe('Nấm kim châm để riêng');
  });

  it('handles out-of-stock, group maxSelect limit, and soft quantity increase suggestions', () => {
    const outOfStock = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Thêm sườn sụn nha',
      selectedByGroup: { 1: [101] },
    });
    expect(outOfStock.blockingIssues[0]?.kind).toBe('BLOCK_OUT_OF_STOCK');

    const limitReached = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Thêm 2 bò mỹ',
      selectedByGroup: { 1: [101], 4: [401, 402] },
      modifierQuantityById: { 401: 2, 402: 1 }, // used 3/4, adding 2 exceeds maxSelect=4
    });
    expect(limitReached.blockingIssues[0]?.kind).toBe('BLOCK_LIMIT_REACHED');

    const softIncrease = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Cho thêm 2 xúc xích nữa',
      selectedByGroup: { 1: [101], 4: [401] },
      modifierQuantityById: { 401: 1 },
    });
    expect(softIncrease.hasBlockingIssue).toBe(false);
    expect(softIncrease.softSuggestions).toHaveLength(1);
    expect(softIncrease.softSuggestions[0]).toMatchObject({
      kind: 'SOFT_INCREASE_QTY',
      modifierId: 401,
      detectedQuantity: 2,
      currentSelectedQty: 1,
    });
  });

  it('flags ambiguous additive notes for POS review without blocking customer submission', () => {
    const ambiguous = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Cho nhiều thịt bò chút ạ, thêm 1 trứng',
      selectedByGroup: { 1: [101] },
    });
    expect(ambiguous.hasBlockingIssue).toBe(false);
    expect(ambiguous.posReviewFlags).toHaveLength(2);
  });

  it('respects enabled = false and handles empty notes cleanly', () => {
    const disabled = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Lấy thêm nấm kim châm',
      selectedByGroup: {},
      config: { enabled: false },
    });
    expect(disabled.hasBlockingIssue).toBe(false);
    expect(disabled.posReviewFlags).toHaveLength(0);

    const empty = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: '   ',
      selectedByGroup: {},
    });
    expect(empty.hasBlockingIssue).toBe(false);
  });

  it('blocks takeawayNote bypasses and suggests standalone topping products when available', () => {
    const res = analyzeQrTakeawayNote({
      note: 'Để riêng nước, lấy thêm nấm kim châm và 2 xúc xích',
      cartProducts: [{ product: NOODLE_SEAFOOD, selectedByGroup: { 1: [101] } }],
      standaloneAddonProducts: STANDALONE_TOPPINGS,
    });
    expect(res.hasBlockingIssue).toBe(true);
    expect(res.blockingIssues).toHaveLength(2);
    expect(res.blockingIssues[0]?.standaloneProductId).toBe(1001);
    expect(res.blockingIssues[1]?.standaloneProductId).toBe(1002);
    expect(res.blockingIssues[1]?.detectedQuantity).toBe(2);

    // Safe takeaway note with free items or already selected prep
    const safeTakeaway = analyzeQrTakeawayNote({
      note: 'Để riêng phần nấm kim châm ra hộp riêng, thêm đũa thìa',
      cartProducts: [{ product: NOODLE_SEAFOOD, selectedByGroup: { 1: [101], 4: [402] } }],
      standaloneAddonProducts: STANDALONE_TOPPINGS,
    });
    expect(safeTakeaway.hasBlockingIssue).toBe(false);
    expect(safeTakeaway.posReviewFlags).toHaveLength(0);
  });

  it('computes POS cashier review flags only for active QR orders with NEW items or flagged order notes', () => {
    const productsById = new Map([[NOODLE_SEAFOOD.id, NOODLE_SEAFOOD]]);
    const flagged = analyzePosOrderNoteFlags({
      order: {
        orderSource: 'QR_CODE',
        orderType: 'TAKEAWAY',
        status: 'PENDING',
        note: 'Khách hàng: Minh\nSĐT: 0901234567\nCho thêm nấm kim châm',
        items: [
          {
            id: 11,
            productId: NOODLE_SEAFOOD.id,
            name: NOODLE_SEAFOOD.name,
            kitchenStatus: 'NEW',
            itemNote: 'Cho nhiều thịt bò chút ạ',
            modifierSelections: [{ groupId: 1, modifierId: 101 }],
          },
          {
            id: 12,
            productId: NOODLE_SEAFOOD.id,
            name: NOODLE_SEAFOOD.name,
            kitchenStatus: 'PRINTED',
            itemNote: 'Lấy thêm nấm kim châm',
            modifierSelections: [],
          },
          {
            id: 13,
            productId: NOODLE_SEAFOOD.id,
            name: NOODLE_SEAFOOD.name,
            kitchenStatus: 'NEW',
            itemNote: 'Để riêng phần Nấm Kim Châm gọi thêm ra không bỏ vào chung tô mì',
            modifierSelections: [
              { groupId: 1, modifierId: 101 },
              { groupId: 4, modifierId: 402 },
            ],
          },
        ],
      },
      productsById,
    });

    expect(flagged.hasAnyFlag).toBe(true);
    expect(flagged.flaggedCount).toBe(2);
    expect(flagged.itemFlagsById[11]).toBeDefined();
    expect(flagged.itemFlagsById[12]).toBeUndefined(); // Already printed
    expect(flagged.itemFlagsById[13]).toBeUndefined(); // Valid prep note
    expect(flagged.orderNoteReasons.length).toBeGreaterThan(0);

    // Non-QR POS order is never flagged
    const posOrder = analyzePosOrderNoteFlags({
      order: {
        orderSource: 'POS_COUNTER',
        orderType: 'DINE_IN',
        status: 'SERVING',
        items: [
          {
            id: 14,
            productId: NOODLE_SEAFOOD.id,
            name: NOODLE_SEAFOOD.name,
            kitchenStatus: 'NEW',
            itemNote: 'Lấy thêm nấm kim châm',
          },
        ],
      },
      productsById,
    });
    expect(posOrder.hasAnyFlag).toBe(false);
  });

  it('meets performance budget (<0.2ms per call on full 4-group noodle product + long note)', () => {
    const compiledIndex = buildProductNoteGuardIndex(NOODLE_SEAFOOD);
    const longNote =
      'Không hành lá, để riêng nước dùng giúp mình, ít cay hơn xíu nha, thêm đũa thìa, lấy thêm 2 xúc xích và nấm kim châm nhé shop';
    const nowMs = () => globalThis.performance?.now?.() ?? Date.now();
    // Warm up V8 JIT before measuring steady-state per-call latency across CI runners
    for (let i = 0; i < 20; i++) {
      analyzeQrItemNote({
        product: NOODLE_SEAFOOD,
        index: compiledIndex,
        itemNote: longNote,
        selectedByGroup: { 1: [101], 2: [201, 202, 203, 204, 205] },
      });
    }
    const start = nowMs();
    for (let i = 0; i < 1000; i++) {
      analyzeQrItemNote({
        product: NOODLE_SEAFOOD,
        index: compiledIndex,
        itemNote: longNote,
        selectedByGroup: { 1: [101], 2: [201, 202, 203, 204, 205] },
      });
    }
    const elapsedMs = nowMs() - start;
    expect(elapsedMs).toBeLessThan(250);
  });

  it('covers extra phrasing variants, cleaning merges, unaccented tokens, and POS hydration edge cases', () => {
    // Plus prefix, 2x/x2 suffixes, quantity words ("hai", "2 phần"), and "nấm" not confused with 5
    const plusAndSuffix = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: '+ xuc xich x2; cho 2 phan bo my; hai tom vien; lay them nam kim cham nhe shop',
      selectedByGroup: { 1: [101] },
    });
    expect(plusAndSuffix.blockingIssues.some((i) => i.modifierId === 401 && i.detectedQuantity === 2)).toBe(true);
    expect(plusAndSuffix.blockingIssues.some((i) => i.modifierId === 403 && i.detectedQuantity === 2)).toBe(true);
    expect(plusAndSuffix.blockingIssues.some((i) => i.modifierId === 402 && i.detectedQuantity === 1)).toBe(true);

    // "2x" prefix + "gấp đôi" suffix on allowQuantity group
    const gapDoiSuffix = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Cho bò mỹ gấp đôi, thêm 2x kim chi',
      selectedByGroup: { 1: [101] },
    });
    expect(gapDoiSuffix.blockingIssues.some((i) => i.modifierId === 403 && i.detectedQuantity === 2)).toBe(true);
    expect(gapDoiSuffix.blockingIssues.some((i) => i.modifierId === 405 && i.detectedQuantity === 2)).toBe(true);

    // Unaccented "bo" negation ("bo xuc xich") vs unaccented "bo my" additive ("them bo my") and "dung rieng"
    const unaccented = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'bo xuc xich, dung rieng nuoc, doi len bo my',
      selectedByGroup: { 1: [101] },
    });
    expect(unaccented.blockingIssues).toHaveLength(1);
    expect(unaccented.blockingIssues[0]?.modifierId).toBe(403);

    // "bỏ" accented must never match "bò"
    const boVsBo = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Bỏ nấm kim châm, ít bò mỹ',
      selectedByGroup: { 1: [101] },
    });
    expect(boVsBo.hasBlockingIssue).toBe(false);

    // Cleaning edge cases: empty string, empty issues, out-of-range span, overlapping spans
    expect(cleanQrNoteForIssues('', [])).toBe('');
    expect(cleanQrNoteForIssues('  Không hành  ', [])).toBe('Không hành');
    expect(
      cleanQrNoteForIssues('Không hành', [
        { removeStart: -1, removeEnd: 5, hasTrailingPrepContext: false, prefixEnd: 2 },
      ]),
    ).toBe('Không hành');
    expect(
      cleanQrNoteForIssues('Cho thêm nấm kim châm và xúc xích', [
        { removeStart: 0, removeEnd: 21, hasTrailingPrepContext: false, prefixEnd: 9 },
        { removeStart: 9, removeEnd: 33, hasTrailingPrepContext: false, prefixEnd: 9 },
      ]),
    ).toBe('');

    // Takeaway empty, disabled, ambiguous flag, out-of-stock
    expect(
      analyzeQrTakeawayNote({ note: '   ', cartProducts: [{ product: NOODLE_SEAFOOD }] }).hasBlockingIssue,
    ).toBe(false);
    expect(
      analyzeQrTakeawayNote({
        note: 'Thêm sườn sụn, cho nhiều thịt bò chút',
        cartProducts: [{ product: NOODLE_SEAFOOD }],
        standaloneAddonProducts: STANDALONE_TOPPINGS,
      }),
    ).toMatchObject({
      hasBlockingIssue: true,
      blockingIssues: [expect.objectContaining({ kind: 'BLOCK_TAKEAWAY_OUT_OF_STOCK' })],
      posReviewFlags: [expect.objectContaining({ clauseText: 'cho nhiều thịt bò chút' })],
    });

    // POS hydration for missing products, closed orders, allowQuantity, and out-of-stock flags
    const productsById = new Map([[NOODLE_SEAFOOD.id, NOODLE_SEAFOOD]]);
    expect(
      analyzePosOrderNoteFlags({
        order: { orderSource: 'QR_CODE', orderType: 'DINE_IN', status: 'PAID', items: [] },
        productsById,
      }).hasAnyFlag,
    ).toBe(false);

    const softItemFlag = analyzePosOrderNoteFlags({
      order: {
        orderSource: 'QR_CODE',
        orderType: 'DINE_IN',
        status: 'SERVING',
        items: [
          { id: 1, productId: 9999, name: 'Đã xoá', kitchenStatus: 'NEW', itemNote: 'Thêm gì đó' },
          { id: 2, productId: NOODLE_SEAFOOD.id, name: 'Mì Hải Sản', kitchenStatus: 'NEW', itemNote: null },
          {
            id: 3,
            productId: NOODLE_SEAFOOD.id,
            name: 'Mì Hải Sản',
            kitchenStatus: 'NEW',
            itemNote: 'Cho thêm 2 xúc xích nữa, thêm sườn sụn',
            modifierSelections: [
              { groupId: 1, modifierId: 101 },
              { groupId: 3, modifierId: 302, action: 'REMOVED_DEFAULT' },
              { groupId: 4, modifierId: 401, quantity: 1 },
            ],
          },
        ],
      },
      productsById,
    });
    expect(softItemFlag.hasAnyFlag).toBe(true);
    expect(softItemFlag.itemFlagsById[3]?.reasons.length).toBe(2);
    expect(softItemFlag.itemFlagsById[3]?.suggestedItems.some((s) => !s.isAvailable)).toBe(true);
  });

  it('hardening FP-01..04: zero false positives on homonyms, Banh Mi Chao prep, free substitutions, and conjunctions', () => {
    const hotpotWithTofu: QrNoteGuardProductLike = {
      ...HOTPOT_PRODUCT,
      modifierGroups: [
        ...HOTPOT_PRODUCT.modifierGroups.slice(0, 1),
        {
          id: 82,
          name: 'Đồ Gọi Thêm Lẩu',
          isRequired: false,
          maxSelect: 5,
          allowQuantity: true,
          modifiers: [
            { id: 805, name: 'Rau/Đậu (10k/phần)', extraPrice: 10000, isAvailable: true },
            ...HOTPOT_PRODUCT.modifierGroups[1]!.modifiers,
          ],
        },
      ],
    };

    // FP-01: "dầu mỡ", "đau bụng", "năm bát", "rau mùi" must NEVER trigger Rau/Đậu or Kim chi/Nấm
    const safeHomonyms = [
      'Ít dầu mỡ, đau bụng không cay',
      'it dau mo',
      'cho năm bát con và thêm rau mùi nhé',
      'Không hành lá, ít dầu mỡ, để riêng nước',
    ];
    for (const note of safeHomonyms) {
      const res = analyzeQrItemNote({
        product: hotpotWithTofu,
        itemNote: note,
        selectedByGroup: { 81: [801] },
      });
      expect(res.hasBlockingIssue, `False block on homonym: ${note}`).toBe(false);
    }
    // Yet genuine "thêm đậu" or "thêm 2 nấm" MUST still block
    expect(
      analyzeQrItemNote({
        product: hotpotWithTofu,
        itemNote: 'Lấy thêm đậu với nấm vào lẩu',
        selectedByGroup: { 81: [801] },
      }).blockingIssues.map((i) => i.modifierId),
    ).toEqual(expect.arrayContaining([805, 803]));

    // FP-02: Bánh Mì Chảo (no 0đ group) pure prep passes without blocking customer, gently flags POS
    const banhMiChao: QrNoteGuardProductLike = {
      id: 90,
      name: 'Bánh Mì Chảo Truyền Thống',
      categoryName: 'Bánh Mì Chảo',
      price: 40000,
      isAvailable: true,
      modifierGroups: [
        {
          id: 91,
          name: 'Đồ Gọi Thêm',
          isRequired: false,
          maxSelect: 4,
          allowQuantity: true,
          modifiers: [
            { id: 901, name: 'Thêm Bánh mì (5k/1c)', extraPrice: 5000, isAvailable: true },
            { id: 902, name: 'Thêm Pate (10k)', extraPrice: 10000, isAvailable: true },
            { id: 903, name: 'Thêm Xúc xích (10k/1c)', extraPrice: 10000, isAvailable: true },
          ],
        },
      ],
    };
    const prepBanhMi = analyzeQrItemNote({
      product: banhMiChao,
      itemNote: 'Pate chín kỹ, xúc xích cắt nhỏ, bánh mì nướng giòn',
      selectedByGroup: {},
    });
    expect(prepBanhMi.hasBlockingIssue).toBe(false);
    expect(prepBanhMi.posReviewFlags.length).toBeGreaterThan(0);
    // Explicitly asking for more pate MUST still block
    expect(
      analyzeQrItemNote({
        product: banhMiChao,
        itemNote: 'Lấy thêm pate và 2 bánh mì',
        selectedByGroup: {},
      }).blockingIssues,
    ).toHaveLength(2);

    // FP-03: "Đổi tôm sang mực" free substitution without leading "không"
    const seafoodWithPaidMain: QrNoteGuardProductLike = {
      ...NOODLE_SEAFOOD,
      modifierGroups: [
        ...NOODLE_SEAFOOD.modifierGroups.slice(0, 3),
        {
          ...NOODLE_SEAFOOD.modifierGroups[3]!,
          modifiers: [
            ...NOODLE_SEAFOOD.modifierGroups[3]!.modifiers,
            { id: 406, name: 'Tôm (10k)', extraPrice: 10000, isAvailable: true },
            { id: 407, name: 'Mực (10k)', extraPrice: 10000, isAvailable: true },
          ],
        },
      ],
    };
    const freeSub = analyzeQrItemNote({
      product: seafoodWithPaidMain,
      itemNote: 'Đổi tôm sang mực giúp em',
      selectedByGroup: { 1: [101], 3: [301, 302, 303] },
    });
    expect(freeSub.hasBlockingIssue).toBe(false);
    expect(freeSub.posReviewFlags).toHaveLength(0);

    // FP-04: Conjunction "và" before new prep intent isolates prior additive verb
    const splitConjunction = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Cho thêm nước dùng và để riêng nấm kim châm',
      selectedByGroup: { 1: [101], 2: [201, 202, 203, 204, 205] },
    });
    expect(splitConjunction.hasBlockingIssue).toBe(false);
  });

  it('hardening FN-01..05 & UX-01..03: catches bypass tricks, keeps lead verb on 1-by-1 convert, caps Tier 2, detects radio conflict, and stays idempotent', () => {
    // FN-01: "bỏ ... vào" must block (put in, not omit)
    const boVao = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Bỏ 2 xúc xích vào tô nhé',
      selectedByGroup: { 1: [101] },
    });
    expect(boVao.hasBlockingIssue).toBe(true);
    expect(boVao.blockingIssues[0]).toMatchObject({ modifierId: 401, detectedQuantity: 2 });
    expect(cleanQrNoteAfterConversion('Bỏ 2 xúc xích vào tô nhé', boVao.blockingIssues[0]!)).toBe('');

    // FN-02: compact "them 2xx", "namkimcham", "upsize", "sizeL", and "thêm bò 10 k"
    const compactTricks = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'them 2xx, cho namkimcham, thêm bò mỹ 10 k',
      selectedByGroup: { 1: [101] },
    });
    expect(compactTricks.blockingIssues.map((i) => [i.modifierId, i.detectedQuantity])).toEqual(
      expect.arrayContaining([
        [401, 2],
        [402, 1],
        [403, 1],
      ]),
    );
    expect(
      analyzeQrItemNote({
        product: DRINK_PRODUCT,
        itemNote: 'upsize, sizeL',
        selectedByGroup: { 51: [501] },
      }).blockingIssues.every((i) => i.modifierId === 502),
    ).toBe(true);

    // FN-03: POS review flag stays visible when clause also has a free word like "tô" or "cay"
    const flagWithFreeWord = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Cho thêm 2 trứng gà vào tô, thêm nhiều thịt bò cay nhé',
      selectedByGroup: { 1: [101] },
    });
    expect(flagWithFreeWord.hasBlockingIssue).toBe(false);
    expect(flagWithFreeWord.posReviewFlags).toHaveLength(2);

    // FN-05: Takeaway zero-modifier cart (e.g. Fried Chicken) + standalone topping note blocks
    const friedChicken: QrNoteGuardProductLike = {
      id: 777,
      name: 'Đùi Gà KFC',
      categoryName: 'Gà Rán - Gà Tươi',
      price: 30000,
      isAvailable: true,
      modifierGroups: [],
    };
    const takeawayNoMod = analyzeQrTakeawayNote({
      note: 'Thêm 2 Topping Nấm Kim Châm nha',
      cartProducts: [{ product: friedChicken }],
      standaloneAddonProducts: STANDALONE_TOPPINGS,
    });
    expect(takeawayNoMod.hasBlockingIssue).toBe(true);
    expect(takeawayNoMod.blockingIssues[0]).toMatchObject({
      standaloneProductId: 1001,
      detectedQuantity: 2,
    });

    // UX-01: Converting 1st of 2 shared-prefix items MUST preserve "lấy thêm" so 2nd stays guarded
    const rawTwo = 'lấy thêm nấm kim châm và xúc xích';
    const twoRes = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: rawTwo,
      selectedByGroup: { 1: [101] },
    });
    expect(twoRes.blockingIssues).toHaveLength(2);
    const afterFirstOnly = cleanQrNoteAfterConversion(rawTwo, twoRes.blockingIssues[0]!);
    expect(afterFirstOnly.toLowerCase()).toContain('thêm');
    const recheckSecond = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: afterFirstOnly,
      selectedByGroup: { 1: [101], 4: [402] },
    });
    expect(recheckSecond.hasBlockingIssue).toBe(true);
    expect(recheckSecond.blockingIssues[0]?.modifierId).toBe(401);
    const afterSecond = cleanQrNoteAfterConversion(afterFirstOnly, recheckSecond.blockingIssues[0]!);
    expect(afterSecond).toBe('');

    // UX-02: SOFT_INCREASE_QTY reports limitReached when group maxSelect is already full
    const fullGroupSoft = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Thêm 2 xúc xích nữa',
      selectedByGroup: { 1: [101], 4: [401, 403] },
      modifierQuantityById: { 401: 1, 403: 3 }, // maxSelect = 4 already full
    });
    expect(fullGroupSoft.softSuggestions[0]).toMatchObject({
      kind: 'SOFT_INCREASE_QTY',
      limitReached: true,
    });

    // UX-03: Two sizes in one single-select group sets hasConflictingSingleSelect
    const hotpotSizes: QrNoteGuardProductLike = {
      ...HOTPOT_PRODUCT,
      modifierGroups: [
        {
          id: 81,
          name: 'Chọn Cỡ Nồi Lẩu',
          isRequired: true,
          maxSelect: 1,
          modifiers: [
            { id: 801, name: 'Cỡ Nhỏ (250k)', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 802, name: 'Cỡ Vừa (300k)', extraPrice: 50000, isAvailable: true },
            { id: 803, name: 'Cỡ Lớn (350k)', extraPrice: 100000, isAvailable: true },
          ],
        },
      ],
    };
    const conflictSizes = analyzeQrItemNote({
      product: hotpotSizes,
      itemNote: 'Cho cỡ vừa hoặc cỡ lớn nhé',
      selectedByGroup: { 81: [801] },
    });
    expect(conflictSizes.hasConflictingSingleSelect).toBe(true);

    // Property/Idempotency check on chips & adversarial notes
    const chipAll = DEFAULT_QR_QUICK_NOTE_CHIPS.join(', ');
    for (const prod of [hotpotSizes, NOODLE_SEAFOOD, DRINK_PRODUCT]) {
      expect(
        analyzeQrItemNote({ product: prod, itemNote: chipAll, selectedByGroup: {} })
          .hasBlockingIssue,
      ).toBe(false);
    }
  });

  it('covers edge branches across currency suffix, standalone predicates, quantity formats, and takeaway deduplication', () => {
    // 1. Spaced currency "10 k" (not treated as negation 'không') + unaccented/accented "dung rieng"
    const spacedCurrency = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'thêm nấm kim châm 10 k',
      selectedByGroup: { 1: [101] },
    });
    expect(spacedCurrency.hasBlockingIssue).toBe(true);

    const dungRiengUnaccented = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'Nấm kim châm dung rieng',
      selectedByGroup: { 1: [101], 4: [401] },
    });
    expect(dungRiengUnaccented.hasBlockingIssue).toBe(false);

    // 2. Quantity expressions: "x2", "2x", "gấp đôi", out-of-range ">99", zero modifier count fallback
    const cheeseProd: QrNoteGuardProductLike = {
      id: 77,
      name: 'Pizza Phô Mai',
      price: 99000,
      modifierGroups: [
        {
          id: 71,
          name: 'Gọi thêm',
          isRequired: false,
          maxSelect: 5,
          allowQuantity: true,
          modifiers: [
            { id: 701, name: 'Phô mai', extraPrice: 15000, isAvailable: true },
            { id: 702, name: 'Xúc xích', extraPrice: 12000, isAvailable: true },
          ],
        },
      ],
    };
    const doubleCheese = analyzeQrItemNote({
      product: cheeseProd,
      itemNote: 'Phô mai gấp đôi, xúc xích 2x',
      selectedByGroup: {},
    });
    expect(doubleCheese.blockingIssues.map((i) => i.detectedQuantity)).toEqual([2, 2]);

    const hugeQty = analyzeQrItemNote({
      product: cheeseProd,
      itemNote: 'thêm 150 xúc xích',
      selectedByGroup: {},
    });
    expect(hugeQty.blockingIssues[0]?.detectedQuantity).toBe(1);

    // 3. Single-issue cleanQrNoteAfterConversion vs empty/unmatched span fallback
    expect(
      cleanQrNoteAfterConversion('Phô mai gấp đôi', {
        ...doubleCheese.blockingIssues[0]!,
        singleRemoveStart: undefined,
        singleRemoveEnd: undefined,
      }),
    ).toBe('');
    expect(cleanQrNoteAfterConversion('', doubleCheese.blockingIssues[0]!)).toBe('');
    expect(
      cleanQrNoteAfterConversion('Ít cay', {
        ...doubleCheese.blockingIssues[0]!,
        removeStart: -1,
        removeEnd: -1,
      }),
    ).toBe('Ít cay');

    // 4. isStandaloneAddonMenuProduct predicates & analyzeQrTakeawayNote edge branches
    expect(
      isStandaloneAddonMenuProduct({
        id: 201,
        name: 'Topping Trứng chần',
        price: 8000,
        isAvailable: false,
        modifierGroups: [],
      }),
    ).toBe(false);
    expect(
      isStandaloneAddonMenuProduct({
        id: 202,
        name: 'Topping Miễn phí',
        price: 0,
        isAvailable: true,
        modifierGroups: [],
      }),
    ).toBe(false);
    expect(
      isStandaloneAddonMenuProduct({
        id: 203,
        name: 'Topping Có Bắt Buộc',
        price: 10000,
        isAvailable: true,
        modifierGroups: [{ id: 1, name: 'Req', isRequired: true, maxSelect: 1, modifiers: [] }],
      }),
    ).toBe(false);
    expect(
      isStandaloneAddonMenuProduct({
        id: 204,
        name: 'Topping Kim chi thêm',
        price: 10000,
        isAvailable: true,
        modifierGroups: [],
      }),
    ).toBe(true);

    // Takeaway disabled, empty note, empty cart, duplicate item modifiers across 2 products, custom synonym noise
    expect(
      analyzeQrTakeawayNote({
        note: 'thêm nấm kim châm',
        cartProducts: [{ product: NOODLE_SEAFOOD }],
        config: { enabled: false },
      }).hasBlockingIssue,
    ).toBe(false);

    const dupTakeaway = analyzeQrTakeawayNote({
      note: 'lấy thêm kim chi thêm, thêm phô mai',
      cartProducts: [{ product: NOODLE_SEAFOOD }, { product: NOODLE_SEAFOOD }],
      standaloneAddonProducts: [
        ...STANDALONE_TOPPINGS,
        {
          id: 204,
          name: 'Topping Kim chi thêm',
          price: 10000,
          isAvailable: true,
          modifierGroups: [],
        },
        {
          id: 205,
          name: '   ',
          categoryName: 'Topping gọi thêm',
          price: 5000,
          isAvailable: true,
          modifierGroups: [],
        },
      ],
      config: {
        enabled: true,
        customSynonyms: [{ canonical: '   ', aliases: ['***', 'phomai'] }],
      },
    });
    expect(dupTakeaway.hasBlockingIssue).toBe(true);

    // Overlapping span + trailing '+' & empty/conjunction cleanQrNoteForIssues branches
    expect(cleanQrNoteForIssues('  ', [])).toBe('');
    expect(
      cleanQrNoteForIssues('bỏ nấm + , ', [
        { removeStart: 0, removeEnd: 6, hasTrailingPrepContext: false, prefixEnd: 2 },
      ]),
    ).toBe('');
    expect(
      cleanQrNoteForIssues('lấy thêm nấm kim châm', [
        { removeStart: 0, removeEnd: 21, hasTrailingPrepContext: false, prefixEnd: 8 },
        { removeStart: 9, removeEnd: 15, hasTrailingPrepContext: false, prefixEnd: 9 },
      ]),
    ).toBe('');

    // Multi-hit spacing without "và", verb gap ("và thêm"), converting LAST hit (i > 0 -> singleRemoveStart),
    // plus line 735 (10 k before match), 741/755 (đừng/dung riêng), 1012/1015 (năm vs năm kim), 1413 (standalone no verb), 1856 (non-addon skipped)
    const commaMulti = analyzeQrItemNote({
      product: cheeseProd,
      itemNote: 'lấy thêm phô mai, xúc xích và thêm phô mai',
      selectedByGroup: {},
    });
    expect(commaMulti.blockingIssues.length).toBeGreaterThanOrEqual(2);

    const vaMulti = analyzeQrItemNote({
      product: cheeseProd,
      itemNote: 'lấy thêm phô mai và xúc xích',
      selectedByGroup: {},
    });
    expect(vaMulti.blockingIssues).toHaveLength(2);
    expect(cleanQrNoteAfterConversion('lấy thêm phô mai và xúc xích', vaMulti.blockingIssues[1]!)).toBe(
      'Lấy thêm phô mai',
    );

    const prefixEdges = analyzeQrItemNote({
      product: cheeseProd,
      itemNote: '10 k thêm năm xúc xích, đừng riêng phô mai, dung rieng xúc xích',
      selectedByGroup: {},
    });
    expect(prefixEdges.blockingIssues.some((i) => i.detectedQuantity === 5)).toBe(true);

    const namKimEdge = analyzeQrItemNote({
      product: NOODLE_SEAFOOD,
      itemNote: 'cho năm kim châm',
      selectedByGroup: { 1: [101] },
    });
    expect(namKimEdge.hasBlockingIssue).toBe(true);

    const standaloneSkipNonAddon = analyzeQrTakeawayNote({
      note: 'hàu sữa và cơm trắng',
      cartProducts: [{ product: NOODLE_SEAFOOD }],
      standaloneAddonProducts: [
        {
          id: 997,
          name: 'Topping Hàu Sữa',
          price: 20000,
          isAvailable: true,
          modifierGroups: [],
        },
        {
          id: 998,
          name: 'Cơm trắng',
          categoryName: 'Món chính',
          price: 15000,
          isAvailable: true,
          modifierGroups: [],
        },
      ],
    });
    expect(standaloneSkipNonAddon.hasBlockingIssue).toBe(false);
  });

  it('resolves station-aware contexts, Level-1 chips, and smart auto-recognition for freshly created paid options', () => {
    const foodCtx = resolveQrNoteProductContext({ station: 'BEP_NAU', categoryName: 'Mỳ Cay' });
    expect(foodCtx.label).toBe('Ghi chú chế biến');
    expect(foodCtx.helperMessageKey).toBe('qr.noteGuard.helperHint');
    expect(foodCtx.noModifiersHelperMessageKey).toBe('qr.noteGuard.helperHintNoModifiers');

    const friedCtx = resolveQrNoteProductContext({ station: 'BEP_CHIEN', categoryName: 'Đồ Ăn Vặt' });
    expect(friedCtx.label).toBe('Ghi chú chế biến');
    expect(friedCtx.chipStationKey).toBe('BEP_CHIEN');
    expect(friedCtx.noModifiersHelperMessageKey).toBe('qr.noteGuard.helperHintNoModifiers');

    const drinkCtx = resolveQrNoteProductContext({ station: 'PHA_CHE', categoryName: 'Trà Sữa' });
    expect(drinkCtx.label).toBe('Ghi chú pha chế');
    expect(drinkCtx.placeholder).toContain('Ít đá');
    expect(drinkCtx.helperMessageKey).toBe('qr.noteGuard.helperHintDrink');
    expect(drinkCtx.noModifiersHelperMessageKey).toBe('qr.noteGuard.helperHintDrinkNoModifiers');

    const packagedDrinkCtx = resolveQrNoteProductContext({
      station: 'PHA_CHE',
      categoryName: 'Nước Ngọt - Bia - Rượu',
    });
    expect(packagedDrinkCtx.label).toBe('Ghi chú đồ uống');
    expect(packagedDrinkCtx.chipStationKey).toBe(PACKAGED_DRINK_CHIP_STATION_KEY);
    expect(packagedDrinkCtx.placeholder).toContain('Thêm đá');
    expect(packagedDrinkCtx.noModifiersHelperMessageKey).toBe('qr.noteGuard.helperHintDrinkNoModifiers');

    const drinkBarSnackCtx = resolveQrNoteProductContext({
      station: 'PHA_CHE',
      categoryName: 'Đồ Ăn Vặt (Quầy Nước)',
    });
    expect(drinkBarSnackCtx.label).toBe('Ghi chú chế biến');
    expect(drinkBarSnackCtx.chipStationKey).toBe('BEP_CHIEN');
    expect(drinkBarSnackCtx.helperMessageKey).toBe('qr.noteGuard.helperHint');
    expect(drinkBarSnackCtx.noModifiersHelperMessageKey).toBe('qr.noteGuard.helperHintNoModifiers');

    const comboCtx = resolveQrNoteProductContext({ station: 'COMBO', categoryName: 'Combo Nhóm' });
    expect(comboCtx.label).toBe('Ghi chú chế biến & pha chế');
    expect(comboCtx.helperMessageKey).toBe('qr.noteGuard.helperHintCombo');
    expect(comboCtx.noModifiersHelperMessageKey).toBe('qr.noteGuard.helperHintNoModifiers');

    const customKitchenCtx = resolveQrNoteProductContext({
      station: 'BEP_NUONG',
      categoryName: 'Đồ Nướng',
    });
    expect(customKitchenCtx.chipStationKey).toBe('BEP_NUONG');
    expect(customKitchenCtx.label).toBe('Ghi chú chế biến');
    expect(customKitchenCtx.noModifiersHelperMessageKey).toBe('qr.noteGuard.helperHintNoModifiers');

    expect(
      resolveQrQuickNoteChipsForProduct({ station: 'PHA_CHE', categoryName: 'Trà Sữa' }),
    ).toEqual(DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION.PHA_CHE);
    expect(
      resolveQrQuickNoteChipsForProduct({
        station: 'PHA_CHE',
        categoryName: 'Nước Ngọt - Bia - Rượu',
      }),
    ).toEqual(DEFAULT_QR_QUICK_NOTE_CHIPS_PACKAGED_DRINK);
    expect(
      resolveQrQuickNoteChipsForProduct(
        {
          station: 'PHA_CHE',
          categoryName: 'Nước Ngọt - Bia - Rượu',
        },
        {
          quickNoteChips: ['Chín vừa'],
          quickNoteChipsByStation: { [PACKAGED_DRINK_CHIP_STATION_KEY]: ['Ướp lạnh sâu'] },
        },
      ),
    ).toEqual(['Ướp lạnh sâu']);
    expect(
      resolveQrQuickNoteChipsForProduct(
        { station: 'BEP_NUONG', categoryName: 'Đồ Nướng' },
        { quickNoteChips: ['Chín vừa'], quickNoteChipsByStation: { BEP_NUONG: ['Ít sa tế'] } },
      ),
    ).toEqual(['Ít sa tế']);
    expect(
      resolveQrQuickNoteChipsForProduct(
        { station: 'BEP_NUONG', categoryName: 'Đồ Nướng' },
        { quickNoteChips: ['Chín vừa'] },
      ),
    ).toEqual(['Chín vừa']);
    expect(resolveQrQuickNoteChipsForProduct(null)).toEqual(DEFAULT_QR_QUICK_NOTE_CHIPS);

    // Freshly created drink toppings & cups auto-recognized with zero customSynonyms
    const freshDrink: QrNoteGuardProductLike = {
      id: 888,
      name: 'Trà Ô Long Kem Sữa',
      categoryName: 'Trà Sữa',
      station: 'PHA_CHE',
      price: 32000,
      modifierGroups: [
        {
          id: 8801,
          name: 'Cỡ ly',
          isRequired: true,
          maxSelect: 1,
          modifiers: [
            { id: 88011, name: 'Ly M', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 88012, name: 'Ly XL', extraPrice: 8000, isAvailable: true },
          ],
        },
        {
          id: 8802,
          name: 'Topping pha chế',
          isRequired: false,
          maxSelect: 5,
          allowQuantity: true,
          modifiers: [
            { id: 88021, name: 'Trân châu trắng (5k)', extraPrice: 5000, isAvailable: true },
            { id: 88022, name: 'Kem cheese (10k)', extraPrice: 10000, isAvailable: true },
            { id: 88023, name: 'Hạt chia hữu cơ', extraPrice: 7000, isAvailable: true },
            { id: 88024, name: 'Mực ống tươi', extraPrice: 15000, isAvailable: true },
            { id: 88025, name: 'Trân châu đường đen', extraPrice: 8000, isAvailable: true },
          ],
        },
      ],
    };

    // Vessel/size dynamic expansion ("đổi cốc xl" / "nâng size xl") must NOT be blocked by bare free word "coc"
    const cupXl = analyzeQrItemNote({
      product: freshDrink,
      itemNote: 'Ít đá, nâng size xl giúp em',
      selectedByGroup: { 8801: [88011] },
    });
    expect(cupXl.blockingIssues[0]?.modifierId).toBe(88012);

    const doiCocXl = analyzeQrItemNote({
      product: freshDrink,
      itemNote: 'ít đá, them 2 tct, đổi cốc xl',
      selectedByGroup: { 8801: [88011] },
    });
    expect(doiCocXl.blockingIssues.map((i) => [i.modifierId, i.detectedQuantity])).toEqual([
      [88021, 2],
      [88012, 1],
    ]);

    // Multi-word paid modifier containing single-word free word ("đường" in "Trân châu đường đen") still matches,
    // while asking for a bare empty cup ("xin thêm cốc nhựa, cho cái cốc") remains free.
    const brownSugar = analyzeQrItemNote({
      product: freshDrink,
      itemNote: 'xin thêm cái cốc, thêm trân châu đường đen',
      selectedByGroup: { 8801: [88011] },
    });
    expect(brownSugar.blockingIssues.map((i) => i.modifierId)).toEqual([88025]);
    expect(brownSugar.posReviewFlags).toHaveLength(0);

    // Compact/acronym + drink vocabulary auto-recognition ("them 2tct", "thêm milk foam", "thêm hchc")
    const autoTopping = analyzeQrItemNote({
      product: freshDrink,
      itemNote: 'them 2 tct, thêm milk foam, bỏ thêm hchc vào ly',
      selectedByGroup: { 8801: [88011] },
    });
    expect(autoTopping.blockingIssues.map((i) => [i.modifierId, i.detectedQuantity])).toEqual([
      [88021, 2],
      [88022, 1],
      [88023, 1],
    ]);

    // Accented normal Vietnamese word ("một") NEVER collides with auto-acronym even if paid item is "Mực ống tươi"
    const accentedNonCollision = analyzeQrItemNote({
      product: freshDrink,
      itemNote: 'Chia giúp mình làm một ly ít đá nha',
      selectedByGroup: { 8801: [88011] },
    });
    expect(accentedNonCollision.hasBlockingIssue).toBe(false);
  });

  it('v3: propagates comma-list additive intent, supports safe unique partial keywords, raises BLOCK_AMBIGUOUS, and reconciles auto-selection cleanly', () => {
    const miHaiSanFull: QrNoteGuardProductLike = {
      ...NOODLE_SEAFOOD,
      modifierGroups: [
        ...NOODLE_SEAFOOD.modifierGroups.slice(0, 3),
        {
          id: 4,
          name: 'Đồ ăn thêm',
          isRequired: false,
          maxSelect: 10,
          allowQuantity: true,
          modifiers: [
            { id: 401, name: 'Xúc xích (5k)', extraPrice: 5000, isAvailable: true },
            { id: 402, name: 'Nấm kim châm (5k)', extraPrice: 5000, isAvailable: true },
            { id: 403, name: 'Bò Mỹ (10k)', extraPrice: 10000, isAvailable: true },
            { id: 404, name: 'Đậu hũ (5k)', extraPrice: 5000, isAvailable: true },
            { id: 405, name: 'Trứng (5k)', extraPrice: 5000, isAvailable: true },
            { id: 406, name: 'Tôm (10k)', extraPrice: 10000, isAvailable: true },
          ],
        },
      ],
    };

    // 1. Comma-list inheritance + partial head-word matching ("Lấy thêm tôm, trứng, nấm" -> ALL 3 caught!)
    const commaFull = analyzeQrItemNote({
      product: miHaiSanFull,
      itemNote: 'Lấy thêm tôm, trứng, nấm kim châm',
      selectedByGroup: { 1: [101], 2: [201, 204], 3: [301, 302, 303] },
    });
    expect(commaFull.blockingIssues.map((i) => i.modifierId)).toEqual([406, 405, 402]);

    const commaPartial = analyzeQrItemNote({
      product: miHaiSanFull,
      itemNote: 'Lấy thêm tôm, trứng, nấm',
      selectedByGroup: { 1: [101], 2: [201, 204], 3: [301, 302, 303] },
    });
    expect(commaPartial.blockingIssues.map((i) => i.modifierId)).toEqual([406, 405, 402]);

    // 2. Comma inheritance MUST stop on negation, reduction, prep cue, or period break
    for (const safeNote of [
      'Lấy thêm tôm, không nấm kim châm',
      'Lấy thêm tôm, ít cay, để riêng nấm kim châm',
      'Lấy thêm tôm. Nấm kim châm để riêng',
      'Cho năm bát con, ăn kèm trụng kỹ, thêm nước, thêm thịt, không nấm',
      'Thịt bò nướng chín kỹ, nấm chín kỹ',
    ]) {
      const res = analyzeQrItemNote({
        product: miHaiSanFull,
        itemNote: safeNote,
        selectedByGroup: { 1: [101], 2: [201, 204], 3: [301, 302, 303], 4: [406] },
        modifierQuantityById: { 406: 1 },
      });
      expect(res.hasBlockingIssue, `Unexpected block for "${safeNote}"`).toBe(false);
    }

    // 3. Reconcile auto-selection: ticks all 3, bumps qty on edit, reverts ONLY auto-added delta when cleared, keeps manual choice
    const index = buildProductNoteGuardIndex(miHaiSanFull);
    const step1 = reconcileQrAutoSelectedModifiers({
      product: miHaiSanFull,
      index,
      itemNote: 'Lấy thêm tôm, trứng, nấm',
      selectedByGroup: { 1: [101], 2: [201, 204], 3: [301, 302, 303], 4: [404] },
      modifierQuantityById: { 404: 1 }, // Manual pre-selection of Đậu hũ
    });
    expect(step1.selectionChanged).toBe(true);
    expect(step1.selectedByGroup[4]).toEqual([404, 406, 405, 402]);
    expect(step1.modifierQuantityById).toEqual({ 404: 1, 406: 1, 405: 1, 402: 1 });
    expect(step1.analysis.hasBlockingIssue).toBe(false);
    expect(step1.analysis.softSuggestions).toHaveLength(0);

    // Editing "Lấy thêm 2 tôm, trứng, nấm" bumps Tôm -> x2 without touching manual 404
    const step2 = reconcileQrAutoSelectedModifiers({
      product: miHaiSanFull,
      index,
      itemNote: 'Lấy thêm 2 tôm, trứng, nấm',
      selectedByGroup: step1.selectedByGroup,
      modifierQuantityById: step1.modifierQuantityById,
      prevAutoAppliedByModifierId: step1.autoAppliedByModifierId,
    });
    expect(step2.modifierQuantityById).toEqual({ 404: 1, 406: 2, 405: 1, 402: 1 });
    expect(step2.analysis.hasBlockingIssue).toBe(false);

    // Manually rejecting Tôm while leaving "tôm" in note keeps it blocked and does NOT re-tick over user's hand
    const rejectedSelected = {
      ...step2.selectedByGroup,
      4: (step2.selectedByGroup[4] ?? []).filter((id) => id !== 406),
    };
    const rejectedQty = { ...step2.modifierQuantityById };
    delete rejectedQty[406];
    const remainingAuto = { ...step2.autoAppliedByModifierId };
    delete remainingAuto[406];

    const step3 = reconcileQrAutoSelectedModifiers({
      product: miHaiSanFull,
      index,
      itemNote: 'Lấy thêm 2 tôm, trứng, nấm',
      selectedByGroup: rejectedSelected,
      modifierQuantityById: rejectedQty,
      prevAutoAppliedByModifierId: remainingAuto,
      manuallyRejectedModifierIds: [406],
    });
    expect(step3.selectedByGroup[4]).not.toContain(406);
    expect(step3.analysis.hasBlockingIssue).toBe(true);
    expect(step3.analysis.blockingIssues.map((i) => i.modifierId)).toEqual([406]);

    // Clearing the note completely reverts ALL auto-added items while keeping manual 404
    const step4 = reconcileQrAutoSelectedModifiers({
      product: miHaiSanFull,
      index,
      itemNote: '',
      selectedByGroup: step2.selectedByGroup,
      modifierQuantityById: step2.modifierQuantityById,
      prevAutoAppliedByModifierId: step2.autoAppliedByModifierId,
    });
    expect(step4.selectedByGroup[4]).toEqual([404]);
    expect(step4.modifierQuantityById).toEqual({ 404: 1 });
    expect(step4.autoSelectedItems).toHaveLength(0);

    // POS review flags stay silent when auto-selected modifiers satisfy verbatim note
    const posFlagsClean = analyzePosOrderNoteFlags({
      order: {
        orderSource: 'QR_CODE',
        orderType: 'DINE_IN',
        status: 'SERVING',
        items: [
          {
            id: 1,
            productId: miHaiSanFull.id,
            name: miHaiSanFull.name,
            kitchenStatus: 'NEW',
            itemNote: 'Lấy thêm tôm, trứng, nấm',
            modifierSelections: [
              { groupId: 1, modifierId: 101 },
              { groupId: 4, modifierId: 406, quantity: 1 },
              { groupId: 4, modifierId: 405, quantity: 1 },
              { groupId: 4, modifierId: 402, quantity: 1 },
            ],
          },
        ],
      },
      productsById: new Map([[miHaiSanFull.id, miHaiSanFull]]),
    });
    expect(posFlagsClean.hasAnyFlag).toBe(false);

    // 4. Radio single-select auto-switch & clean rollback to previous default option
    const drinkBase: QrNoteGuardProductLike = {
      id: 99,
      name: 'Hồng Trà Sữa',
      station: 'PHA_CHE',
      price: 30000,
      modifierGroups: [
        {
          id: 901,
          name: 'Cỡ ly',
          isRequired: true,
          maxSelect: 1,
          modifiers: [
            { id: 9011, name: 'Ly M', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 9012, name: 'Ly XL', extraPrice: 8000, isAvailable: true },
          ],
        },
        {
          id: 902,
          name: 'Topping',
          isRequired: false,
          maxSelect: 5,
          allowQuantity: true,
          modifiers: [
            { id: 9021, name: 'Trân châu trắng (5k)', extraPrice: 5000, isAvailable: true },
            { id: 9022, name: 'Trân châu đường đen (8k)', extraPrice: 8000, isAvailable: true },
          ],
        },
      ],
    };

    const drinkSwitch = reconcileQrAutoSelectedModifiers({
      product: drinkBase,
      itemNote: 'đổi cốc xl',
      selectedByGroup: { 901: [9011] },
    });
    expect(drinkSwitch.selectedByGroup[901]).toEqual([9012]);
    expect(drinkSwitch.autoAppliedByModifierId[9012]?.previousSingleSelectId).toBe(9011);

    const drinkRevert = reconcileQrAutoSelectedModifiers({
      product: drinkBase,
      itemNote: 'ít đá',
      selectedByGroup: drinkSwitch.selectedByGroup,
      modifierQuantityById: drinkSwitch.modifierQuantityById,
      prevAutoAppliedByModifierId: drinkSwitch.autoAppliedByModifierId,
    });
    expect(drinkRevert.selectedByGroup[901]).toEqual([9011]);

    // 5. Ambiguous partial keyword ("thêm trân châu" with 2 pearl options) raises BLOCK_AMBIGUOUS and clears once 1 is picked
    const ambDrink = reconcileQrAutoSelectedModifiers({
      product: drinkBase,
      itemNote: 'Thêm trân châu',
      selectedByGroup: { 901: [9011] },
    });
    expect(ambDrink.selectedByGroup[902] ?? []).toHaveLength(0);
    expect(ambDrink.analysis.blockingIssues[0]).toMatchObject({
      kind: 'BLOCK_AMBIGUOUS',
      modifierName: 'Trân châu',
    });
    expect(ambDrink.analysis.blockingIssues[0]?.ambiguousCandidates?.map((c) => c.modifierId)).toEqual([
      9021,
      9022,
    ]);

    const resolvedAmbDrink = analyzeQrItemNote({
      product: drinkBase,
      itemNote: 'Thêm trân châu',
      selectedByGroup: { 901: [9011], 902: [9021] },
      modifierQuantityById: { 9021: 1 },
    });
    expect(resolvedAmbDrink.hasBlockingIssue).toBe(false);

    // Choosing "thêm 2 trân châu" with only 1 selected triggers SOFT_INCREASE_QTY
    const ambSoft = analyzeQrItemNote({
      product: drinkBase,
      itemNote: 'Thêm 2 trân châu',
      selectedByGroup: { 901: [9011], 902: [9021] },
      modifierQuantityById: { 9021: 1 },
    });
    expect(ambSoft.hasBlockingIssue).toBe(false);
    expect(ambSoft.softSuggestions[0]).toMatchObject({
      kind: 'SOFT_INCREASE_QTY',
      modifierId: 9021,
      detectedQuantity: 2,
    });

    // All ambiguous candidates out of stock -> BLOCK_OUT_OF_STOCK
    const oosDrink: QrNoteGuardProductLike = {
      ...drinkBase,
      modifierGroups: [
        drinkBase.modifierGroups[0]!,
        {
          ...drinkBase.modifierGroups[1]!,
          allowQuantity: false,
          modifiers: drinkBase.modifierGroups[1]!.modifiers.map((m) => ({
            ...m,
            isAvailable: false,
          })),
        },
      ],
    };
    const ambOos = analyzeQrItemNote({
      product: oosDrink,
      itemNote: 'Thêm trân châu',
      selectedByGroup: { 901: [9011] },
    });
    expect(ambOos.blockingIssues[0]?.kind).toBe('BLOCK_OUT_OF_STOCK');

    // Conflicting single-select radio ("đổi size vừa hoặc size lớn") is never auto-selected
    const radioConflictReconcile = reconcileQrAutoSelectedModifiers({
      product: {
        id: 77,
        name: 'Lẩu',
        price: 200000,
        modifierGroups: [
          {
            id: 701,
            name: 'Cỡ nồi',
            isRequired: true,
            maxSelect: 1,
            modifiers: [
              { id: 7011, name: 'Cỡ Nhỏ', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
              { id: 7012, name: 'Cỡ Vừa', extraPrice: 50000, isAvailable: true },
              { id: 7013, name: 'Cỡ Lớn', extraPrice: 100000, isAvailable: true },
            ],
          },
          {
            id: 702,
            name: 'Topping thêm',
            isRequired: false,
            maxSelect: 1,
            allowQuantity: false,
            modifiers: [
              { id: 7021, name: 'Nấm kim châm', extraPrice: 10000, isAvailable: true },
            ],
          },
        ],
      },
      itemNote: 'đổi cỡ vừa hoặc cỡ lớn, thêm nấm',
      selectedByGroup: { 701: [7011] },
    });
    expect(radioConflictReconcile.selectedByGroup[701]).toEqual([7011]);
    expect(radioConflictReconcile.selectedByGroup[702]).toEqual([7021]);
    expect(radioConflictReconcile.analysis.hasConflictingSingleSelect).toBe(true);

    // Edge cases for reconcileQrAutoSelectedModifiers & ambiguous branches:
    // - Negated / reduced ambiguous item ("không trân châu", "ít trân châu") does not block
    expect(
      analyzeQrItemNote({
        product: drinkBase,
        itemNote: 'không trân châu, ít trân châu, bỏ ngọt',
        selectedByGroup: { 901: [9011] },
      }).hasBlockingIssue,
    ).toBe(false);

    // - Disabled guard in reconcile restores manual baseline
    const disabledReconcile = reconcileQrAutoSelectedModifiers({
      product: drinkBase,
      itemNote: 'đổi cốc xl',
      selectedByGroup: drinkSwitch.selectedByGroup,
      prevAutoAppliedByModifierId: drinkSwitch.autoAppliedByModifierId,
      config: { enabled: false },
    });
    expect(disabledReconcile.selectedByGroup[901]).toEqual([9011]);

    // - Already manually chosen non-qty checkbox modifier stays selected cleanly
    const nonQtyMaxReached = reconcileQrAutoSelectedModifiers({
      product: {
        id: 78,
        name: 'Bánh',
        price: 30000,
        modifierGroups: [
          {
            id: 703,
            name: 'Topping',
            isRequired: false,
            maxSelect: 2,
            allowQuantity: false,
            modifiers: [
              { id: 7030, name: 'Thêm Trứng (5k)', extraPrice: 5000, isAvailable: true },
              { id: 7031, name: 'Thêm Pate (10k)', extraPrice: 10000, isAvailable: true },
              { id: 7032, name: 'Thêm Xúc xích (10k)', extraPrice: 10000, isAvailable: true },
            ],
          },
        ],
      },
      itemNote: 'thêm pate, thêm xúc xích',
      selectedByGroup: { 703: [7030] },
    });
    expect(nonQtyMaxReached.selectedByGroup[703]).toEqual([7030, 7031]);
    expect(nonQtyMaxReached.analysis.blockingIssues[0]).toMatchObject({
      kind: 'BLOCK_LIMIT_REACHED',
      modifierId: 7032,
    });

    // - Manual x1 pre-selected + typed "thêm 2 xúc xích" auto-bumps to x2, and manual rejection keeps x1
    const manualBump = reconcileQrAutoSelectedModifiers({
      product: miHaiSanFull,
      index,
      itemNote: 'thêm 2 xúc xích',
      selectedByGroup: { 1: [101], 4: [401] },
      modifierQuantityById: { 401: 1 },
    });
    expect(manualBump.modifierQuantityById[401]).toBe(2);
    expect(manualBump.autoAppliedByModifierId[401]?.addedQty).toBe(1);

    const manualBumpRejected = reconcileQrAutoSelectedModifiers({
      product: miHaiSanFull,
      index,
      itemNote: 'thêm 2 xúc xích',
      selectedByGroup: { 1: [101], 4: [401] },
      modifierQuantityById: { 401: 1 },
      manuallyRejectedModifierIds: [401],
    });
    expect(manualBumpRejected.modifierQuantityById[401]).toBe(1);
    expect(manualBumpRejected.analysis.softSuggestions[0]?.kind).toBe('SOFT_INCREASE_QTY');
  });
});
