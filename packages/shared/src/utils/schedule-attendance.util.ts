export const MAX_PART_TIME_SEGMENTS = 4;

export const TIME_24H_REGEX = /^([01]?\d|2[0-3]):[0-5]\d$/;

export interface ScheduleTimeSegmentLike {
  startTime: string;
  endTime: string;
}

export interface ScheduleAttendanceLike {
  startTime?: string;
  endTime?: string;
  segments?: readonly ScheduleTimeSegmentLike[];
}

export type ScheduleTimeSegmentErrorCode =
  | 'MULTIPLE_NOT_ALLOWED'
  | 'MAX_SEGMENTS'
  | 'INVALID_FORMAT'
  | 'ZERO_DURATION'
  | 'OVERLAP'
  | 'EXCEEDS_24H';

export type ScheduleTimeSegmentValidationResult =
  | {
      valid: true;
      normalizedSegments: ScheduleTimeSegmentLike[];
      totalMinutes: number;
    }
  | {
      valid: false;
      code: ScheduleTimeSegmentErrorCode;
      message: string;
    };

export function isFullTimeScheduleSlot(timeSlot: string): boolean {
  return timeSlot.toLowerCase().includes('full');
}

export function normalizeTime24(value?: string): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
  if (!match) return undefined;
  const hour = match[1]!.padStart(2, '0');
  const minute = match[2]!;
  return `${hour}:${minute}`;
}

export function parseTime24Minutes(value?: string): number | null {
  const normalized = normalizeTime24(value);
  if (!normalized) return null;
  const [hStr, mStr] = normalized.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function computeSegmentDurationMinutes(startTime?: string, endTime?: string): number {
  const start = parseTime24Minutes(startTime);
  const end = parseTime24Minutes(endTime);
  if (start === null || end === null || start === end) return 0;
  return end > start ? end - start : end - start + 24 * 60;
}

export function extractScheduleTimeSegments(
  entry?: ScheduleAttendanceLike | null,
): ScheduleTimeSegmentLike[] {
  if (!entry) return [];
  if (Array.isArray(entry.segments) && entry.segments.length > 0) {
    return entry.segments.map((seg) => ({
      startTime: normalizeTime24(seg.startTime) ?? seg.startTime.trim(),
      endTime: normalizeTime24(seg.endTime) ?? seg.endTime.trim(),
    }));
  }
  const hasStart = typeof entry.startTime === 'string' && entry.startTime.trim().length > 0;
  const hasEnd = typeof entry.endTime === 'string' && entry.endTime.trim().length > 0;
  if (hasStart || hasEnd) {
    const startRaw = entry.startTime?.trim() ?? '';
    const endRaw = entry.endTime?.trim() ?? '';
    return [
      {
        startTime: normalizeTime24(startRaw) ?? startRaw,
        endTime: normalizeTime24(endRaw) ?? endRaw,
      },
    ];
  }
  return [];
}

export function sortScheduleTimeSegments(
  segments: readonly ScheduleTimeSegmentLike[],
): ScheduleTimeSegmentLike[] {
  return [...segments]
    .map((seg) => ({
      startTime: normalizeTime24(seg.startTime) ?? seg.startTime.trim(),
      endTime: normalizeTime24(seg.endTime) ?? seg.endTime.trim(),
    }))
    .sort((a, b) => {
      const sa = parseTime24Minutes(a.startTime) ?? Number.MAX_SAFE_INTEGER;
      const sb = parseTime24Minutes(b.startTime) ?? Number.MAX_SAFE_INTEGER;
      if (sa !== sb) return sa - sb;
      const ea = parseTime24Minutes(a.endTime) ?? Number.MAX_SAFE_INTEGER;
      const eb = parseTime24Minutes(b.endTime) ?? Number.MAX_SAFE_INTEGER;
      return ea - eb;
    });
}

export function validateScheduleTimeSegments(
  segments: readonly ScheduleTimeSegmentLike[],
  options?: { allowMultiple?: boolean; maxSegments?: number },
): ScheduleTimeSegmentValidationResult {
  const allowMultiple = options?.allowMultiple ?? true;
  const maxSegments = options?.maxSegments ?? MAX_PART_TIME_SEGMENTS;

  if (!allowMultiple && segments.length > 1) {
    return {
      valid: false,
      code: 'MULTIPLE_NOT_ALLOWED',
      message: 'Ca Full-time chỉ hỗ trợ tối đa 1 khung giờ tuỳ biến',
    };
  }

  if (segments.length > maxSegments) {
    return {
      valid: false,
      code: 'MAX_SEGMENTS',
      message: `Tối đa ${maxSegments} khung giờ trong cùng một ca`,
    };
  }

  const parsedSegments: Array<{
    startTime: string;
    endTime: string;
    startMin: number;
    endMin: number;
    endAdj: number;
  }> = [];

  for (const seg of segments) {
    const normStart = normalizeTime24(seg.startTime);
    const normEnd = normalizeTime24(seg.endTime);
    const startMin = parseTime24Minutes(normStart);
    const endMin = parseTime24Minutes(normEnd);
    if (!normStart || !normEnd || startMin === null || endMin === null) {
      return {
        valid: false,
        code: 'INVALID_FORMAT',
        message: 'Giờ bắt đầu và giờ kết thúc phải đúng định dạng HH:mm',
      };
    }
    if (startMin === endMin) {
      return {
        valid: false,
        code: 'ZERO_DURATION',
        message: 'Giờ bắt đầu và giờ kết thúc không được trùng nhau (0 phút)',
      };
    }
    parsedSegments.push({
      startTime: normStart,
      endTime: normEnd,
      startMin,
      endMin,
      endAdj: endMin > startMin ? endMin : endMin + 24 * 60,
    });
  }

  parsedSegments.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  for (let i = 0; i < parsedSegments.length - 1; i++) {
    const current = parsedSegments[i]!;
    const next = parsedSegments[i + 1]!;
    if (current.endAdj > next.startMin) {
      return {
        valid: false,
        code: 'OVERLAP',
        message: 'Các khung giờ làm việc không được chồng lấn nhau',
      };
    }
  }

  if (parsedSegments.length >= 2) {
    const first = parsedSegments[0]!;
    const last = parsedSegments[parsedSegments.length - 1]!;
    if (last.endMin < last.startMin && last.endAdj > first.startMin + 24 * 60) {
      return {
        valid: false,
        code: 'OVERLAP',
        message: 'Khung giờ qua đêm không được chồng sang khung giờ đầu ngày',
      };
    }
  }

  const totalMinutes = parsedSegments.reduce((sum, seg) => sum + (seg.endAdj - seg.startMin), 0);
  if (totalMinutes > 24 * 60) {
    return {
      valid: false,
      code: 'EXCEEDS_24H',
      message: 'Tổng thời lượng trong một ngày không được vượt quá 24 giờ',
    };
  }

  return {
    valid: true,
    normalizedSegments: parsedSegments.map(({ startTime, endTime }) => ({ startTime, endTime })),
    totalMinutes,
  };
}

export function computeAttendanceTotalMinutes(entry?: ScheduleAttendanceLike | null): number {
  const segments = extractScheduleTimeSegments(entry);
  return segments.reduce(
    (sum, seg) => sum + computeSegmentDurationMinutes(seg.startTime, seg.endTime),
    0,
  );
}

export function formatScheduleSegmentsText(
  segments: readonly ScheduleTimeSegmentLike[],
  separator = ', ',
  dash = '-',
): string {
  return segments
    .filter((seg) => Boolean(seg.startTime?.trim() || seg.endTime?.trim()))
    .map((seg) => `${seg.startTime?.trim() || '--:--'}${dash}${seg.endTime?.trim() || '--:--'}`)
    .join(separator);
}

export function formatScheduleHoursVi(totalMinutes: number): string {
  const hours = Math.round((totalMinutes / 60) * 100) / 100;
  const formatted = Number.isInteger(hours)
    ? String(hours)
    : hours.toFixed(2).replace(/\.?0+$/, '');
  return `${formatted} giờ`;
}

function formatMinutesHHmm(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h = String(Math.floor(normalized / 60)).padStart(2, '0');
  const m = String(normalized % 60).padStart(2, '0');
  return `${h}:${m}`;
}

export function suggestNextScheduleSegment(
  existing: readonly ScheduleTimeSegmentLike[],
): ScheduleTimeSegmentLike {
  const candidates: ScheduleTimeSegmentLike[] = [{ startTime: '15:00', endTime: '18:00' }];

  const sorted = sortScheduleTimeSegments(existing);
  const last = sorted[sorted.length - 1];
  const lastEnd = last ? parseTime24Minutes(last.endTime) : null;
  if (lastEnd !== null) {
    const startAfterGap = lastEnd + 60;
    if (startAfterGap < 24 * 60) {
      candidates.push({
        startTime: formatMinutesHHmm(startAfterGap),
        endTime: formatMinutesHHmm(Math.min(startAfterGap + 120, 23 * 60)),
      });
    }
    candidates.push({
      startTime: formatMinutesHHmm(lastEnd),
      endTime: formatMinutesHHmm(lastEnd + 120),
    });
  }

  for (let h = 8; h <= 23; h++) {
    for (const durationHours of [3, 2, 1]) {
      const startMin = h * 60;
      const endMin = (startMin + durationHours * 60) % 1440;
      candidates.push({
        startTime: formatMinutesHHmm(startMin),
        endTime: formatMinutesHHmm(endMin),
      });
    }
  }

  for (const candidate of candidates) {
    if (
      candidate.startTime !== candidate.endTime &&
      validateScheduleTimeSegments([...existing, candidate], {
        allowMultiple: true,
        maxSegments: MAX_PART_TIME_SEGMENTS,
      }).valid
    ) {
      return candidate;
    }
  }

  return { startTime: '18:00', endTime: '20:00' };
}
