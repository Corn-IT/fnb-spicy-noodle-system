import { formatModifierLabel, normalizeModifierQuantity } from './modifier-quantity.util';

export const DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION: Record<string, readonly string[]> = {
  BEP_NAU: [
    'Không hành lá',
    'Ít cay hơn',
    'Để riêng nước',
    'Chín kỹ',
    'Ít dầu mỡ',
    'Để riêng topping',
  ],
  BEP_CHIEN: [
    'Chiên giòn',
    'Ít dầu mỡ',
    'Để sốt riêng',
    'Không tương ớt',
    'Cắt nhỏ',
    'Làm nóng kỹ',
  ],
  PHA_CHE: [
    'Ít đá',
    'Không đá',
    'Ít ngọt',
    'Không đường',
    'Để đá riêng',
    'Để riêng topping',
  ],
  COMBO: [
    'Ít cay hơn',
    'Ít đá',
    'Ít ngọt',
    'Để sốt riêng',
    'Để riêng topping',
  ],
};

export const DEFAULT_QR_QUICK_NOTE_CHIPS = DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION.BEP_NAU!;

export const PACKAGED_DRINK_CHIP_STATION_KEY = 'PHA_CHE_DONG_CHAI';
export const DEFAULT_QR_QUICK_NOTE_CHIPS_PACKAGED_DRINK: readonly string[] = [
  'Thêm đá',
  'Không đá',
  'Để đá riêng',
  'Ướp lạnh',
];

const PACKAGED_DRINK_CATEGORY_RE = /\b(?:nuoc ngot|bia|ruou|dong chai|dong lon)\b/;

export interface QrNoteGuardSynonym {
  canonical: string;
  aliases: string[];
}

export interface QrNoteGuardSettings {
  enabled: boolean;
  quickNoteChips: string[];
  quickNoteChipsByStation?: Record<string, string[]>;
  customSynonyms: QrNoteGuardSynonym[];
}

export type QrNoteContextKind = 'FOOD_PREP' | 'DRINK' | 'COMBO';

export interface QrNoteProductContext {
  kind: QrNoteContextKind;
  chipStationKey: string;
  label: string;
  placeholder: string;
  helperMessageKey:
    | 'qr.noteGuard.helperHint'
    | 'qr.noteGuard.helperHintDrink'
    | 'qr.noteGuard.helperHintCombo';
  noModifiersHelperMessageKey:
    | 'qr.noteGuard.helperHintNoModifiers'
    | 'qr.noteGuard.helperHintDrinkNoModifiers';
}

export interface QrNoteGuardModifierLike {
  id: number;
  name: string;
  extraPrice: number;
  isDefaultChecked?: boolean;
  isAvailable?: boolean;
}

export interface QrNoteGuardModifierGroupLike {
  id: number;
  name: string;
  isRequired: boolean;
  maxSelect: number;
  isAutoSelect?: boolean;
  allowSubstitution?: boolean;
  allowQuantity?: boolean;
  modifiers: readonly QrNoteGuardModifierLike[];
}

export interface QrNoteGuardProductLike {
  id: number;
  name: string;
  categoryName?: string | null;
  station?: string | null;
  price: number;
  isAvailable?: boolean;
  modifierGroups: readonly QrNoteGuardModifierGroupLike[];
}

export interface CompiledPaidModifierTarget {
  groupId: number;
  groupName: string;
  groupMaxSelect: number;
  groupIsSingleSelect: boolean;
  groupAllowQuantity: boolean;
  modifierId: number;
  modifierName: string;
  extraPrice: number;
  isAvailable: boolean;
  overlapsZeroPriceOrProductName: boolean;
  fromSlashModifier: boolean;
  phrases: string[];
  compiledPhrases?: ReadonlyArray<{ phrase: string; tokens: string[] }>;
  autoAcronyms?: ReadonlySet<string>;
}

export interface QrAmbiguousCandidate {
  groupId: number;
  groupName: string;
  groupIsSingleSelect: boolean;
  groupAllowQuantity: boolean;
  groupMaxSelect: number;
  modifierId: number;
  modifierName: string;
  extraPrice: number;
  isAvailable: boolean;
}

export interface CompiledPartialTargetEntry {
  phrase: string;
  tokens: string[];
  target: CompiledPaidModifierTarget;
}

export interface CompiledAmbiguousPartialGroup {
  phrase: string;
  tokens: string[];
  targets: CompiledPaidModifierTarget[];
}

export interface ProductNoteGuardIndex {
  productId: number;
  paidTargets: CompiledPaidModifierTarget[];
  zeroPricePhrases: Set<string>;
  substitutionPhrases: Set<string>;
  groupById?: ReadonlyMap<number, QrNoteGuardModifierGroupLike>;
  uniquePartialTargets?: readonly CompiledPartialTargetEntry[];
  ambiguousPartialGroups?: readonly CompiledAmbiguousPartialGroup[];
}

export type QrNoteIssueKind =
  | 'BLOCK_CONVERT'
  | 'BLOCK_AMBIGUOUS'
  | 'BLOCK_OUT_OF_STOCK'
  | 'BLOCK_LIMIT_REACHED'
  | 'SOFT_INCREASE_QTY';

export interface QrItemNoteIssue {
  kind: QrNoteIssueKind;
  groupId: number;
  groupName: string;
  groupIsSingleSelect: boolean;
  groupAllowQuantity: boolean;
  groupMaxSelect: number;
  modifierId: number;
  modifierName: string;
  extraPrice: number;
  detectedQuantity: number;
  currentSelectedQty: number;
  matchedPhrase: string;
  clauseIndex: number;
  removeStart: number;
  removeEnd: number;
  hasTrailingPrepContext: boolean;
  prefixEnd: number;
  singleRemoveStart?: number;
  singleRemoveEnd?: number;
  maxAchievableQty?: number;
  limitReached?: boolean;
  isPartialMatch?: boolean;
  ambiguousCandidates?: QrAmbiguousCandidate[];
}

export interface QrAutoAppliedModifierRecord {
  groupId: number;
  modifierId: number;
  modifierName: string;
  extraPrice: number;
  addedQty: number;
  groupIsSingleSelect: boolean;
  previousSingleSelectId: number | null;
}

export interface ReconcileQrAutoSelectResult {
  selectedByGroup: Record<number, number[]>;
  modifierQuantityById: Record<number, number>;
  autoAppliedByModifierId: Record<number, QrAutoAppliedModifierRecord>;
  manuallyRejectedModifierIds: number[];
  autoSelectedItems: QrAutoAppliedModifierRecord[];
  analysis: QrItemNoteAnalysisResult;
  selectionChanged: boolean;
}

export interface QrPosNoteReviewFlag {
  clauseText: string;
  reason: string;
}

export interface QrItemNoteAnalysisResult {
  blockingIssues: QrItemNoteIssue[];
  softSuggestions: QrItemNoteIssue[];
  posReviewFlags: QrPosNoteReviewFlag[];
  hasBlockingIssue: boolean;
  hasConflictingSingleSelect?: boolean;
}

export interface QrTakeawayNoteIssue {
  kind: 'BLOCK_TAKEAWAY_CONVERT' | 'BLOCK_TAKEAWAY_OUT_OF_STOCK';
  sourceProductName: string;
  modifierName: string;
  extraPrice: number;
  detectedQuantity: number;
  matchedPhrase: string;
  removeStart: number;
  removeEnd: number;
  hasTrailingPrepContext: boolean;
  prefixEnd: number;
  singleRemoveStart?: number;
  singleRemoveEnd?: number;
  standaloneProductId: number | null;
  standaloneProductName: string | null;
  standaloneProductPrice: number | null;
}

export interface QrTakeawayNoteAnalysisResult {
  blockingIssues: QrTakeawayNoteIssue[];
  posReviewFlags: QrPosNoteReviewFlag[];
  hasBlockingIssue: boolean;
}

export interface PosOrderNoteItemFlag {
  orderItemId: number;
  itemName: string;
  itemNote: string;
  summary: string;
  reasons: string[];
  suggestedItems: Array<{
    groupId: number;
    modifierId: number;
    modifierName: string;
    extraPrice: number;
    detectedQuantity: number;
    isAvailable: boolean;
  }>;
}

export interface PosOrderNoteFlagsResult {
  hasAnyFlag: boolean;
  flaggedCount: number;
  itemFlagsById: Record<number, PosOrderNoteItemFlag>;
  orderNoteReasons: string[];
}

export const BUILTIN_QR_NOTE_SYNONYMS: ReadonlyArray<QrNoteGuardSynonym> = [
  { canonical: 'nam kim cham', aliases: ['nam kc', 'namkc', 'kim cham', 'nam kim'] },
  { canonical: 'xuc xich', aliases: ['xx', 'xuc xich them'] },
  { canonical: 'tom vien', aliases: ['tv'] },
  { canonical: 'dau hu', aliases: ['dau phu', 'dau non', 'tau hu'] },
  { canonical: 'kim chi', aliases: ['kc', 'kimchi'] },
  { canonical: 'bo my', aliases: ['ba chi bo', 'bo ba chi', 'thit bo mi', 'thit bo my', 'bo mi', 'bomi', 'bomy'] },
  { canonical: 'thit bo', aliases: ['bo xao', 'bo them'] },
  { canonical: 'suon sun', aliases: ['suon'] },
  { canonical: 'banh mi', aliases: ['banh my', 'bm', 'o banh mi'] },
  { canonical: 'pho mai', aliases: ['phomai', 'fomai', 'cheese', 'mozzarella'] },
  {
    canonical: 'pho mai gap doi',
    aliases: ['gap doi pho mai', 'double pho mai', 'double cheese', 'x2 pho mai', '2x pho mai'],
  },
  { canonical: 'pate', aliases: ['pa te', 'gan pate'] },
  {
    canonical: 'size l',
    aliases: ['ly lon', 'coc lon', 'co lon', 'size lon', 'sai l', 'up size', 'nang size', 'len size l', 'upsize', 'sizel'],
  },
  { canonical: 'co vua', aliases: ['size vua', 'noi vua'] },
  { canonical: 'co lon', aliases: ['size lon', 'noi lon', 'size l'] },
  { canonical: 'tran chau', aliases: ['tc', 'tran chau thuong'] },
  { canonical: 'tran chau den', aliases: ['tcd', 'tc den'] },
  { canonical: 'tran chau trang', aliases: ['tct', 'tc trang'] },
  { canonical: 'tran chau duong den', aliases: ['tcdd', 'tc duong den', 'tran chau dd'] },
  { canonical: 'tran chau hoang kim', aliases: ['tchk', 'tc hoang kim'] },
  {
    canonical: 'kem cheese',
    aliases: ['kem pho mai', 'milk foam', 'milkfoam', 'macchiato', 'kem man', 'kem sua'],
  },
  { canonical: 'thach rau cau', aliases: ['rau cau'] },
  { canonical: 'thach pho mai', aliases: ['rau cau pho mai'] },
  {
    canonical: 'shot espresso',
    aliases: ['them shot', 'shot ca phe', 'shot cafe', 'double shot', 'espresso'],
  },
  { canonical: 'banh flan', aliases: ['flan', 'caramen', 'caramel'] },
  { canonical: 'ngao', aliases: ['ngheu'] },
];

export const FREE_REQUEST_ALLOWLIST: readonly string[] = [
  'nuoc dung',
  'nuoc leo',
  'nuoc loc',
  'nuoc soi',
  'nuoc cham',
  'nuoc mam',
  'nuoc tuong',
  'xi dau',
  'dau mo',
  'dau an',
  'dau ot',
  'dau bung',
  'tuong ot',
  'tuong ca',
  'sa te',
  'bot ot',
  'ot bot',
  'ot tuoi',
  'ot xiem',
  'gia vi',
  'chanh',
  'quat',
  'tac',
  'hanh',
  'hanh la',
  'hanh tay',
  'hanh phi',
  'rau mui',
  'rau thom',
  'ngo ri',
  'ngo gai',
  'tieu',
  'dam',
  'giam',
  'toi',
  'dua',
  'thia',
  'muong',
  'nia',
  'bat',
  'bat con',
  'chen',
  'to',
  'coc',
  'ly nhua',
  'ly giay',
  'khan giay',
  'giay an',
  'tam',
  'ong hut',
  'tui',
  'bich',
  'da',
  'da bi',
  'da vien',
  'cai cay',
  'do cay',
  'cay',
  'ngot',
  'duong',
  'nong',
  'nguoi',
  'man',
  'nhat',
];

const FREE_ALLOWLIST_SET = new Set<string>(FREE_REQUEST_ALLOWLIST);

const EXCLUDED_ACCENTED_HOMONYMS_BY_NORM: Record<string, ReadonlySet<string>> = {
  dau: new Set(['dầu', 'đau', 'dâu', 'đầu', 'dấu', 'đấu', 'đâu', 'dẫu']),
  nam: new Set(['năm', 'nằm', 'nắm', 'nậm', 'nẫm', 'nám']),
  bo: new Set(['bỏ', 'bố', 'bộ', 'bờ', 'bở', 'bớ', 'bồ']),
  kem: new Set(['kèm', 'kém', 'kẽm']),
  trung: new Set(['trụng', 'trúng', 'trung', 'trùng', 'trũng']),
  muc: new Set(['mức', 'mục', 'múc']),
};

/**
 * Generic nouns/vessels/adjectives that MUST NEVER become standalone 1-word partial head triggers.
 */
const PARTIAL_HEAD_WORD_STOPWORDS = new Set([
  'them',
  'goi',
  'chon',
  'topping',
  'banh',
  'thit',
  'nuoc',
  'tra',
  'sua',
  'sot',
  'da',
  'duong',
  'size',
  'co',
  'li',
  'ly',
  'coc',
  'noi',
  'to',
  'bat',
  'chen',
  'dia',
  'phan',
  'suat',
  'mon',
  'combo',
  'rau',
  'vien',
  'hat',
  'cu',
  'qua',
  'trai',
  'gap',
  'doi',
  'cay',
  'ngot',
  'man',
  'nhat',
  'gion',
  'mem',
  'nong',
  'nguoi',
  'tuoi',
  'kho',
  'chin',
  'tai',
  'nho',
  'lon',
  'vua',
  'dac',
  'biet',
  'truyen',
  'thong',
  'full',
  'extra',
  'double',
  'up',
  'nang',
  'len',
  'kem',
  'shot',
  'kim',
  'xuc',
  'tran',
  'chau',
  'pho',
  'an',
  'uong',
  'dung',
  'loai',
  'vi',
  'set',
  'cai',
  'con',
  'mieng',
  'lat',
  'o',
]);

const DAU_NON_FOOD_FOLLOWERS = new Set(['mo', 'an', 'bung', 'dau', 'hong', 'oi', 'ot', 'hao', 'me']);
const NAM_NUMBER_FOLLOWERS = new Set(['bat', 'chen', 'dia', 'cai', 'muong', 'thia', 'to', 'ly', 'coc', 'nguoi', 'dua', 'suat', 'phan']);

const NEGATION_ACCENTED_WORDS = new Set([
  'không',
  'ko',
  'khong',
  'đừng',
  'dung',
  'tránh',
  'tranh',
  'miễn',
  'mien',
  'khỏi',
  'khoi',
  'hạn',
  'chế',
]);

const PREP_ACCENTED_EXCLUDE_WORDS = new Set([
  'trứng', // Egg must never be treated as cooking verb "trụng"
  'bò',    // Beef must never be treated as verb "bỏ"
]);

const REDUCTION_NORMS = new Set(['it', 'bot', 'nhat']);

const REDUCTION_PREP_NORMS = new Set([
  'it',
  'bot',
  'vua',
  'nhat',
  'rieng',
  'tach',
  'dung',
  'trung',
  'chin',
  'tai',
  'mem',
  'gion',
  'cat',
  'boc',
  'lot',
  'ham',
  'dun',
  'nau',
  'luoc',
  'ran',
  'chien',
  'nuong',
  'chung',
  'bo',
  'nho',
  'ky',
  'ki',
  'so',
  'sot',
  'thoi',
  'nhe',
]);

const PREP_PHRASES_NORM = [
  'de rieng',
  'bo rieng',
  'tach rieng',
  'dung rieng',
  'cat nho',
  'chin ky',
  'chin ki',
  'khong bo chung',
  'khong cho chung',
  'bo vao chung',
  'bo chung',
  'boc vo',
  'trung ky',
  'trung ki',
  'trung so',
];

const ADDITIVE_SINGLE_NORMS = new Set([
  'them',
  'extra',
  'double',
  'up',
  'nang',
  'nhieu',
  'gap',
]);

const ADDITIVE_PAIR_NORMS = new Set([
  'lai them',
  'lay them',
  'cho them',
  'xin them',
  'bo them',
  'goi them',
  'kem them',
  'order them',
  'dat them',
  'mua them',
  'tinh them',
  'cong them',
  'gap doi',
  'cho nhieu',
  'bo nhieu',
  'lay nhieu',
  'up size',
  'nang size',
  'doi len',
  'len size',
]);

const QUANTITY_WORD_MAP: Record<string, number> = {
  mot: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  nam: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
  muoi: 10,
};

const UNIT_NORMS = new Set([
  'phan',
  'suat',
  'dia',
  'cai',
  'cay',
  'mieng',
  'lat',
  'qua',
  'vien',
  'con',
  'goi',
  'o',
  'ly',
  'coc',
  'noi',
  'lan',
  'chen',
  'bat',
  'topping',
  'mon',
]);

const TRAILING_POLITE_NORMS = new Set([
  'nhe',
  'nha',
  'a',
  'giup',
  'minh',
  'em',
  'shop',
  'quan',
  'cho',
  'voi',
  'nua',
  'them',
  'di',
  'oi',
]);

const LEADING_FILLER_VERBS = new Set(['cho', 'lay', 'lai', 'xin', 'goi', 'mua', 'dat', 'kem']);

interface NoteToken {
  raw: string;
  lower: string;
  norm: string;
  start: number;
  end: number;
}

interface ClauseSegment {
  text: string;
  start: number;
  end: number;
  hasLeadingPlus: boolean;
  precededByListSeparator: boolean;
  tokens: NoteToken[];
}

const BREAK_LIST_SEP_RE = /[.;\n]|nhưng|còn/iu;

const DIACRITICS_RE = /[\u0300-\u036f]/g;
const D_STROKE_RE = /[đĐ]/g;
const Y_VOWEL_RE = /y/g;
const MULTI_SPACE_RE = /\s+/g;
const NON_ALNUM_RE = /[^a-z0-9]/g;
const WORD_TOKEN_RE = /[\p{L}\p{N}]+/gu;
const CLAUSE_SEP_RE =
  /[,;.\n+]+|\s+(?:nhưng\s+mà|nhưng|còn)\s+|\s+(?:và|với)\s+(?=(?:không|ko|k\b|đừng|tránh|ít|bớt|để\s+riêng|bỏ\s+riêng|tách\s+riêng|thêm|lấy\s+thêm|cho\s+thêm|xin\s+thêm|bỏ\s+thêm|chín|trụng|tái)\b)/giu;
const QTY_WORD_SPLIT_RE = /^(\d{1,2})([\p{L}]{2,})$/u;
const SIZE_TOKEN_SPLIT_RE = /^(size)(s|m|l|xl)$/i;
const EMPTY_NUM_SET = new Set<number>();
const EMPTY_SUBST_TOKENS = {
  freeTokens: EMPTY_NUM_SET,
  matchedSubstitutionAtDoi: EMPTY_NUM_SET,
};
const TOKEN_NORM_CACHE = new Map<string, string>();

const ASCII_WORD_RE = /^[a-z0-9]+$/;
const VESSEL_SIZE_PHRASE_RE = /^(?:size|co|li|coc|noi)\s+([a-z0-9]{1,6})$/;
const UPGRADE_VESSEL_NOUNS = new Set(['size', 'co', 'li', 'coc', 'noi', 'to']);
const AUTO_INITIAL_STOPWORDS = new Set([
  'them',
  'goi',
  'chon',
  'topping',
  'va',
  'hoac',
]);
const AUTO_INITIAL_BLACKLIST = new Set([
  'mot',
  'hai',
  'nam',
  'sau',
  'bai',
  'tam',
  'cat',
  'mon',
  'bat',
  'can',
  'cho',
  'dat',
  'het',
  'hoi',
  'khi',
  'lam',
  'lon',
  'nho',
  'non',
  'noi',
  'pho',
  'rau',
  'sua',
  'toi',
  'tot',
  'tui',
  'xin',
  'anh',
  'ban',
  'cam',
  'cai',
  'dau',
  'dua',
  'gan',
  'gio',
  'goi',
  'kho',
  'kim',
  'lau',
  'man',
  'mem',
  'muc',
  'nem',
  'ngo',
  'ot',
  'qua',
  'quan',
  'que',
  'ran',
  'sen',
  'sot',
  'tao',
  'tom',
  'tra',
  'vat',
  'xao',
  'xai',
  'xiu',
  'com',
  'chao',
  'chanh',
  'thit',
  'trung',
  'nuoc',
  'hanh',
  'duong',
  'gion',
  'nuong',
  'rieng',
  'chung',
  'chin',
]);

function isPackagedDrinkCategory(categoryName: string | null | undefined): boolean {
  return PACKAGED_DRINK_CATEGORY_RE.test(normalizeNoteText(categoryName ?? ''));
}

/**
 * Resolves UI context (label, placeholder, helper catalog key, station chip key) from product station and category.
 */
export function resolveQrNoteProductContext(
  product: Pick<QrNoteGuardProductLike, 'station' | 'categoryName'> | null | undefined,
): QrNoteProductContext {
  const rawStation = (product?.station ?? '').trim().toUpperCase();
  const catNorm = normalizeNoteText(product?.categoryName ?? '');
  const isSnackInDrinkBar = rawStation === 'PHA_CHE' && catNorm.includes('an vat');
  const isPackagedDrink =
    rawStation === 'PHA_CHE' && !isSnackInDrinkBar && isPackagedDrinkCategory(product?.categoryName);

  if (rawStation === 'COMBO') {
    return {
      kind: 'COMBO',
      chipStationKey: 'COMBO',
      label: 'Ghi chú chế biến & pha chế',
      placeholder: 'VD: Ít cay, ít đá, để sốt riêng...',
      helperMessageKey: 'qr.noteGuard.helperHintCombo',
      noModifiersHelperMessageKey: 'qr.noteGuard.helperHintNoModifiers',
    };
  }

  if (isPackagedDrink) {
    return {
      kind: 'DRINK',
      chipStationKey: PACKAGED_DRINK_CHIP_STATION_KEY,
      label: 'Ghi chú đồ uống',
      placeholder: 'VD: Thêm đá, để đá riêng, ướp lạnh...',
      helperMessageKey: 'qr.noteGuard.helperHintDrink',
      noModifiersHelperMessageKey: 'qr.noteGuard.helperHintDrinkNoModifiers',
    };
  }

  if (rawStation === 'PHA_CHE' && !isSnackInDrinkBar) {
    return {
      kind: 'DRINK',
      chipStationKey: 'PHA_CHE',
      label: 'Ghi chú pha chế',
      placeholder: 'VD: Ít đá, ít ngọt, để đá riêng...',
      helperMessageKey: 'qr.noteGuard.helperHintDrink',
      noModifiersHelperMessageKey: 'qr.noteGuard.helperHintDrinkNoModifiers',
    };
  }

  if (rawStation === 'BEP_CHIEN' || isSnackInDrinkBar) {
    return {
      kind: 'FOOD_PREP',
      chipStationKey: 'BEP_CHIEN',
      label: 'Ghi chú chế biến',
      placeholder: 'VD: Chiên giòn, ít dầu mỡ, để sốt riêng...',
      helperMessageKey: 'qr.noteGuard.helperHint',
      noModifiersHelperMessageKey: 'qr.noteGuard.helperHintNoModifiers',
    };
  }

  if (rawStation === 'BEP_NAU' || rawStation.startsWith('BEP_')) {
    return {
      kind: 'FOOD_PREP',
      chipStationKey: rawStation,
      label: 'Ghi chú chế biến',
      placeholder: 'VD: Không hành lá, để riêng nước...',
      helperMessageKey: 'qr.noteGuard.helperHint',
      noModifiersHelperMessageKey: 'qr.noteGuard.helperHintNoModifiers',
    };
  }

  return {
    kind: 'FOOD_PREP',
    chipStationKey: 'DEFAULT',
    label: 'Ghi chú chế biến',
    placeholder: 'VD: Không hành lá, để riêng nước...',
    helperMessageKey: 'qr.noteGuard.helperHint',
    noModifiersHelperMessageKey: 'qr.noteGuard.helperHintNoModifiers',
  };
}

/**
 * Resolves quick note suggestion chips for a product based on its Level-1 station with graceful fallback.
 */
export function resolveQrQuickNoteChipsForProduct(
  product: Pick<QrNoteGuardProductLike, 'station' | 'categoryName'> | null | undefined,
  config?: Pick<QrNoteGuardSettings, 'quickNoteChips' | 'quickNoteChipsByStation'>,
): readonly string[] {
  const ctx = resolveQrNoteProductContext(product);
  const byStation = config?.quickNoteChipsByStation;
  if (ctx.chipStationKey === PACKAGED_DRINK_CHIP_STATION_KEY) {
    if (byStation && PACKAGED_DRINK_CHIP_STATION_KEY in byStation) {
      return byStation[PACKAGED_DRINK_CHIP_STATION_KEY]!;
    }
    return DEFAULT_QR_QUICK_NOTE_CHIPS_PACKAGED_DRINK;
  }
  if (ctx.chipStationKey !== 'DEFAULT') {
    if (byStation && ctx.chipStationKey in byStation) {
      return byStation[ctx.chipStationKey]!;
    }
    if (ctx.chipStationKey in DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION) {
      return DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION[ctx.chipStationKey]!;
    }
  }
  return config?.quickNoteChips ?? DEFAULT_QR_QUICK_NOTE_CHIPS;
}

function buildPaidPhrasesWithAutoInitials(basePhrases: readonly string[]): {
  phrases: string[];
  compiledPhrases?: ReadonlyArray<{ phrase: string; tokens: string[] }>;
  autoAcronyms?: ReadonlySet<string>;
} {
  const autoAcronyms = new Set<string>();
  for (const phraseNorm of basePhrases) {
    const words = phraseNorm
      .split(' ')
      .filter((w) => w.length > 0 && !AUTO_INITIAL_STOPWORDS.has(w));
    if (words.length < 3 || words.length > 5) continue;
    let acronym = '';
    for (const w of words) {
      acronym += w[0]!;
    }
    if (
      acronym.length >= 3 &&
      ASCII_WORD_RE.test(acronym) &&
      !AUTO_INITIAL_BLACKLIST.has(acronym)
    ) {
      autoAcronyms.add(acronym);
    }
  }
  if (autoAcronyms.size === 0) {
    return { phrases: [...basePhrases] };
  }
  const combined = [...new Set([...basePhrases, ...autoAcronyms])].sort(
    (a, b) => b.split(' ').length - a.split(' ').length || b.length - a.length,
  );
  return { phrases: combined, autoAcronyms };
}

export function normalizeNoteText(raw: string): string {
  if (!raw) return '';
  return raw
    .trim()
    .normalize('NFD')
    .replace(DIACRITICS_RE, '')
    .replace(D_STROKE_RE, 'd')
    .toLowerCase()
    .replace(Y_VOWEL_RE, 'i')
    .replace(MULTI_SPACE_RE, ' ');
}

function normalizeToken(raw: string): string {
  const cached = TOKEN_NORM_CACHE.get(raw);
  if (cached !== undefined) return cached;
  const normalized = normalizeNoteText(raw).replace(NON_ALNUM_RE, '');
  if (TOKEN_NORM_CACHE.size < 2048) {
    TOKEN_NORM_CACHE.set(raw, normalized);
  }
  return normalized;
}

/**
 * Strips price suffixes `(5k)`, `(10k/1c)`, leading prefixes `Thêm `, and splits `/` variants
 * so phrases match naturally against customer notes.
 */
export function extractModifierSearchPhrases(
  rawName: string,
  customSynonyms: readonly QrNoteGuardSynonym[] = [],
): string[] {
  const withoutParens = rawName.replace(/\([^)]*\)/g, ' ').trim();
  const segments = withoutParens
    .split(/[/|]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const candidates = new Set<string>();
  const rawJoined = normalizeNoteText(withoutParens.replace(/[/|]+/g, ' '));
  if (rawJoined) candidates.add(rawJoined);

  for (const seg of segments) {
    const cleaned = seg.replace(/^(?:thêm|gọi\s+thêm|topping)\s+/i, '').trim();
    const normCleaned = normalizeNoteText(cleaned).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (normCleaned) {
      candidates.add(normCleaned);
    }
    const normSeg = normalizeNoteText(seg).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (normSeg) {
      candidates.add(normSeg);
    }
  }

  const allSynonyms = [...BUILTIN_QR_NOTE_SYNONYMS, ...customSynonyms];
  const snapshot = [...candidates];
  for (const phrase of snapshot) {
    for (const syn of allSynonyms) {
      const canonicalNorm = normalizeNoteText(syn.canonical)
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!canonicalNorm) continue;
      const aliasNorms = syn.aliases
        .map((a) => normalizeNoteText(a).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (phrase === canonicalNorm || aliasNorms.includes(phrase)) {
        candidates.add(canonicalNorm);
        for (const alias of aliasNorms) {
          candidates.add(alias);
        }
      }
    }
  }

  // Dynamic cross-vessel expansion for size/cup/pot modifiers ("Size XL", "Ly L", "Nồi Vừa")
  for (const phrase of [...candidates]) {
    const sizeMatch = VESSEL_SIZE_PHRASE_RE.exec(phrase);
    if (sizeMatch) {
      const suffix = sizeMatch[1]!;
      for (const prefix of ['size', 'co', 'li', 'coc', 'noi']) {
        candidates.add(`${prefix} ${suffix}`);
      }
      candidates.add(`up size ${suffix}`);
      candidates.add(`nang size ${suffix}`);
      candidates.add(`len size ${suffix}`);
    }
  }

  // Generate space-free collapsed variants for >= 5-char multi-word phrases ("namkimcham", "xucxich")
  for (const phrase of [...candidates]) {
    if (phrase.includes(' ')) {
      const collapsed = phrase.replace(/\s+/g, '');
      if (collapsed.length >= 5) {
        candidates.add(collapsed);
      }
    }
  }

  return [...candidates]
    .filter((p) => p.length >= 2)
    .sort((a, b) => b.split(' ').length - a.split(' ').length || b.length - a.length);
}

/**
 * Compiles normalized phrase lookup tables for a product once per menu item / drawer open.
 */
export function buildProductNoteGuardIndex(
  product: QrNoteGuardProductLike,
  customSynonyms: readonly QrNoteGuardSynonym[] = [],
): ProductNoteGuardIndex {
  const zeroPricePhrases = new Set<string>();
  const substitutionPhrases = new Set<string>();
  const productNorm = normalizeNoteText(product.name.replace(/\([^)]*\)/g, ' '))
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const group of product.modifierGroups) {
    for (const mod of group.modifiers) {
      if (mod.extraPrice <= 0) {
        for (const phrase of extractModifierSearchPhrases(mod.name, customSynonyms)) {
          zeroPricePhrases.add(phrase);
          if (group.allowSubstitution) {
            substitutionPhrases.add(phrase);
          }
        }
      }
    }
  }

  const paidTargets: CompiledPaidModifierTarget[] = [];
  for (const group of product.modifierGroups) {
    const isSingleSelect =
      group.maxSelect === 1 && !group.isAutoSelect && !group.allowSubstitution;
    for (const mod of group.modifiers) {
      if (mod.extraPrice <= 0) continue;
      const basePhrases = extractModifierSearchPhrases(mod.name, customSynonyms);
      if (basePhrases.length === 0) continue;
      const { phrases, autoAcronyms } = buildPaidPhrasesWithAutoInitials(basePhrases);
      const productWords = new Set(productNorm.split(' ').filter((w) => w.length >= 2));
      const overlapsZeroOrName = basePhrases.some((p) => {
        if (zeroPricePhrases.has(p)) return true;
        if (p.split(' ').length >= 2 && productNorm.includes(p)) return true;
        const phraseWords = p
          .split(' ')
          .filter((w) => w.length >= 2 && w !== 'them' && !UPGRADE_VESSEL_NOUNS.has(w));
        return phraseWords.some((w) => productWords.has(w));
      });
      paidTargets.push({
        groupId: group.id,
        groupName: group.name,
        groupMaxSelect: group.maxSelect,
        groupIsSingleSelect: isSingleSelect,
        groupAllowQuantity: Boolean(group.allowQuantity),
        modifierId: mod.id,
        modifierName: mod.name,
        extraPrice: mod.extraPrice,
        isAvailable: mod.isAvailable !== false,
        overlapsZeroPriceOrProductName: overlapsZeroOrName,
        fromSlashModifier: mod.name.includes('/'),
        phrases,
        compiledPhrases: phrases
          .map((phrase) => ({ phrase, tokens: phrase.split(' ').filter(Boolean) }))
          .filter((entry) => entry.tokens.length > 0),
        ...(autoAcronyms ? { autoAcronyms } : {}),
      });
    }
  }

  paidTargets.sort((a, b) => {
    const maxLenA = a.phrases[0]?.length ?? 0;
    const maxLenB = b.phrases[0]?.length ?? 0;
    return maxLenB - maxLenA;
  });

  const exactPaidPhrases = new Set<string>();
  for (const target of paidTargets) {
    for (const phrase of target.phrases) {
      exactPaidPhrases.add(phrase);
    }
  }

  const partialBucket = new Map<string, Map<number, CompiledPaidModifierTarget>>();
  for (const target of paidTargets) {
    if (target.fromSlashModifier) continue;
    const withoutParens = target.modifierName.replace(/\([^)]*\)/g, ' ').trim();
    const cleanedPrimary = withoutParens.replace(/^(?:thêm|gọi\s+thêm|topping)\s+/i, '').trim();
    const normPrimary = normalizeNoteText(cleanedPrimary)
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!normPrimary) continue;
    const words = normPrimary.split(' ').filter(Boolean);
    const partialCandidates: string[] = [];

    if (words.length >= 2) {
      const head1 = words[0]!;
      if (
        head1.length >= 2 &&
        !PARTIAL_HEAD_WORD_STOPWORDS.has(head1) &&
        !AUTO_INITIAL_STOPWORDS.has(head1) &&
        !FREE_SINGLE_TOKENS.has(head1) &&
        !exactPaidPhrases.has(head1)
      ) {
        partialCandidates.push(head1);
      }
    }
    if (words.length >= 3) {
      const head2 = `${words[0]} ${words[1]}`;
      if (
        !AUTO_INITIAL_STOPWORDS.has(words[0]!) &&
        !UPGRADE_VESSEL_NOUNS.has(words[0]!) &&
        !exactPaidPhrases.has(head2) &&
        !FREE_ALLOWLIST_SET.has(head2)
      ) {
        partialCandidates.push(head2);
      }
    }

    for (const candidatePhrase of partialCandidates) {
      let byModId = partialBucket.get(candidatePhrase);
      if (!byModId) {
        byModId = new Map<number, CompiledPaidModifierTarget>();
        partialBucket.set(candidatePhrase, byModId);
      }
      byModId.set(target.modifierId, target);
    }
  }

  const uniquePartialTargets: CompiledPartialTargetEntry[] = [];
  const ambiguousPartialGroups: CompiledAmbiguousPartialGroup[] = [];
  for (const [phrase, byModId] of partialBucket.entries()) {
    const tokens = phrase.split(' ').filter(Boolean);
    if (tokens.length === 0) continue;
    const targets = [...byModId.values()];
    if (targets.length === 1) {
      uniquePartialTargets.push({ phrase, tokens, target: targets[0]! });
    } else if (targets.length >= 2) {
      targets.sort((a, b) => a.extraPrice - b.extraPrice || a.modifierId - b.modifierId);
      ambiguousPartialGroups.push({ phrase, tokens, targets });
    }
  }
  const byPhraseSpecificity = (a: { phrase: string }, b: { phrase: string }) =>
    b.phrase.split(' ').length - a.phrase.split(' ').length || b.phrase.length - a.phrase.length;
  uniquePartialTargets.sort(byPhraseSpecificity);
  ambiguousPartialGroups.sort(byPhraseSpecificity);

  const groupById = new Map<number, QrNoteGuardModifierGroupLike>();
  for (const g of product.modifierGroups) {
    groupById.set(g.id, g);
  }

  return {
    productId: product.id,
    paidTargets,
    zeroPricePhrases,
    substitutionPhrases,
    groupById,
    uniquePartialTargets,
    ambiguousPartialGroups,
  };
}

function pushTokenWithCompactSplit(
  tokens: NoteToken[],
  raw: string,
  absStart: number,
): void {
  const lower = raw.toLowerCase();
  const norm = normalizeToken(raw);
  if (!norm) return;

  // Split leading quantity + alias/word ("2xx" -> "2" + "xx", "3nam" -> "3" + "nam"),
  // while keeping currency suffixes intact ("5k", "10k", "50d").
  const firstCode = raw.charCodeAt(0);
  if (firstCode >= 48 && firstCode <= 57) {
    const qtyWordMatch = QTY_WORD_SPLIT_RE.exec(raw);
    if (qtyWordMatch) {
      const digits = qtyWordMatch[1]!;
      const suffix = qtyWordMatch[2]!;
      const suffixNorm = normalizeToken(suffix);
      if (suffixNorm && suffixNorm !== 'vnd' && !suffixNorm.startsWith('k')) {
        tokens.push({
          raw: digits,
          lower: digits,
          norm: digits,
          start: absStart,
          end: absStart + digits.length,
        });
        tokens.push({
          raw: suffix,
          lower: suffix.toLowerCase(),
          norm: suffixNorm,
          start: absStart + digits.length,
          end: absStart + raw.length,
        });
        return;
      }
    }
  }

  // Split "sizeL" / "sizeM" / "sizes"
  if (norm.length >= 5 && norm.length <= 6 && norm.startsWith('size')) {
    const sizeMatch = SIZE_TOKEN_SPLIT_RE.exec(raw);
    if (sizeMatch) {
      const left = sizeMatch[1]!;
      const right = sizeMatch[2]!;
      tokens.push({
        raw: left,
        lower: left.toLowerCase(),
        norm: 'size',
        start: absStart,
        end: absStart + left.length,
      });
      tokens.push({
        raw: right,
        lower: right.toLowerCase(),
        norm: normalizeToken(right),
        start: absStart + left.length,
        end: absStart + raw.length,
      });
      return;
    }
  }

  tokens.push({
    raw,
    lower,
    norm,
    start: absStart,
    end: absStart + raw.length,
  });
}

function tokenizeSlice(slice: string, baseOffset: number): NoteToken[] {
  const tokens: NoteToken[] = [];
  WORD_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null = WORD_TOKEN_RE.exec(slice);
  while (match !== null) {
    pushTokenWithCompactSplit(tokens, match[0], baseOffset + match.index);
    match = WORD_TOKEN_RE.exec(slice);
  }
  return tokens;
}

function splitIntoClauses(note: string): ClauseSegment[] {
  const segments: ClauseSegment[] = [];
  CLAUSE_SEP_RE.lastIndex = 0;
  let cursor = 0;
  let hasLeadingPlus = false;
  let precededByListSeparator = false;

  let match: RegExpExecArray | null = CLAUSE_SEP_RE.exec(note);
  while (match !== null) {
    const end = match.index;
    if (end > cursor) {
      const slice = note.slice(cursor, end);
      const tokens = tokenizeSlice(slice, cursor);
      if (tokens.length > 0) {
        segments.push({
          text: slice,
          start: cursor,
          end,
          hasLeadingPlus,
          precededByListSeparator,
          tokens,
        });
      }
    }
    hasLeadingPlus = match[0].includes('+');
    precededByListSeparator = !BREAK_LIST_SEP_RE.test(match[0]);
    cursor = match.index + match[0].length;
    match = CLAUSE_SEP_RE.exec(note);
  }

  if (cursor < note.length) {
    const slice = note.slice(cursor);
    const tokens = tokenizeSlice(slice, cursor);
    if (tokens.length > 0) {
      segments.push({
        text: slice,
        start: cursor,
        end: note.length,
        hasLeadingPlus,
        precededByListSeparator,
        tokens,
      });
    }
  }

  return segments;
}

function clauseHasNegationOrReduction(clause: ClauseSegment): boolean {
  for (let i = 0; i < clause.tokens.length; i++) {
    if (isTokenNegation(clause.tokens, i)) return true;
    if (REDUCTION_NORMS.has(clause.tokens[i]!.norm)) return true;
  }
  return false;
}

function isBoPutIntoVerb(tokens: readonly NoteToken[], boIdx: number): boolean {
  const nextToken = tokens[boIdx + 1];
  if (!nextToken) return false;
  if (
    nextToken.norm === 'them' ||
    nextToken.norm === 'nhieu' ||
    nextToken.norm === 'rieng' ||
    nextToken.norm === 'chung' ||
    nextToken.norm === 'vao' ||
    /^\d+$/.test(nextToken.norm) ||
    /^x\d+$/.test(nextToken.norm) ||
    nextToken.norm in QUANTITY_WORD_MAP
  ) {
    return true;
  }
  const windowTokens = tokens.slice(boIdx + 1, Math.min(tokens.length, boIdx + 6));
  return windowTokens.some((t) => t.norm === 'vao');
}

function isTokenNegation(tokens: readonly NoteToken[], index: number): boolean {
  const token = tokens[index]!;
  const prevToken = index > 0 ? tokens[index - 1] : undefined;
  const nextToken = tokens[index + 1];

  if (token.norm === 'k' && prevToken && /^\d+$/.test(prevToken.norm)) {
    // e.g. "bò 10 k" means "10k", never "không"
    return false;
  }

  if (NEGATION_ACCENTED_WORDS.has(token.lower)) {
    if (token.norm === 'dung' && nextToken && nextToken.norm === 'rieng') {
      return false;
    }
    return true;
  }

  if (
    token.norm === 'khong' ||
    token.norm === 'ko' ||
    token.norm === 'k' ||
    token.norm === 'dung' ||
    token.norm === 'tranh' ||
    token.norm === 'khoi'
  ) {
    if (token.norm === 'dung' && nextToken && nextToken.norm === 'rieng') {
      return false;
    }
    return true;
  }

  if (token.norm === 'bo' && token.lower !== 'bò' && nextToken) {
    if (isBoPutIntoVerb(tokens, index)) {
      return false;
    }
    const beefFollowers = new Set(['mi', 'my', 'tuoi', 'vien', 'ba', 'xao', 'tai', 'chin']);
    if (!beefFollowers.has(nextToken.norm)) {
      return true;
    }
  }
  return false;
}

function collectSubstitutionTokens(
  tokens: readonly NoteToken[],
  substitutionPhrases?: ReadonlySet<string>,
): { freeTokens: Set<number>; matchedSubstitutionAtDoi: Set<number> } {
  if (!substitutionPhrases || substitutionPhrases.size === 0) {
    return EMPTY_SUBST_TOKENS;
  }
  const freeTokens = new Set<number>();
  const matchedSubstitutionAtDoi = new Set<number>();

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]!.norm !== 'doi') continue;
    let bridgeIdx = -1;
    for (let j = i + 1; j < Math.min(tokens.length, i + 5); j++) {
      const n = tokens[j]!.norm;
      if (n === 'sang' || n === 'thanh' || n === 'bang' || n === 'qua') {
        bridgeIdx = j;
        break;
      }
    }
    if (bridgeIdx === -1 || bridgeIdx + 1 >= tokens.length) continue;

    // Try matching target after bridge and source (between doi..bridge or before doi) in substitutionPhrases
    let targetMatchedEnd = -1;
    for (let len = Math.min(3, tokens.length - (bridgeIdx + 1)); len >= 1; len--) {
      const cand = tokens
        .slice(bridgeIdx + 1, bridgeIdx + 1 + len)
        .map((t) => t.norm)
        .join(' ');
      if (substitutionPhrases.has(cand)) {
        targetMatchedEnd = bridgeIdx + len;
        break;
      }
    }
    if (targetMatchedEnd === -1) continue;

    // Source phrase can be between doi..bridge (e.g. "đổi tôm sang mực") or 1–2 tokens before doi ("tôm đổi sang mực")
    let sourceMatchedStart = -1;
    let sourceMatchedEnd = -1;
    if (bridgeIdx > i + 1) {
      const midPhrase = tokens
        .slice(i + 1, bridgeIdx)
        .map((t) => t.norm)
        .join(' ');
      if (substitutionPhrases.has(midPhrase)) {
        sourceMatchedStart = i + 1;
        sourceMatchedEnd = bridgeIdx - 1;
      }
    } else if (i > 0) {
      for (let len = Math.min(3, i); len >= 1; len--) {
        const cand = tokens
          .slice(i - len, i)
          .map((t) => t.norm)
          .join(' ');
        if (substitutionPhrases.has(cand)) {
          sourceMatchedStart = i - len;
          sourceMatchedEnd = i - 1;
          break;
        }
      }
    }

    if (sourceMatchedStart >= 0) {
      matchedSubstitutionAtDoi.add(i);
      for (let k = sourceMatchedStart; k <= sourceMatchedEnd; k++) freeTokens.add(k);
      for (let k = i; k <= targetMatchedEnd; k++) freeTokens.add(k);
    }
  }

  return { freeTokens, matchedSubstitutionAtDoi };
}

function detectClauseFlags(
  clause: ClauseSegment,
  substitutionPhrases?: ReadonlySet<string>,
): {
  hasNegationBefore: (tokenIndex: number) => boolean;
  hasReductionBefore: (tokenIndex: number) => boolean;
  hasAdditiveCue: boolean;
  hasExplicitNewPortionCue: boolean;
  hasPrepOrServingCue: boolean;
  freeSubstitutionTokens: Set<number>;
} {
  const { tokens } = clause;
  const norms = tokens.map((t) => t.norm);
  const normJoined = norms.join(' ');
  const { freeTokens: freeSubstitutionTokens, matchedSubstitutionAtDoi } =
    collectSubstitutionTokens(tokens, substitutionPhrases);

  let hasAdditiveCue = clause.hasLeadingPlus;
  let hasExplicitNewPortionCue = clause.hasLeadingPlus;
  let hasPrepOrServingCue = PREP_PHRASES_NORM.some((phrase) => normJoined.includes(phrase));

  for (let i = 0; i < tokens.length; i++) {
    const norm = norms[i]!;
    const lower = tokens[i]!.lower;
    const prevNorm = i > 0 ? norms[i - 1] : '';
    const nextNorm = i + 1 < norms.length ? norms[i + 1] : '';

    if (ADDITIVE_SINGLE_NORMS.has(norm)) {
      const negated = i > 0 && isTokenNegation(tokens, i - 1);
      if (!negated) {
        hasAdditiveCue = true;
        if (norm !== 'nhieu') {
          hasExplicitNewPortionCue = true;
        }
      }
    }

    if (prevNorm && ADDITIVE_PAIR_NORMS.has(`${prevNorm} ${norm}`)) {
      const negated = i > 1 && isTokenNegation(tokens, i - 2);
      if (!negated) {
        hasAdditiveCue = true;
        if (!prevNorm.includes('nhieu') && norm !== 'nhieu') {
          hasExplicitNewPortionCue = true;
        }
      }
    }

    if (norm === 'bo' && isBoPutIntoVerb(tokens, i)) {
      const negated = i > 0 && isTokenNegation(tokens, i - 1);
      const isPrepBo = nextNorm === 'rieng' || nextNorm === 'chung';
      const hasVaoFollower = tokens.slice(i + 1, Math.min(tokens.length, i + 6)).some((t) => t.norm === 'vao');
      if (!negated && !isPrepBo && (hasVaoFollower || nextNorm === 'them' || nextNorm === 'nhieu' || /^\d+$/.test(nextNorm))) {
        hasAdditiveCue = true;
        hasExplicitNewPortionCue = true;
      }
    }

    if (
      norm === 'doi' &&
      (nextNorm === 'sang' ||
        nextNorm === 'len' ||
        nextNorm === 'qua' ||
        (nextNorm ? UPGRADE_VESSEL_NOUNS.has(nextNorm) : false)) &&
      !matchedSubstitutionAtDoi.has(i) &&
      !isTokenNegation(tokens, Math.max(0, i - 1))
    ) {
      // Distinguish free dish substitution from upgrade phrases like "đổi lên size L"
      const hasNegationInPrefix = tokens.slice(0, i).some((_, idx) => isTokenNegation(tokens, idx));
      if (!hasNegationInPrefix) {
        hasAdditiveCue = true;
        hasExplicitNewPortionCue = true;
      }
    }

    if (
      norm === 'rieng' ||
      norm === 'chin' ||
      norm === 'tai' ||
      norm === 'cat' ||
      norm === 'gion' ||
      norm === 'mem' ||
      norm === 'nuong' ||
      (norm === 'trung' && !PREP_ACCENTED_EXCLUDE_WORDS.has(lower))
    ) {
      hasPrepOrServingCue = true;
    }

    if (norm === 'nua') {
      hasExplicitNewPortionCue = true;
    }
  }

  const hasNegationBefore = (tokenIndex: number): boolean => {
    let lastNegIdx = -1;
    let lastAddIdx = -1;
    for (let i = 0; i < tokenIndex; i++) {
      if (isTokenNegation(tokens, i)) {
        lastNegIdx = i;
        continue;
      }
      const isPairAdd = i > 0 && ADDITIVE_PAIR_NORMS.has(`${norms[i - 1]} ${norms[i]}`);
      const isPairNegated = i > 1 && isTokenNegation(tokens, i - 2);
      const isSingleNegated = i > 0 && isTokenNegation(tokens, i - 1);
      const isBoVao = norms[i] === 'bo' && isBoPutIntoVerb(tokens, i) && tokens.slice(i + 1, i + 6).some((t) => t.norm === 'vao');
      if (
        (isPairAdd && !isPairNegated) ||
        (ADDITIVE_SINGLE_NORMS.has(norms[i]!) && !isSingleNegated && !isPairNegated) ||
        (isBoVao && !isSingleNegated)
      ) {
        lastAddIdx = i;
      }
    }
    return lastNegIdx >= 0 && lastNegIdx > lastAddIdx;
  };

  const hasReductionBefore = (tokenIndex: number): boolean => {
    for (let offset = 1; offset <= 2; offset++) {
      const idx = tokenIndex - offset;
      if (idx < 0) break;
      if (REDUCTION_NORMS.has(norms[idx]!)) return true;
    }
    return false;
  };

  return {
    hasNegationBefore,
    hasReductionBefore,
    hasAdditiveCue,
    hasExplicitNewPortionCue,
    hasPrepOrServingCue,
    freeSubstitutionTokens,
  };
}

function parseQuantityNearMatch(
  tokens: NoteToken[],
  matchStartIdx: number,
  matchEndIdx: number,
): { quantity: number; qtyTokenStartIdx: number; qtyTokenEndIdx: number } {
  let quantity = 1;
  let qtyTokenStartIdx = matchStartIdx;
  let qtyTokenEndIdx = matchEndIdx;

  // Check 1–2 tokens before the match (e.g. "2 xúc xích", "2 phần xúc xích", "x2 xúc xích")
  for (let offset = 1; offset <= 2; offset++) {
    const idx = matchStartIdx - offset;
    if (idx < 0) break;
    const norm = tokens[idx]!.norm;
    if (offset === 1 && UNIT_NORMS.has(norm)) {
      continue;
    }
    const xPrefixMatch = /^x(\d{1,2})$|^(\d{1,2})x$/i.exec(norm);
    if (xPrefixMatch) {
      const parsed = Number(xPrefixMatch[1] ?? xPrefixMatch[2]);
      if (parsed >= 1 && parsed <= 99) {
        quantity = parsed;
        qtyTokenStartIdx = idx;
        break;
      }
    }
    if (/^\d{1,2}$/.test(norm)) {
      const parsed = Number(norm);
      if (parsed >= 1 && parsed <= 99) {
        quantity = parsed;
        qtyTokenStartIdx = idx;
        break;
      }
    }
    if (norm in QUANTITY_WORD_MAP) {
      // Avoid misreading "nấm" (mushroom) as 5 when followed by "kim châm"
      if (norm === 'nam' && tokens[idx + 1]?.norm.startsWith('kim')) {
        break;
      }
      quantity = QUANTITY_WORD_MAP[norm]!;
      qtyTokenStartIdx = idx;
      break;
    }
    break;
  }

  // Check immediately after the match (e.g. "xúc xích x2", "phô mai gấp đôi")
  if (quantity === 1 && matchEndIdx + 1 < tokens.length) {
    const nextNorm = tokens[matchEndIdx + 1]!.norm;
    const xSuffixMatch = /^x(\d{1,2})$|^(\d{1,2})x$/i.exec(nextNorm);
    if (xSuffixMatch) {
      const parsed = Number(xSuffixMatch[1] ?? xSuffixMatch[2]);
      if (parsed >= 1 && parsed <= 99) {
        quantity = parsed;
        qtyTokenEndIdx = matchEndIdx + 1;
      }
    } else if (
      nextNorm === 'gap' &&
      matchEndIdx + 2 < tokens.length &&
      tokens[matchEndIdx + 2]!.norm === 'doi'
    ) {
      quantity = 2;
      qtyTokenEndIdx = matchEndIdx + 2;
    }
  }

  return { quantity, qtyTokenStartIdx, qtyTokenEndIdx };
}

function findPhraseTokenMatches(
  clause: ClauseSegment,
  phraseTokens: string[],
  checkHomonyms = true,
  autoAcronyms?: ReadonlySet<string>,
): Array<{ startIdx: number; endIdx: number }> {
  const matches: Array<{ startIdx: number; endIdx: number }> = [];
  const { tokens } = clause;
  if (phraseTokens.length === 0 || tokens.length < phraseTokens.length) return matches;

  const isAutoAcronym =
    phraseTokens.length === 1 && Boolean(autoAcronyms?.has(phraseTokens[0]!));

  for (let i = 0; i <= tokens.length - phraseTokens.length; i++) {
    let allEqual = true;
    for (let j = 0; j < phraseTokens.length; j++) {
      const tok = tokens[i + j]!;
      const pNorm = phraseTokens[j]!;
      if (tok.norm !== pNorm) {
        allEqual = false;
        break;
      }
      if (isAutoAcronym && !ASCII_WORD_RE.test(tok.lower)) {
        allEqual = false;
        break;
      }
      if (checkHomonyms) {
        const excludedAccented = EXCLUDED_ACCENTED_HOMONYMS_BY_NORM[pNorm];
        if (excludedAccented && excludedAccented.has(tok.lower)) {
          allEqual = false;
          break;
        }
      }
    }
    if (allEqual && checkHomonyms && phraseTokens.length === 1) {
      const pNorm = phraseTokens[0]!;
      const prevNorm = i > 0 ? tokens[i - 1]?.norm : undefined;
      const nextNorm = i + 1 < tokens.length ? tokens[i + 1]?.norm : undefined;
      if (pNorm === 'dau' && ((nextNorm && DAU_NON_FOOD_FOLLOWERS.has(nextNorm)) || prevNorm === 'mo')) {
        allEqual = false;
      }
      if (pNorm === 'nam' && nextNorm && NAM_NUMBER_FOLLOWERS.has(nextNorm)) {
        allEqual = false;
      }
    }
    if (allEqual) {
      matches.push({ startIdx: i, endIdx: i + phraseTokens.length - 1 });
      i += phraseTokens.length - 1;
    }
  }
  return matches;
}

function computeRemovalSpan(
  clause: ClauseSegment,
  qtyStartIdx: number,
  matchStartIdx: number,
  qtyEndIdx: number,
): {
  removeStart: number;
  removeEnd: number;
  hasTrailingPrepContext: boolean;
  prefixEnd: number;
  qtyStartIdx: number;
  qtyEndIdx: number;
  spanStartTokenIdx: number;
  spanEndTokenIdx: number;
} {
  const { tokens } = clause;
  let spanStartTokenIdx = qtyStartIdx;
  let spanEndTokenIdx = qtyEndIdx;

  // Walk backwards across additive / filler lead-in words (e.g. "lấy thêm", "cho thêm", "bỏ", "+")
  while (spanStartTokenIdx > 0) {
    const prev = tokens[spanStartTokenIdx - 1]!;
    if (
      ADDITIVE_SINGLE_NORMS.has(prev.norm) ||
      LEADING_FILLER_VERBS.has(prev.norm) ||
      (prev.norm === 'bo' && isBoPutIntoVerb(tokens, spanStartTokenIdx - 1)) ||
      prev.norm === 'va' ||
      prev.norm === 'voi' ||
      prev.norm === 'lam' ||
      prev.norm === 'doi' ||
      prev.norm === 'sang' ||
      prev.norm === 'len'
    ) {
      if ((prev.norm === 'va' || prev.norm === 'voi') && spanStartTokenIdx - 2 >= 0) {
        const prev2 = tokens[spanStartTokenIdx - 2]!;
        if (
          !ADDITIVE_SINGLE_NORMS.has(prev2.norm) &&
          !LEADING_FILLER_VERBS.has(prev2.norm)
        ) {
          spanStartTokenIdx -= 1;
          break;
        }
      }
      spanStartTokenIdx -= 1;
      continue;
    }
    break;
  }

  const trailingTokens = tokens.slice(spanEndTokenIdx + 1);
  const immediateTrailingNorms = trailingTokens
    .slice(0, 4)
    .map((t) => t.norm)
    .join(' ');
  const firstTrailing = trailingTokens[0];
  const hasTrailingPrepContext = Boolean(
    firstTrailing &&
      (firstTrailing.norm === 'rieng' ||
        firstTrailing.norm === 'chung' ||
        firstTrailing.norm === 'chin' ||
        firstTrailing.norm === 'tai' ||
        firstTrailing.norm === 'cat' ||
        firstTrailing.norm === 'gion' ||
        firstTrailing.norm === 'mem' ||
        firstTrailing.norm === 'nuong' ||
        (firstTrailing.norm === 'trung' && !PREP_ACCENTED_EXCLUDE_WORDS.has(firstTrailing.lower)) ||
        PREP_PHRASES_NORM.some((p) => immediateTrailingNorms.startsWith(p))),
  );

  if (!hasTrailingPrepContext) {
    while (spanEndTokenIdx + 1 < tokens.length) {
      const next = tokens[spanEndTokenIdx + 1]!;
      if (TRAILING_POLITE_NORMS.has(next.norm)) {
        spanEndTokenIdx += 1;
        continue;
      }
      if (next.norm === 'vao' && spanStartTokenIdx < qtyStartIdx) {
        spanEndTokenIdx += 1;
        const afterVao = tokens[spanEndTokenIdx + 1];
        if (afterVao && (afterVao.norm === 'to' || afterVao.norm === 'bat' || afterVao.norm === 'mi' || afterVao.norm === 'lau' || afterVao.norm === 'ly')) {
          spanEndTokenIdx += 1;
        }
        continue;
      }
      break;
    }
  }

  const removeStart = tokens[spanStartTokenIdx]!.start;
  const removeEnd = tokens[spanEndTokenIdx]!.end;
  const prefixEnd =
    matchStartIdx > spanStartTokenIdx
      ? tokens[matchStartIdx]!.start
      : tokens[spanStartTokenIdx]!.end;

  return {
    removeStart,
    removeEnd,
    hasTrailingPrepContext,
    prefixEnd,
    qtyStartIdx,
    qtyEndIdx,
    spanStartTokenIdx,
    spanEndTokenIdx,
  };
}

function getSelectedQuantityMap(
  product: QrNoteGuardProductLike,
  selectedByGroup: Record<number, number[]>,
  modifierQuantityById: Record<number, number>,
): Map<number, number> {
  const map = new Map<number, number>();
  for (const group of product.modifierGroups) {
    const chosenIds = selectedByGroup[group.id] ?? [];
    for (const modId of chosenIds) {
      const qty = group.allowQuantity
        ? normalizeModifierQuantity(modifierQuantityById[modId])
        : 1;
      map.set(modId, qty);
    }
  }
  return map;
}

function getGroupUsedCapacity(
  group: QrNoteGuardModifierGroupLike,
  selectedByGroup: Record<number, number[]>,
  modifierQuantityById: Record<number, number>,
): number {
  const chosenIds = selectedByGroup[group.id] ?? [];
  if (!group.allowQuantity) return chosenIds.length;
  return chosenIds.reduce(
    (sum, modId) => sum + normalizeModifierQuantity(modifierQuantityById[modId]),
    0,
  );
}

const FREE_MULTI_PHRASES_BY_FIRST = new Map<string, string[][]>();
const FREE_SINGLE_TOKENS = new Set<string>();
for (const freePhrase of [...FREE_ALLOWLIST_SET].sort(
  (a, b) => b.split(' ').length - a.split(' ').length || b.length - a.length,
)) {
  const parts = freePhrase.split(' ').filter(Boolean);
  if (parts.length >= 2) {
    const first = parts[0]!;
    const bucket = FREE_MULTI_PHRASES_BY_FIRST.get(first) ?? [];
    bucket.push(parts);
    FREE_MULTI_PHRASES_BY_FIRST.set(first, bucket);
  } else if (parts.length === 1) {
    FREE_SINGLE_TOKENS.add(parts[0]!);
  }
}

function collectFreeAllowlistTokenBuckets(clause: ClauseSegment): {
  allFreeTokens: Set<number>;
  multiWordFreeTokens: Set<number>;
  singleWordFreeTokens: Set<number>;
} {
  const allFreeTokens = new Set<number>();
  const multiWordFreeTokens = new Set<number>();
  const singleWordFreeTokens = new Set<number>();
  const { tokens } = clause;

  // Match multi-word free idioms first in O(tokens.length) using indexed lookup by first token.
  for (let i = 0; i < tokens.length; i++) {
    if (allFreeTokens.has(i)) continue;
    const candidates = FREE_MULTI_PHRASES_BY_FIRST.get(tokens[i]!.norm);
    if (!candidates) continue;
    for (const phraseTokens of candidates) {
      if (i + phraseTokens.length > tokens.length) continue;
      let matched = true;
      for (let j = 0; j < phraseTokens.length; j++) {
        if (allFreeTokens.has(i + j) || tokens[i + j]!.norm !== phraseTokens[j]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        for (let j = 0; j < phraseTokens.length; j++) {
          allFreeTokens.add(i + j);
          multiWordFreeTokens.add(i + j);
        }
        i += phraseTokens.length - 1;
        break;
      }
    }
  }

  for (let i = 0; i < tokens.length; i++) {
    if (allFreeTokens.has(i)) continue;
    if (FREE_SINGLE_TOKENS.has(tokens[i]!.norm)) {
      allFreeTokens.add(i);
      singleWordFreeTokens.add(i);
    }
  }

  return { allFreeTokens, multiWordFreeTokens, singleWordFreeTokens };
}

function isClauseOnlyFreeOrPrep(clause: ClauseSegment): boolean {
  const { tokens } = clause;
  const norms = tokens.map((t) => t.norm);
  const { allFreeTokens: freeTokens } = collectFreeAllowlistTokenBuckets(clause);

  const meaningfulTokens = tokens.filter((tok, idx) => {
    if (freeTokens.has(idx)) return false;
    const n = norms[idx]!;
    if (PREP_ACCENTED_EXCLUDE_WORDS.has(tok.lower)) return true;
    return (
      !ADDITIVE_SINGLE_NORMS.has(n) &&
      !LEADING_FILLER_VERBS.has(n) &&
      !(n === 'bo' && isBoPutIntoVerb(tokens, idx)) &&
      !TRAILING_POLITE_NORMS.has(n) &&
      !UNIT_NORMS.has(n) &&
      !REDUCTION_PREP_NORMS.has(n) &&
      n !== 'vao' &&
      !/^\d+$/.test(n) &&
      !(n in QUANTITY_WORD_MAP) &&
      n !== 'va' &&
      n !== 'voi' &&
      n !== 'mot' &&
      n !== 'chut' &&
      n !== 'xiu'
    );
  });
  return meaningfulTokens.length === 0;
}

interface ClauseTargetCandidate {
  target: CompiledPaidModifierTarget;
  selectedQty: number;
  sourceProductName: string;
  requiresAdditiveOrQty?: boolean;
}

interface MatchedClauseTargetHit {
  candidate: ClauseTargetCandidate;
  phrase: string;
  rawQty: number;
  detectedQty: number;
  isPartialMatch?: boolean;
  removeStart: number;
  removeEnd: number;
  hasTrailingPrepContext: boolean;
  prefixEnd: number;
  singleRemoveStart?: number;
  singleRemoveEnd?: number;
  qtyStartIdx: number;
  qtyEndIdx: number;
  spanStartTokenIdx: number;
  spanEndTokenIdx: number;
}

function attachMultiHitSingleRemovalSpans(
  clause: ClauseSegment,
  hits: MatchedClauseTargetHit[],
): void {
  if (hits.length < 2) return;
  hits.sort((a, b) => a.qtyStartIdx - b.qtyStartIdx);
  const { tokens } = clause;

  for (let i = 0; i < hits.length; i++) {
    const cur = hits[i]!;
    const hasSharedLeadIn = cur.spanStartTokenIdx < cur.qtyStartIdx;
    if (!hasSharedLeadIn) continue;

    if (i < hits.length - 1) {
      const next = hits[i + 1]!;
      const gapHasVerb = tokens
        .slice(cur.qtyEndIdx + 1, next.qtyStartIdx)
        .some((t) => ADDITIVE_SINGLE_NORMS.has(t.norm) || LEADING_FILLER_VERBS.has(t.norm));
      if (!gapHasVerb) {
        let singleEndIdx = cur.qtyEndIdx;
        if (singleEndIdx + 1 < next.qtyStartIdx) {
          const mid = tokens[singleEndIdx + 1];
          if (mid && (mid.norm === 'va' || mid.norm === 'voi')) {
            singleEndIdx += 1;
          }
        }
        cur.singleRemoveStart = tokens[cur.qtyStartIdx]!.start;
        cur.singleRemoveEnd = tokens[singleEndIdx]!.end;
      }
    } else if (i > 0) {
      const prev = hits[i - 1]!;
      const gapHasVerb = tokens
        .slice(prev.qtyEndIdx + 1, cur.qtyStartIdx)
        .some((t) => ADDITIVE_SINGLE_NORMS.has(t.norm) || LEADING_FILLER_VERBS.has(t.norm));
      if (!gapHasVerb && prev.spanStartTokenIdx < prev.qtyStartIdx) {
        let singleStartIdx = cur.qtyStartIdx;
        if (singleStartIdx - 1 > prev.qtyEndIdx) {
          const mid = tokens[singleStartIdx - 1];
          if (mid && (mid.norm === 'va' || mid.norm === 'voi')) {
            singleStartIdx -= 1;
          }
        }
        cur.singleRemoveStart = tokens[singleStartIdx]!.start;
        cur.singleRemoveEnd = cur.removeEnd;
      }
    }
  }
}

interface MatchedAmbiguousPartialHit {
  phrase: string;
  displayLabel: string;
  rawQty: number;
  detectedQty: number;
  targets: readonly CompiledPaidModifierTarget[];
  removeStart: number;
  removeEnd: number;
  hasTrailingPrepContext: boolean;
  prefixEnd: number;
}

function scanClauseForTargetHits(
  clause: ClauseSegment,
  clauseFlags: ReturnType<typeof detectClauseFlags>,
  candidates: readonly ClauseTargetCandidate[],
  partialOptions?: {
    uniquePartialTargets?: readonly CompiledPartialTargetEntry[];
    ambiguousPartialGroups?: readonly CompiledAmbiguousPartialGroup[];
    candidateByModifierId?: ReadonlyMap<number, ClauseTargetCandidate>;
  },
): {
  hits: MatchedClauseTargetHit[];
  ambiguousHits: MatchedAmbiguousPartialHit[];
  matchedAnyPaid: boolean;
  prepReviewFlags: QrPosNoteReviewFlag[];
} {
  const hits: MatchedClauseTargetHit[] = [];
  const ambiguousHits: MatchedAmbiguousPartialHit[] = [];
  const prepReviewFlags: QrPosNoteReviewFlag[] = [];
  const { multiWordFreeTokens, singleWordFreeTokens } = collectFreeAllowlistTokenBuckets(clause);
  const claimed = new Set<number>();
  // Pre-claim multi-word free idioms ("dau mo", "ly nhua", "hanh phi") so they never trigger paid keywords,
  // while keeping single-word free tokens ("coc", "duong", "chanh") from blocking multi-word paid modifiers ("coc xl", "duong den").
  for (const ft of multiWordFreeTokens) claimed.add(ft);
  for (const st of clauseFlags.freeSubstitutionTokens) claimed.add(st);
  let matchedAnyPaid = false;

  const hasNonVagueOrderVerbBefore = (startIdx: number): boolean =>
    !clauseFlags.hasPrepOrServingCue &&
    clause.tokens.slice(0, startIdx).some((tok, idx) => {
      if (!LEADING_FILLER_VERBS.has(tok.norm) || clauseFlags.hasNegationBefore(idx)) {
        return false;
      }
      const nextNorm = clause.tokens[idx + 1]?.norm;
      return (
        nextNorm !== 'nhieu' &&
        nextNorm !== 'it' &&
        nextNorm !== 'bot' &&
        nextNorm !== 'chut' &&
        nextNorm !== 'xiu'
      );
    });

  const tryPrepareUnclaimedMatch = (
    match: { startIdx: number; endIdx: number },
    phraseLen: number,
  ): {
    rawQty: number;
    qtyTokenStartIdx: number;
    qtyTokenEndIdx: number;
    hasExplicitQtyToken: boolean;
    hasUnpreppedOrderVerbBefore: boolean;
    effectiveAdditiveCue: boolean;
    allowsPartialMatch: boolean;
    claimTokens: () => void;
  } | null => {
    for (let k = match.startIdx; k <= match.endIdx; k++) {
      if (claimed.has(k) || (phraseLen === 1 && singleWordFreeTokens.has(k))) {
        return null;
      }
    }
    const claimTokens = () => {
      for (let k = match.startIdx; k <= match.endIdx; k++) claimed.add(k);
    };
    if (clauseFlags.hasNegationBefore(match.startIdx)) {
      claimTokens();
      return null;
    }
    if (clauseFlags.hasReductionBefore(match.startIdx) && !clauseFlags.hasAdditiveCue) {
      claimTokens();
      return null;
    }

    const { quantity: rawQty, qtyTokenStartIdx, qtyTokenEndIdx } = parseQuantityNearMatch(
      clause.tokens,
      match.startIdx,
      match.endIdx,
    );
    const hasExplicitQtyToken =
      qtyTokenStartIdx < match.startIdx || qtyTokenEndIdx > match.endIdx;
    const hasUnpreppedOrderVerbBefore = hasNonVagueOrderVerbBefore(match.startIdx);
    const effectiveAdditiveCue = clauseFlags.hasAdditiveCue || hasUnpreppedOrderVerbBefore;
    const hasVagueLotWordBefore = clause.tokens
      .slice(0, match.startIdx)
      .some((tok) => tok.norm === 'nhieu');
    const allowsPartialMatch =
      !clauseFlags.hasPrepOrServingCue &&
      !(hasVagueLotWordBefore && rawQty < 2) &&
      (clauseFlags.hasExplicitNewPortionCue || hasUnpreppedOrderVerbBefore || rawQty >= 2);

    return {
      rawQty,
      qtyTokenStartIdx,
      qtyTokenEndIdx,
      hasExplicitQtyToken,
      hasUnpreppedOrderVerbBefore,
      effectiveAdditiveCue,
      allowsPartialMatch,
      claimTokens,
    };
  };

  const tryMatchCandidate = (
    candidate: ClauseTargetCandidate,
    phrase: string,
    phraseTokens: string[],
    useAutoAcronyms: boolean,
    requireExplicitNewPortion: boolean,
    isPartialMatch: boolean,
  ): void => {
    const tokenMatches = findPhraseTokenMatches(
      clause,
      phraseTokens,
      true,
      useAutoAcronyms ? candidate.target.autoAcronyms : undefined,
    );
    for (const match of tokenMatches) {
      const prepared = tryPrepareUnclaimedMatch(match, phraseTokens.length);
      if (!prepared) continue;
      const {
        rawQty,
        qtyTokenStartIdx,
        qtyTokenEndIdx,
        hasExplicitQtyToken,
        effectiveAdditiveCue,
        allowsPartialMatch,
        claimTokens,
      } = prepared;
      if (requireExplicitNewPortion && !allowsPartialMatch) {
        continue;
      }
      const detectedQty = candidate.target.groupAllowQuantity ? Math.max(1, rawQty) : 1;

      if (
        candidate.requiresAdditiveOrQty &&
        candidate.selectedQty === 0 &&
        !effectiveAdditiveCue &&
        rawQty < 2
      ) {
        continue;
      }

      if (
        candidate.selectedQty === 0 &&
        !effectiveAdditiveCue &&
        rawQty < 2
      ) {
        if (candidate.target.overlapsZeroPriceOrProductName) {
          claimTokens();
          continue;
        }
        if (!hasExplicitQtyToken && clauseFlags.hasPrepOrServingCue) {
          claimTokens();
          matchedAnyPaid = true;
          const cleanedClause = clause.text.trim();
          if (cleanedClause) {
            prepReviewFlags.push({
              clauseText: cleanedClause,
              reason: `Ghi chú nhắc "${candidate.target.modifierName}" kèm chế biến ("${cleanedClause}")`,
            });
          }
          continue;
        }
      }

      if (candidate.selectedQty > 0) {
        const wantsMorePortions =
          (candidate.target.groupAllowQuantity && rawQty > candidate.selectedQty) ||
          (clause.tokens.slice(match.endIdx + 1).some((t) => t.norm === 'nua') &&
            !clauseFlags.hasPrepOrServingCue);

        if (!wantsMorePortions) {
          claimTokens();
          matchedAnyPaid = true;
          continue;
        }
      }

      claimTokens();
      matchedAnyPaid = true;
      const span = computeRemovalSpan(
        clause,
        qtyTokenStartIdx,
        match.startIdx,
        qtyTokenEndIdx,
      );
      hits.push({
        candidate,
        phrase,
        rawQty,
        detectedQty,
        ...(isPartialMatch ? { isPartialMatch: true } : {}),
        ...span,
      });
    }
  };

  // Pass 1: Exact phrases, custom/built-in synonyms, dynamic vessel/size variants, safe 3+ acronyms
  for (const candidate of candidates) {
    const compiledList =
      candidate.target.compiledPhrases ??
      candidate.target.phrases
        .map((phrase) => ({ phrase, tokens: phrase.split(' ').filter(Boolean) }))
        .filter((entry) => entry.tokens.length > 0);
    for (const { phrase, tokens: phraseTokens } of compiledList) {
      tryMatchCandidate(candidate, phrase, phraseTokens, true, false, false);
    }
  }

  // Pass 2: Unique 1-to-1 safe partial head-words ("nam" -> "Nam kim cham", "bo" -> "Bo My")
  if (partialOptions?.uniquePartialTargets && partialOptions.candidateByModifierId) {
    for (const entry of partialOptions.uniquePartialTargets) {
      const candidate = partialOptions.candidateByModifierId.get(entry.target.modifierId);
      if (!candidate) continue;
      tryMatchCandidate(candidate, entry.phrase, entry.tokens, false, true, true);
    }
  }

  // Pass 3: Ambiguous partial head-words matching >= 2 options ("tran chau" -> Trân châu trắng / Đường đen)
  if (partialOptions?.ambiguousPartialGroups && partialOptions.candidateByModifierId) {
    for (const groupEntry of partialOptions.ambiguousPartialGroups) {
      const tokenMatches = findPhraseTokenMatches(clause, groupEntry.tokens, true);
      for (const match of tokenMatches) {
        const prepared = tryPrepareUnclaimedMatch(match, groupEntry.tokens.length);
        if (!prepared || !prepared.allowsPartialMatch) continue;
        const { rawQty, qtyTokenStartIdx, qtyTokenEndIdx, claimTokens } = prepared;

        const matchedCandidates = groupEntry.targets
          .map((t) => partialOptions.candidateByModifierId!.get(t.modifierId))
          .filter((c): c is ClauseTargetCandidate => Boolean(c));
        const selectedCandidate = matchedCandidates.find((c) => c.selectedQty > 0);
        if (selectedCandidate) {
          const wantsMorePortions =
            (selectedCandidate.target.groupAllowQuantity &&
              rawQty > selectedCandidate.selectedQty) ||
            clause.tokens.slice(match.endIdx + 1).some((t) => t.norm === 'nua');
          claimTokens();
          matchedAnyPaid = true;
          if (wantsMorePortions) {
            const span = computeRemovalSpan(
              clause,
              qtyTokenStartIdx,
              match.startIdx,
              qtyTokenEndIdx,
            );
            hits.push({
              candidate: selectedCandidate,
              phrase: groupEntry.phrase,
              rawQty,
              detectedQty: selectedCandidate.target.groupAllowQuantity ? Math.max(1, rawQty) : 1,
              isPartialMatch: true,
              ...span,
            });
          }
          continue;
        }

        claimTokens();
        matchedAnyPaid = true;
        const span = computeRemovalSpan(
          clause,
          qtyTokenStartIdx,
          match.startIdx,
          qtyTokenEndIdx,
        );
        const rawSlice = clause.tokens
          .slice(match.startIdx, match.endIdx + 1)
          .map((t) => t.raw)
          .join(' ')
          .trim();
        const displayLabel = rawSlice
          ? rawSlice.charAt(0).toUpperCase() + rawSlice.slice(1).toLowerCase()
          : groupEntry.phrase;
        const allowQtyAny = groupEntry.targets.some((t) => t.groupAllowQuantity);
        ambiguousHits.push({
          phrase: groupEntry.phrase,
          displayLabel,
          rawQty,
          detectedQty: allowQtyAny ? Math.max(1, rawQty) : 1,
          targets: groupEntry.targets,
          ...span,
        });
      }
    }
  }

  attachMultiHitSingleRemovalSpans(clause, hits);

  return { hits, ambiguousHits, matchedAnyPaid, prepReviewFlags };
}

function buildAmbiguousPosReviewFlag(
  clause: ClauseSegment,
  clauseFlags: ReturnType<typeof detectClauseFlags>,
  matchedPaidInClause: boolean,
  reasonPrefix: string,
): QrPosNoteReviewFlag | null {
  if (
    matchedPaidInClause ||
    !clauseFlags.hasAdditiveCue ||
    clauseFlags.hasNegationBefore(clause.tokens.length) ||
    isClauseOnlyFreeOrPrep(clause)
  ) {
    return null;
  }
  const cleanedClause = clause.text.trim();
  return cleanedClause
    ? { clauseText: cleanedClause, reason: `${reasonPrefix} ("${cleanedClause}")` }
    : null;
}

function computeListClauseContext(
  clause: ClauseSegment,
  rawFlags: ReturnType<typeof detectClauseFlags>,
  activeListAdditive: boolean,
): {
  clauseFlags: ReturnType<typeof detectClauseFlags>;
  inheritedAdditive: boolean;
  hasNegOrRed: boolean;
} {
  const hasNegOrRed = clauseHasNegationOrReduction(clause);
  const breaksList =
    !clause.precededByListSeparator ||
    rawFlags.hasPrepOrServingCue ||
    rawFlags.freeSubstitutionTokens.size > 0 ||
    hasNegOrRed;
  const inheritedAdditive = activeListAdditive && !breaksList;
  const clauseFlags = inheritedAdditive
    ? { ...rawFlags, hasAdditiveCue: true, hasExplicitNewPortionCue: true }
    : rawFlags;
  return { clauseFlags, inheritedAdditive, hasNegOrRed };
}

function resolveNextListAdditiveState(
  clause: ClauseSegment,
  rawFlags: ReturnType<typeof detectClauseFlags>,
  hasNegOrRed: boolean,
  inheritedAdditive: boolean,
  matchedSomething: boolean,
): boolean {
  if (hasNegOrRed || rawFlags.hasPrepOrServingCue || rawFlags.freeSubstitutionTokens.size > 0) {
    return false;
  }
  if (rawFlags.hasExplicitNewPortionCue) return true;
  if (inheritedAdditive && matchedSomething) return true;
  return rawFlags.hasAdditiveCue && !isClauseOnlyFreeOrPrep(clause);
}

/**
 * Analyzes an item-level note against the product's paid modifiers and current selections.
 * Pure, deterministic, zero-network function (<0.2ms per call) shared across QR UI, POS UI, and API.
 */
export function analyzeQrItemNote(params: {
  product: QrNoteGuardProductLike;
  index?: ProductNoteGuardIndex;
  itemNote: string | null | undefined;
  selectedByGroup: Record<number, number[]>;
  modifierQuantityById?: Record<number, number>;
  config?: Partial<QrNoteGuardSettings>;
}): QrItemNoteAnalysisResult {
  const enabled = params.config?.enabled ?? true;
  const rawNote = params.itemNote?.trim() ?? '';
  if (!enabled || !rawNote) {
    return {
      blockingIssues: [],
      softSuggestions: [],
      posReviewFlags: [],
      hasBlockingIssue: false,
    };
  }

  const index =
    params.index ??
    buildProductNoteGuardIndex(params.product, params.config?.customSynonyms ?? []);
  const modifierQuantityById = params.modifierQuantityById ?? {};
  const selectedQtyMap = getSelectedQuantityMap(
    params.product,
    params.selectedByGroup,
    modifierQuantityById,
  );
  const groupById =
    index.groupById ?? new Map(params.product.modifierGroups.map((g) => [g.id, g]));
  const candidates: ClauseTargetCandidate[] = index.paidTargets.map((target) => ({
    target,
    selectedQty: selectedQtyMap.get(target.modifierId) ?? 0,
    sourceProductName: params.product.name,
  }));

  const candidateByModifierId = new Map<number, ClauseTargetCandidate>();
  for (const cand of candidates) {
    candidateByModifierId.set(cand.target.modifierId, cand);
  }

  const clauses = splitIntoClauses(rawNote);
  const blockingIssues: QrItemNoteIssue[] = [];
  const softSuggestions: QrItemNoteIssue[] = [];
  const posReviewFlags: QrPosNoteReviewFlag[] = [];
  let activeListAdditive = false;

  for (let clauseIndex = 0; clauseIndex < clauses.length; clauseIndex++) {
    const clause = clauses[clauseIndex]!;
    const rawFlags = detectClauseFlags(clause, index.substitutionPhrases);
    const { clauseFlags, inheritedAdditive, hasNegOrRed } = computeListClauseContext(
      clause,
      rawFlags,
      activeListAdditive,
    );

    const { hits, ambiguousHits, matchedAnyPaid, prepReviewFlags } = scanClauseForTargetHits(
      clause,
      clauseFlags,
      candidates,
      {
        uniquePartialTargets: index.uniquePartialTargets,
        ambiguousPartialGroups: index.ambiguousPartialGroups,
        candidateByModifierId,
      },
    );

    activeListAdditive = resolveNextListAdditiveState(
      clause,
      rawFlags,
      hasNegOrRed,
      inheritedAdditive,
      hits.length > 0 || ambiguousHits.length > 0 || matchedAnyPaid,
    );

    for (const flag of prepReviewFlags) {
      posReviewFlags.push(flag);
    }

    for (const amb of ambiguousHits) {
      const availableTargets = amb.targets.filter((t) => t.isAvailable);
      const representative = availableTargets[0] ?? amb.targets[0]!;
      const minExtra = availableTargets.length > 0
        ? Math.min(...availableTargets.map((t) => t.extraPrice))
        : representative.extraPrice;
      blockingIssues.push({
        kind: availableTargets.length === 0 ? 'BLOCK_OUT_OF_STOCK' : 'BLOCK_AMBIGUOUS',
        groupId: representative.groupId,
        groupName: representative.groupName,
        groupIsSingleSelect: representative.groupIsSingleSelect,
        groupAllowQuantity: representative.groupAllowQuantity,
        groupMaxSelect: representative.groupMaxSelect,
        modifierId: 0,
        modifierName: amb.displayLabel,
        extraPrice: minExtra,
        detectedQuantity: amb.detectedQty,
        currentSelectedQty: 0,
        matchedPhrase: amb.phrase,
        clauseIndex,
        removeStart: amb.removeStart,
        removeEnd: amb.removeEnd,
        hasTrailingPrepContext: amb.hasTrailingPrepContext,
        prefixEnd: amb.prefixEnd,
        isPartialMatch: true,
        ambiguousCandidates: amb.targets.map((t) => ({
          groupId: t.groupId,
          groupName: t.groupName,
          groupIsSingleSelect: t.groupIsSingleSelect,
          groupAllowQuantity: t.groupAllowQuantity,
          groupMaxSelect: t.groupMaxSelect,
          modifierId: t.modifierId,
          modifierName: t.modifierName,
          extraPrice: t.extraPrice,
          isAvailable: t.isAvailable,
        })),
      });
    }

    for (const hit of hits) {
      const { target, selectedQty } = hit.candidate;
      if (selectedQty > 0) {
        const group = groupById.get(target.groupId);
        const targetQty =
          hit.rawQty > selectedQty ? hit.rawQty : Math.min(99, selectedQty + 1);
        const used = group
          ? getGroupUsedCapacity(group, params.selectedByGroup, modifierQuantityById)
          : selectedQty;
        const headroom = group ? Math.max(0, group.maxSelect - used) : 0;
        const maxPossible = target.groupAllowQuantity
          ? Math.min(99, selectedQty + headroom)
          : selectedQty;
        const limitReached = !target.groupAllowQuantity || maxPossible <= selectedQty;
        const achievableQty = Math.min(targetQty, maxPossible);
        softSuggestions.push({
          kind: 'SOFT_INCREASE_QTY',
          groupId: target.groupId,
          groupName: target.groupName,
          groupIsSingleSelect: target.groupIsSingleSelect,
          groupAllowQuantity: target.groupAllowQuantity,
          groupMaxSelect: target.groupMaxSelect,
          modifierId: target.modifierId,
          modifierName: target.modifierName,
          extraPrice: target.extraPrice,
          detectedQuantity: limitReached ? targetQty : achievableQty,
          currentSelectedQty: selectedQty,
          maxAchievableQty: maxPossible,
          limitReached,
          matchedPhrase: hit.phrase,
          clauseIndex,
          removeStart: hit.removeStart,
          removeEnd: hit.removeEnd,
          hasTrailingPrepContext: hit.hasTrailingPrepContext,
          prefixEnd: hit.prefixEnd,
          ...(hit.isPartialMatch ? { isPartialMatch: true } : {}),
          ...(hit.singleRemoveStart !== undefined ? { singleRemoveStart: hit.singleRemoveStart } : {}),
          ...(hit.singleRemoveEnd !== undefined ? { singleRemoveEnd: hit.singleRemoveEnd } : {}),
        });
        continue;
      }

      const group = groupById.get(target.groupId);
      let kind: QrNoteIssueKind = 'BLOCK_CONVERT';
      if (!target.isAvailable) {
        kind = 'BLOCK_OUT_OF_STOCK';
      } else if (group && !target.groupIsSingleSelect) {
        const used = getGroupUsedCapacity(group, params.selectedByGroup, modifierQuantityById);
        const needed = target.groupAllowQuantity ? hit.detectedQty : 1;
        if (used + needed > group.maxSelect) {
          kind = 'BLOCK_LIMIT_REACHED';
        }
      }

      blockingIssues.push({
        kind,
        groupId: target.groupId,
        groupName: target.groupName,
        groupIsSingleSelect: target.groupIsSingleSelect,
        groupAllowQuantity: target.groupAllowQuantity,
        groupMaxSelect: target.groupMaxSelect,
        modifierId: target.modifierId,
        modifierName: target.modifierName,
        extraPrice: target.extraPrice,
        detectedQuantity: hit.detectedQty,
        currentSelectedQty: 0,
        matchedPhrase: hit.phrase,
        clauseIndex,
        removeStart: hit.removeStart,
        removeEnd: hit.removeEnd,
        hasTrailingPrepContext: hit.hasTrailingPrepContext,
        prefixEnd: hit.prefixEnd,
        ...(hit.isPartialMatch ? { isPartialMatch: true } : {}),
        ...(hit.singleRemoveStart !== undefined ? { singleRemoveStart: hit.singleRemoveStart } : {}),
        ...(hit.singleRemoveEnd !== undefined ? { singleRemoveEnd: hit.singleRemoveEnd } : {}),
      });
    }

    const flag = buildAmbiguousPosReviewFlag(
      clause,
      clauseFlags,
      matchedAnyPaid,
      'Ghi chú có yêu cầu gọi thêm',
    );
    if (flag) {
      posReviewFlags.push(flag);
    }
  }

  blockingIssues.sort((a, b) => a.removeStart - b.removeStart);
  softSuggestions.sort((a, b) => a.removeStart - b.removeStart);

  const singleSelectCountByGroup = new Map<number, Set<number>>();
  for (const issue of blockingIssues) {
    if (issue.kind === 'BLOCK_CONVERT' && issue.groupIsSingleSelect) {
      const modIds = singleSelectCountByGroup.get(issue.groupId) ?? new Set<number>();
      modIds.add(issue.modifierId);
      singleSelectCountByGroup.set(issue.groupId, modIds);
    }
  }
  const hasConflictingSingleSelect = [...singleSelectCountByGroup.values()].some(
    (set) => set.size >= 2,
  );

  return {
    blockingIssues,
    softSuggestions,
    posReviewFlags,
    hasBlockingIssue: blockingIssues.length > 0,
    hasConflictingSingleSelect,
  };
}

function finalizeCleanedNote(rawNote: string): string {
  let cleaned = rawNote
    .replace(/\s*\+\s*(?=[,;.\n]|$)/g, ' ')
    .replace(/(^|[,;.\n])\s*\+\s*/g, '$1 ')
    .replace(/,\s*(?:và|với)\s*,/giu, ',')
    .replace(/\s+(?:và|với)\s*(?=[,;.\n]|$)/giu, '')
    .replace(/(^|[,;.\n])\s*(?:và|với)\s+/giu, '$1 ')
    .replace(/\s*([,;])\s*/g, '$1 ')
    .replace(/([,;]\s*){2,}/g, '$1 ')
    .replace(/^[\s,;+.]+|[\s,;+]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (cleaned.length > 0) {
    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return cleaned;
}

/**
 * Removes one converted paid-modifier request from `rawNote` while keeping any surrounding
 * cooking/prep instructions and shared lead-in additive verbs intact when other items remain.
 */
export function cleanQrNoteAfterConversion(
  rawNote: string,
  issue: Pick<
    QrItemNoteIssue,
    'removeStart' | 'removeEnd' | 'hasTrailingPrepContext' | 'prefixEnd' | 'singleRemoveStart' | 'singleRemoveEnd'
  >,
): string {
  if (!rawNote) return '';
  if (
    issue.singleRemoveStart !== undefined &&
    issue.singleRemoveEnd !== undefined &&
    issue.singleRemoveEnd > issue.singleRemoveStart &&
    !issue.hasTrailingPrepContext
  ) {
    const out = rawNote.slice(0, issue.singleRemoveStart) + rawNote.slice(issue.singleRemoveEnd);
    return finalizeCleanedNote(out);
  }
  return cleanQrNoteForIssues(rawNote, [issue]);
}

/**
 * Removes multiple converted paid-modifier requests from `rawNote` cleanly in one pass.
 */
export function cleanQrNoteForIssues(
  rawNote: string,
  issues: ReadonlyArray<
    Pick<
      QrItemNoteIssue,
      'removeStart' | 'removeEnd' | 'hasTrailingPrepContext' | 'prefixEnd' | 'singleRemoveStart' | 'singleRemoveEnd'
    >
  >,
): string {
  if (!rawNote || issues.length === 0) return rawNote.trim();
  if (issues.length === 1) {
    const only = issues[0]!;
    if (
      only.singleRemoveStart !== undefined &&
      only.singleRemoveEnd !== undefined &&
      only.singleRemoveEnd > only.singleRemoveStart &&
      !only.hasTrailingPrepContext
    ) {
      return finalizeCleanedNote(
        rawNote.slice(0, only.singleRemoveStart) + rawNote.slice(only.singleRemoveEnd),
      );
    }
  }

  const spans = issues
    .map((issue) => ({
      start: issue.removeStart,
      end: issue.hasTrailingPrepContext ? issue.prefixEnd : issue.removeEnd,
    }))
    .filter((s) => s.end > s.start && s.start >= 0 && s.end <= rawNote.length)
    .sort((a, b) => a.start - b.start || b.end - a.end);

  if (spans.length === 0) return rawNote.trim();

  const merged: Array<{ start: number; end: number }> = [];
  for (const span of spans) {
    const prev = merged[merged.length - 1];
    if (!prev || span.start > prev.end) {
      merged.push({ ...span });
    } else if (span.end > prev.end) {
      prev.end = span.end;
    }
  }

  let output = '';
  let cursor = 0;
  for (const span of merged) {
    output += rawNote.slice(cursor, span.start);
    cursor = span.end;
  }
  output += rawNote.slice(cursor);

  return finalizeCleanedNote(output);
}

const STANDALONE_ADDON_CATEGORY_RE = /topping|gọi\s*thêm|đồ\s*thêm|món\s*thêm|ăn\s*kèm/i;
const STANDALONE_ADDON_NAME_RE = /^(?:topping|đồ\s*gọi\s*thêm|thêm)\s+|\s+(?:thêm|lẩu)(?:\s*\(|$)/i;

/**
 * Shared predicate identifying standalone menu addon/topping products (eligible for 1-tap takeaway cart insertion).
 */
export function isStandaloneAddonMenuProduct(product: QrNoteGuardProductLike): boolean {
  if (product.isAvailable === false || product.price <= 0) return false;
  if (product.modifierGroups.some((g) => g.isRequired)) return false;
  return (
    STANDALONE_ADDON_CATEGORY_RE.test(product.categoryName ?? '') ||
    STANDALONE_ADDON_NAME_RE.test(product.name)
  );
}

function stripStandaloneAddonAffixes(rawName: string): string {
  return rawName
    .replace(/\([^)]*\)/g, ' ')
    .replace(/^(?:topping|đồ\s*gọi\s*thêm|thêm)\s+/i, '')
    .replace(/\s+(?:thêm|pizza|lẩu)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Analyzes a Takeaway order-level note (`takeawayNote`) against items currently in the cart
 * and standalone topping/addon products available on the menu.
 */
export function analyzeQrTakeawayNote(params: {
  note: string | null | undefined;
  cartProducts: ReadonlyArray<{
    product: QrNoteGuardProductLike;
    selectedByGroup?: Record<number, number[]>;
  }>;
  standaloneAddonProducts?: readonly QrNoteGuardProductLike[];
  config?: Partial<QrNoteGuardSettings>;
}): QrTakeawayNoteAnalysisResult {
  const enabled = params.config?.enabled ?? true;
  const rawNote = params.note?.trim() ?? '';
  if (!enabled || !rawNote || params.cartProducts.length === 0) {
    return {
      blockingIssues: [],
      posReviewFlags: [],
      hasBlockingIssue: false,
    };
  }

  const customSynonyms = params.config?.customSynonyms ?? [];
  const standaloneCandidates = (params.standaloneAddonProducts ?? []).filter(
    (p) => p.isAvailable !== false && p.price > 0,
  );
  const standaloneIndex = standaloneCandidates.map((p) => {
    const mergedBase = [
      ...new Set([
        ...extractModifierSearchPhrases(p.name, customSynonyms),
        ...extractModifierSearchPhrases(stripStandaloneAddonAffixes(p.name), customSynonyms),
      ]),
    ].sort((a, b) => b.split(' ').length - a.split(' ').length || b.length - a.length);
    const { phrases, autoAcronyms } = buildPaidPhrasesWithAutoInitials(mergedBase);
    return {
      product: p,
      phrases,
      autoAcronyms,
    };
  });

  const seenModIds = new Set<string>();
  const coveredPhrases = new Set<string>();
  const candidates: ClauseTargetCandidate[] = [];

  for (const entry of params.cartProducts) {
    const idx = buildProductNoteGuardIndex(entry.product, customSynonyms);
    const chosenSet = new Set<number>(
      Object.values(entry.selectedByGroup ?? {}).flat(),
    );
    for (const target of idx.paidTargets) {
      const dedupKey = `${target.modifierName.trim().toLowerCase()}:${target.extraPrice}`;
      if (seenModIds.has(dedupKey)) continue;
      seenModIds.add(dedupKey);
      for (const p of target.phrases) coveredPhrases.add(p);
      candidates.push({
        sourceProductName: entry.product.name,
        target,
        selectedQty: chosenSet.has(target.modifierId) ? 1 : 0,
      });
    }
  }

  for (const item of standaloneIndex) {
    if (!isStandaloneAddonMenuProduct(item.product)) continue;
    if (item.phrases.length === 0) continue;
    if (item.phrases.some((sp) => coveredPhrases.has(sp))) continue;
    candidates.push({
      sourceProductName: item.product.name,
      selectedQty: 0,
      requiresAdditiveOrQty: true,
      target: {
        groupId: -item.product.id,
        groupName: item.product.categoryName ?? 'Topping gọi thêm',
        groupMaxSelect: 10,
        groupIsSingleSelect: false,
        groupAllowQuantity: true,
        modifierId: -item.product.id,
        modifierName: item.product.name,
        extraPrice: item.product.price,
        isAvailable: item.product.isAvailable !== false,
        overlapsZeroPriceOrProductName: false,
        fromSlashModifier: item.product.name.includes('/'),
        phrases: item.phrases,
        ...(item.autoAcronyms ? { autoAcronyms: item.autoAcronyms } : {}),
      },
    });
  }

  const clauses = splitIntoClauses(rawNote);
  const blockingIssues: QrTakeawayNoteIssue[] = [];
  const posReviewFlags: QrPosNoteReviewFlag[] = [];
  let activeTakeawayListAdditive = false;

  for (const clause of clauses) {
    const rawFlags = detectClauseFlags(clause);
    const { clauseFlags, inheritedAdditive, hasNegOrRed } = computeListClauseContext(
      clause,
      rawFlags,
      activeTakeawayListAdditive,
    );

    const { hits, matchedAnyPaid, prepReviewFlags } = scanClauseForTargetHits(
      clause,
      clauseFlags,
      candidates,
    );

    activeTakeawayListAdditive = resolveNextListAdditiveState(
      clause,
      rawFlags,
      hasNegOrRed,
      inheritedAdditive,
      hits.length > 0 || matchedAnyPaid,
    );

    for (const flag of prepReviewFlags) {
      posReviewFlags.push(flag);
    }

    for (const hit of hits) {
      const { target, sourceProductName } = hit.candidate;
      const matchedStandalone =
        target.modifierId < 0
          ? standaloneIndex.find((cand) => cand.product.id === -target.modifierId)
          : standaloneIndex.find((cand) => cand.phrases.some((sp) => target.phrases.includes(sp)));
      blockingIssues.push({
        kind: target.isAvailable ? 'BLOCK_TAKEAWAY_CONVERT' : 'BLOCK_TAKEAWAY_OUT_OF_STOCK',
        sourceProductName,
        modifierName: target.modifierName,
        extraPrice: target.extraPrice,
        detectedQuantity: hit.detectedQty,
        matchedPhrase: hit.phrase,
        removeStart: hit.removeStart,
        removeEnd: hit.removeEnd,
        hasTrailingPrepContext: hit.hasTrailingPrepContext,
        prefixEnd: hit.prefixEnd,
        ...(hit.singleRemoveStart !== undefined ? { singleRemoveStart: hit.singleRemoveStart } : {}),
        ...(hit.singleRemoveEnd !== undefined ? { singleRemoveEnd: hit.singleRemoveEnd } : {}),
        standaloneProductId: matchedStandalone?.product.id ?? null,
        standaloneProductName: matchedStandalone?.product.name ?? null,
        standaloneProductPrice: matchedStandalone?.product.price ?? null,
      });
    }

    const flag = buildAmbiguousPosReviewFlag(
      clause,
      clauseFlags,
      matchedAnyPaid,
      'Ghi chú đơn mang về có yêu cầu gọi thêm',
    );
    if (flag) {
      posReviewFlags.push(flag);
    }
  }

  blockingIssues.sort((a, b) => a.removeStart - b.removeStart);

  return {
    blockingIssues,
    posReviewFlags,
    hasBlockingIssue: blockingIssues.length > 0,
  };
}

function hydrateSelectionMapForPosItem(
  product: QrNoteGuardProductLike,
  selections: ReadonlyArray<{ groupId: number; modifierId: number; quantity?: number; action?: string }>,
): { selectedByGroup: Record<number, number[]>; modifierQuantityById: Record<number, number> } {
  const selectedByGroup: Record<number, number[]> = {};
  const modifierQuantityById: Record<number, number> = {};

  for (const group of product.modifierGroups) {
    const groupSelections = selections.filter((s) => s.groupId === group.id);
    if (groupSelections.length > 0) {
      const chosen: number[] = [];
      for (const sel of groupSelections) {
        if (sel.action && sel.action !== 'SELECTED') continue;
        chosen.push(sel.modifierId);
        if (group.allowQuantity) {
          modifierQuantityById[sel.modifierId] = normalizeModifierQuantity(sel.quantity);
        }
      }
      selectedByGroup[group.id] = chosen;
    } else if (group.isAutoSelect || group.allowSubstitution) {
      selectedByGroup[group.id] = group.modifiers
        .filter((m) => m.isAvailable !== false)
        .map((m) => m.id);
    } else {
      const defaults = group.modifiers.filter((m) => m.isDefaultChecked).map((m) => m.id);
      if (defaults.length > 0) {
        selectedByGroup[group.id] = defaults;
      }
    }
  }

  return { selectedByGroup, modifierQuantityById };
}

function stripTakeawayHeaderLines(rawOrderNote: string): string {
  return rawOrderNote
    .split(/\r?\n/)
    .filter((line) => !/^(?:Khách\s*hàng|SĐT|Số\s*điện\s*thoại)\s*:/i.test(line.trim()))
    .join('\n')
    .trim();
}

/**
 * Computes non-intrusive cashier review flags for QR orders on Desktop POS and Touch POS
 * without adding extra database columns or modifying existing API payloads.
 */
export function analyzePosOrderNoteFlags(params: {
  order: {
    orderSource: string;
    orderType: string;
    status: string;
    note?: string | null;
    items: ReadonlyArray<{
      id: number;
      productId: number;
      name: string;
      kitchenStatus: string;
      itemNote: string | null;
      modifierSelections?: ReadonlyArray<{
        groupId: number;
        modifierId: number;
        quantity?: number;
        action?: string;
      }>;
    }>;
  };
  productsById: ReadonlyMap<number, QrNoteGuardProductLike>;
  config?: Partial<QrNoteGuardSettings>;
}): PosOrderNoteFlagsResult {
  const empty: PosOrderNoteFlagsResult = {
    hasAnyFlag: false,
    flaggedCount: 0,
    itemFlagsById: {},
    orderNoteReasons: [],
  };

  if (params.order.orderSource !== 'QR_CODE') return empty;
  if (params.order.status !== 'PENDING' && params.order.status !== 'SERVING') return empty;

  const itemFlagsById: Record<number, PosOrderNoteItemFlag> = {};
  const cartProducts: Array<{
    product: QrNoteGuardProductLike;
    selectedByGroup: Record<number, number[]>;
  }> = [];

  for (const item of params.order.items) {
    if (item.kitchenStatus !== 'NEW') continue;
    const product = params.productsById.get(item.productId);
    if (!product) continue;

    const { selectedByGroup, modifierQuantityById } = hydrateSelectionMapForPosItem(
      product,
      item.modifierSelections ?? [],
    );
    cartProducts.push({ product, selectedByGroup });

    if (!item.itemNote || !item.itemNote.trim()) continue;
    const analysis = analyzeQrItemNote({
      product,
      itemNote: item.itemNote,
      selectedByGroup,
      modifierQuantityById,
      config: params.config,
    });

    const allModifierIssues = [...analysis.blockingIssues, ...analysis.softSuggestions];
    if (allModifierIssues.length === 0 && analysis.posReviewFlags.length === 0) {
      continue;
    }

    const reasons: string[] = [
      ...allModifierIssues.map((issue) => {
        const label = formatModifierLabel(issue.modifierName, issue.detectedQuantity);
        return issue.kind === 'SOFT_INCREASE_QTY'
          ? `Khách ghi "${label}" (đã chọn x${issue.currentSelectedQty})`
          : `Nghi vấn gọi thêm "${label}" (+${issue.extraPrice.toLocaleString('vi-VN')}đ)`;
      }),
      ...analysis.posReviewFlags.map((flag) => flag.reason),
    ];

    itemFlagsById[item.id] = {
      orderItemId: item.id,
      itemName: item.name,
      itemNote: item.itemNote,
      summary: reasons[0] ?? 'Kiểm tra ghi chú gọi thêm',
      reasons,
      suggestedItems: allModifierIssues
        .filter((issue) => issue.modifierId > 0)
        .map((issue) => ({
          groupId: issue.groupId,
          modifierId: issue.modifierId,
          modifierName: issue.modifierName,
          extraPrice: issue.extraPrice,
          detectedQuantity: issue.detectedQuantity,
          isAvailable: issue.kind !== 'BLOCK_OUT_OF_STOCK',
        })),
    };
  }

  const orderNoteReasons: string[] = [];
  const cleanedOrderNote = params.order.note ? stripTakeawayHeaderLines(params.order.note) : '';
  if (cleanedOrderNote && cartProducts.length > 0) {
    const standaloneAddons = [...params.productsById.values()].filter(isStandaloneAddonMenuProduct);
    const takeawayCheck = analyzeQrTakeawayNote({
      note: cleanedOrderNote,
      cartProducts,
      standaloneAddonProducts: standaloneAddons,
      config: params.config,
    });
    for (const issue of takeawayCheck.blockingIssues) {
      const label = formatModifierLabel(issue.modifierName, issue.detectedQuantity);
      orderNoteReasons.push(`Ghi chú đơn có "${label}" (+${issue.extraPrice.toLocaleString('vi-VN')}đ)`);
    }
    for (const flag of takeawayCheck.posReviewFlags) {
      orderNoteReasons.push(flag.reason);
    }
  }

  const flaggedItemCount = Object.keys(itemFlagsById).length;
  const flaggedCount = flaggedItemCount + (orderNoteReasons.length > 0 ? 1 : 0);

  return {
    hasAnyFlag: flaggedCount > 0,
    flaggedCount,
    itemFlagsById,
    orderNoteReasons,
  };
}

function cloneSelectedByGroup(
  map: Record<number, number[]>,
): Record<number, number[]> {
  const out: Record<number, number[]> = {};
  for (const [k, ids] of Object.entries(map)) {
    out[Number(k)] = [...ids];
  }
  return out;
}

function areModifierSelectionsEqual(
  aSel: Record<number, number[]>,
  aQty: Record<number, number>,
  bSel: Record<number, number[]>,
  bQty: Record<number, number>,
): boolean {
  const keysA = Object.keys(aSel).filter((k) => (aSel[Number(k)]?.length ?? 0) > 0);
  const keysB = Object.keys(bSel).filter((k) => (bSel[Number(k)]?.length ?? 0) > 0);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    const gId = Number(key);
    const listA = aSel[gId] ?? [];
    const listB = bSel[gId] ?? [];
    if (listA.length !== listB.length) return false;
    for (const id of listA) {
      if (!listB.includes(id)) return false;
      if ((aQty[id] ?? 1) !== (bQty[id] ?? 1)) return false;
    }
  }
  return true;
}

/**
 * Pure, deterministic state-machine helper that reconciles note-driven auto-selection with
 * manual checkbox/radio selections:
 * - Strips prior auto-applied deltas to recover the user's true manual selection baseline
 * - Auto-selects unique paid modifiers (exact, synonym, 3+ char acronym, or safe unique partial head-word)
 * - Respects `manuallyRejectedModifierIds`, radio conflicts, group `maxSelect` headroom, and `BLOCK_AMBIGUOUS`
 * - Automatically reverts only the auto-added delta when note keywords are edited away or negated
 */
export function reconcileQrAutoSelectedModifiers(params: {
  product: QrNoteGuardProductLike;
  index?: ProductNoteGuardIndex;
  itemNote: string | null | undefined;
  selectedByGroup: Record<number, number[]>;
  modifierQuantityById?: Record<number, number>;
  prevAutoAppliedByModifierId?: Record<number, QrAutoAppliedModifierRecord>;
  manuallyRejectedModifierIds?: readonly number[];
  config?: Partial<QrNoteGuardSettings>;
}): ReconcileQrAutoSelectResult {
  const index =
    params.index ??
    buildProductNoteGuardIndex(params.product, params.config?.customSynonyms ?? []);
  const groupById =
    index.groupById ?? new Map(params.product.modifierGroups.map((g) => [g.id, g]));
  const currentSelected = params.selectedByGroup;
  const currentQtyMap = params.modifierQuantityById ?? {};
  const prevAuto = params.prevAutoAppliedByModifierId ?? {};

  // 1. Reconstruct manual baseline by subtracting previously auto-applied additions only
  const baseSelected = cloneSelectedByGroup(currentSelected);
  const baseQty: Record<number, number> = { ...currentQtyMap };

  for (const record of Object.values(prevAuto)) {
    const chosen = baseSelected[record.groupId] ?? [];
    if (!chosen.includes(record.modifierId)) {
      continue;
    }
    if (record.groupIsSingleSelect) {
      baseSelected[record.groupId] =
        record.previousSingleSelectId != null ? [record.previousSingleSelectId] : [];
      delete baseQty[record.modifierId];
      continue;
    }
    const group = groupById.get(record.groupId);
    if (group?.allowQuantity) {
      const existingQty = normalizeModifierQuantity(baseQty[record.modifierId]);
      const manualRemaining = existingQty - record.addedQty;
      if (manualRemaining <= 0) {
        baseSelected[record.groupId] = chosen.filter((id) => id !== record.modifierId);
        delete baseQty[record.modifierId];
      } else {
        baseQty[record.modifierId] = manualRemaining;
      }
    } else {
      baseSelected[record.groupId] = chosen.filter((id) => id !== record.modifierId);
      delete baseQty[record.modifierId];
    }
  }

  const enabled = params.config?.enabled ?? true;
  const rawNote = params.itemNote?.trim() ?? '';
  if (!enabled || !rawNote) {
    return {
      selectedByGroup: baseSelected,
      modifierQuantityById: baseQty,
      autoAppliedByModifierId: {},
      manuallyRejectedModifierIds: [],
      autoSelectedItems: [],
      analysis: {
        blockingIssues: [],
        softSuggestions: [],
        posReviewFlags: [],
        hasBlockingIssue: false,
      },
      selectionChanged: !areModifierSelectionsEqual(
        currentSelected,
        currentQtyMap,
        baseSelected,
        baseQty,
      ),
    };
  }

  // 2. Analyze against manual baseline
  const baselineAnalysis = analyzeQrItemNote({
    product: params.product,
    index,
    itemNote: rawNote,
    selectedByGroup: baseSelected,
    modifierQuantityById: baseQty,
    config: params.config,
  });

  // Prune manual rejections to only items still mentioned as convertible in the current note
  const mentionedConvertibleIds = new Set<number>();
  const radioCandidateMap = new Map<number, Set<number>>();

  for (const issue of baselineAnalysis.blockingIssues) {
    if (issue.kind === 'BLOCK_CONVERT' && issue.modifierId > 0) {
      mentionedConvertibleIds.add(issue.modifierId);
      if (issue.groupIsSingleSelect) {
        const set = radioCandidateMap.get(issue.groupId) ?? new Set<number>();
        set.add(issue.modifierId);
        radioCandidateMap.set(issue.groupId, set);
      }
    }
  }
  for (const soft of baselineAnalysis.softSuggestions) {
    if (soft.groupAllowQuantity && !soft.limitReached && soft.modifierId > 0) {
      mentionedConvertibleIds.add(soft.modifierId);
    }
  }

  const nextRejectedSet = new Set<number>(
    (params.manuallyRejectedModifierIds ?? []).filter((id) => mentionedConvertibleIds.has(id)),
  );
  const conflictingRadioGroupIds = new Set<number>();
  for (const [gId, modIds] of radioCandidateMap.entries()) {
    if (modIds.size >= 2) conflictingRadioGroupIds.add(gId);
  }

  // 3. Aggregate eligible auto-additions bounded by group capacity
  const nextSelected = cloneSelectedByGroup(baseSelected);
  const nextQty: Record<number, number> = { ...baseQty };
  const nextAuto: Record<number, QrAutoAppliedModifierRecord> = {};

  const desiredQtyByModifierId = new Map<
    number,
    { issue: QrItemNoteIssue; totalDesired: number; isManualUpgrade: boolean }
  >();

  for (const issue of baselineAnalysis.blockingIssues) {
    if (issue.kind !== 'BLOCK_CONVERT' || issue.modifierId <= 0) continue;
    if (nextRejectedSet.has(issue.modifierId)) continue;
    if (issue.groupIsSingleSelect && conflictingRadioGroupIds.has(issue.groupId)) continue;
    const prev = desiredQtyByModifierId.get(issue.modifierId);
    const inc = issue.groupAllowQuantity ? Math.max(1, issue.detectedQuantity) : 1;
    desiredQtyByModifierId.set(issue.modifierId, {
      issue,
      totalDesired: prev ? prev.totalDesired + inc : inc,
      isManualUpgrade: false,
    });
  }

  for (const soft of baselineAnalysis.softSuggestions) {
    if (!soft.groupAllowQuantity || soft.limitReached || soft.modifierId <= 0) continue;
    if (nextRejectedSet.has(soft.modifierId)) continue;
    const prev = desiredQtyByModifierId.get(soft.modifierId);
    if (!prev) {
      desiredQtyByModifierId.set(soft.modifierId, {
        issue: soft,
        totalDesired: Math.max(soft.currentSelectedQty, soft.detectedQuantity),
        isManualUpgrade: true,
      });
    }
  }

  for (const { issue, totalDesired } of desiredQtyByModifierId.values()) {
    const group = groupById.get(issue.groupId);
    if (!group) continue;
    const mod = group.modifiers.find((m) => m.id === issue.modifierId);
    if (!mod || mod.isAvailable === false) continue;

    if (issue.groupIsSingleSelect) {
      const prevIds = nextSelected[group.id] ?? [];
      const prevSingleId = prevIds[0] ?? null;
      nextSelected[group.id] = [mod.id];
      delete nextQty[mod.id];
      nextAuto[mod.id] = {
        groupId: group.id,
        modifierId: mod.id,
        modifierName: mod.name,
        extraPrice: mod.extraPrice,
        addedQty: 1,
        groupIsSingleSelect: true,
        previousSingleSelectId: prevSingleId,
      };
      continue;
    }

    const used = getGroupUsedCapacity(group, nextSelected, nextQty);
    const headroom = Math.max(0, group.maxSelect - used);
    if (headroom <= 0) continue;

    const currentChosen = nextSelected[group.id] ?? [];
    const alreadyChosen = currentChosen.includes(mod.id);

    if (group.allowQuantity) {
      const manualBaseQty = alreadyChosen ? normalizeModifierQuantity(nextQty[mod.id]) : 0;
      const neededDelta = Math.max(0, totalDesired - manualBaseQty);
      const addQty = Math.min(headroom, neededDelta);
      if (addQty <= 0) continue;
      if (!alreadyChosen) {
        nextSelected[group.id] = [...currentChosen, mod.id];
      }
      nextQty[mod.id] = manualBaseQty + addQty;
      nextAuto[mod.id] = {
        groupId: group.id,
        modifierId: mod.id,
        modifierName: mod.name,
        extraPrice: mod.extraPrice,
        addedQty: addQty,
        groupIsSingleSelect: false,
        previousSingleSelectId: null,
      };
    } else if (!alreadyChosen) {
      nextSelected[group.id] = [...currentChosen, mod.id];
      nextAuto[mod.id] = {
        groupId: group.id,
        modifierId: mod.id,
        modifierName: mod.name,
        extraPrice: mod.extraPrice,
        addedQty: 1,
        groupIsSingleSelect: false,
        previousSingleSelectId: null,
      };
    }
  }

  // 4. Re-analyze against the reconciled selections so blockingIssues reflects only unresolved items
  const finalAnalysis = analyzeQrItemNote({
    product: params.product,
    index,
    itemNote: rawNote,
    selectedByGroup: nextSelected,
    modifierQuantityById: nextQty,
    config: params.config,
  });

  return {
    selectedByGroup: nextSelected,
    modifierQuantityById: nextQty,
    autoAppliedByModifierId: nextAuto,
    manuallyRejectedModifierIds: [...nextRejectedSet],
    autoSelectedItems: Object.values(nextAuto),
    analysis: finalAnalysis,
    selectionChanged: !areModifierSelectionsEqual(
      currentSelected,
      currentQtyMap,
      nextSelected,
      nextQty,
    ),
  };
}
