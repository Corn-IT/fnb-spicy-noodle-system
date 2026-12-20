const VN_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour12: false,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

function parseVietnamParts(value: string): { time: string; date: string } | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = VN_DATE_TIME_FORMATTER.formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return {
    time: `${hour}:${get('minute')}:${get('second')}`,
    date: `${get('day')}/${get('month')}/${get('year')}`,
  };
}

export function formatPrintTime(value: string): string {
  const parts = parseVietnamParts(value);
  if (!parts) return value;
  return `${parts.time} ${parts.date}`;
}

export interface ReceiptInOutFormatResult {
  lines: string[];
  isSameDay: boolean;
}

/**
 * Formats check-in / check-out lines for thermal slips in Asia/Ho_Chi_Minh (+07:00):
 * - Same DD/MM/YYYY: 1 line `In: HH:mm:ss - Out: HH:mm:ss - DD/MM/YYYY`
 * - Different DD/MM/YYYY: 2 lines with `In` strictly above `Out`
 */
export function formatReceiptInOutLines(inIso: string, outIso: string): ReceiptInOutFormatResult {
  const inParts = parseVietnamParts(inIso);
  const outParts = parseVietnamParts(outIso);

  if (inParts && outParts && inParts.date === outParts.date) {
    return {
      lines: [`In: ${inParts.time} - Out: ${outParts.time} - ${inParts.date}`],
      isSameDay: true,
    };
  }

  return {
    lines: [
      `In: ${inParts ? `${inParts.time} ${inParts.date}` : inIso}`,
      `Out: ${outParts ? `${outParts.time} ${outParts.date}` : outIso}`,
    ],
    isSameDay: false,
  };
}

export interface ReceiptContactLineInput {
  address?: string | null;
  phone?: string | null;
  showAddress: boolean;
  showPhone: boolean;
}

/**
 * Merges receipt address & phone into a single centered line separated by ` | `.
 * Never duplicates `ĐC:` because `store_settings.receipt.address` already stores it verbatim.
 */
export function formatReceiptContactLine({
  address,
  phone,
  showAddress,
  showPhone,
}: ReceiptContactLineInput): string | null {
  const addressText = showAddress ? (address ?? '').trim() : '';
  const trimmedPhone = (phone ?? '').trim();
  const phoneText = showPhone && trimmedPhone ? `ĐT: ${trimmedPhone}` : '';
  const parts = [addressText, phoneText].filter(Boolean);
  return parts.length > 0 ? parts.join(' | ') : null;
}
