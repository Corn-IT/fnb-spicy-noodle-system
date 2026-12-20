import { describe, expect, it } from 'vitest';
import {
  BulkSaveScheduleRequestSchema,
  MAX_PART_TIME_SEGMENTS,
  ScheduleCellSchema,
  computeAttendanceTotalMinutes,
  computeSegmentDurationMinutes,
  extractScheduleTimeSegments,
  formatScheduleHoursVi,
  formatScheduleSegmentsText,
  normalizeTime24,
  sortScheduleTimeSegments,
  suggestNextScheduleSegment,
  validateScheduleTimeSegments,
} from '../index';

describe('schedule-attendance.util & ScheduleCellSchema multi-segment validation', () => {
  it('normalizes 24h strings and computes exact segment minutes including overnight', () => {
    expect(normalizeTime24('8:00')).toBe('08:00');
    expect(normalizeTime24('23:59')).toBe('23:59');
    expect(normalizeTime24('24:00')).toBeUndefined();
    expect(normalizeTime24('bad')).toBeUndefined();

    expect(computeSegmentDurationMinutes('09:00', '12:00')).toBe(180);
    expect(computeSegmentDurationMinutes('21:00', '01:00')).toBe(240);
    expect(computeSegmentDurationMinutes('09:00', '09:00')).toBe(0);
    expect(computeSegmentDurationMinutes('bad', '12:00')).toBe(0);
  });

  it('extracts and sorts multi-segment entries and preserves legacy single-segment fallback', () => {
    expect(extractScheduleTimeSegments({ startTime: '8:00', endTime: '12:00' })).toEqual([
      { startTime: '08:00', endTime: '12:00' },
    ]);
    expect(
      extractScheduleTimeSegments({
        startTime: '08:00',
        endTime: '12:00',
        segments: [
          { startTime: '15:00', endTime: '18:00' },
          { startTime: '09:00', endTime: '12:00' },
        ],
      }),
    ).toEqual([
      { startTime: '15:00', endTime: '18:00' },
      { startTime: '09:00', endTime: '12:00' },
    ]);
    expect(
      sortScheduleTimeSegments([
        { startTime: '15:00', endTime: '18:00' },
        { startTime: '9:00', endTime: '12:00' },
      ]),
    ).toEqual([
      { startTime: '09:00', endTime: '12:00' },
      { startTime: '15:00', endTime: '18:00' },
    ]);
  });

  it('accepts 1-4 valid non-overlapping segments, touching boundaries, and overnight last segment', () => {
    const splitTwo = validateScheduleTimeSegments([
      { startTime: '15:00', endTime: '18:00' },
      { startTime: '09:00', endTime: '12:00' },
    ]);
    expect(splitTwo).toEqual({
      valid: true,
      normalizedSegments: [
        { startTime: '09:00', endTime: '12:00' },
        { startTime: '15:00', endTime: '18:00' },
      ],
      totalMinutes: 360,
    });

    const touching = validateScheduleTimeSegments([
      { startTime: '09:00', endTime: '12:00' },
      { startTime: '12:00', endTime: '15:00' },
    ]);
    expect(touching.valid).toBe(true);
    if (touching.valid) expect(touching.totalMinutes).toBe(360);

    const overnightLast = validateScheduleTimeSegments([
      { startTime: '09:00', endTime: '12:00' },
      { startTime: '21:00', endTime: '01:00' },
    ]);
    expect(overnightLast.valid).toBe(true);
    if (overnightLast.valid) expect(overnightLast.totalMinutes).toBe(420);

    const fourSegments = validateScheduleTimeSegments([
      { startTime: '07:00', endTime: '09:00' },
      { startTime: '10:00', endTime: '12:00' },
      { startTime: '14:00', endTime: '16:00' },
      { startTime: '18:00', endTime: '20:00' },
    ]);
    expect(fourSegments.valid).toBe(true);
    if (fourSegments.valid) expect(fourSegments.totalMinutes).toBe(480);

    const oddMinutes = computeAttendanceTotalMinutes({
      segments: [
        { startTime: '09:00', endTime: '09:20' },
        { startTime: '10:00', endTime: '10:20' },
        { startTime: '11:00', endTime: '11:20' },
      ],
    });
    expect(oddMinutes).toBe(60);
    expect(formatScheduleHoursVi(oddMinutes)).toBe('1 giờ');
    expect(formatScheduleHoursVi(270)).toBe('4.5 giờ');
    expect(
      formatScheduleSegmentsText([
        { startTime: '09:00', endTime: '12:00' },
        { startTime: '15:00', endTime: '18:00' },
      ]),
    ).toBe('09:00-12:00, 15:00-18:00');
  });

  it('rejects Full-time multi-segment, >4 segments, 0-minute, overlap, early overnight, and wrap-around overlap', () => {
    expect(
      validateScheduleTimeSegments(
        [
          { startTime: '09:00', endTime: '12:00' },
          { startTime: '15:00', endTime: '18:00' },
        ],
        { allowMultiple: false },
      ),
    ).toMatchObject({ valid: false, code: 'MULTIPLE_NOT_ALLOWED' });

    expect(
      validateScheduleTimeSegments([
        { startTime: '06:00', endTime: '07:00' },
        { startTime: '08:00', endTime: '09:00' },
        { startTime: '10:00', endTime: '11:00' },
        { startTime: '12:00', endTime: '13:00' },
        { startTime: '14:00', endTime: '15:00' },
      ]),
    ).toMatchObject({ valid: false, code: 'MAX_SEGMENTS' });

    expect(
      validateScheduleTimeSegments([{ startTime: '09:00', endTime: '09:00' }]),
    ).toMatchObject({ valid: false, code: 'ZERO_DURATION' });

    expect(
      validateScheduleTimeSegments([
        { startTime: '09:00', endTime: '13:00' },
        { startTime: '12:00', endTime: '16:00' },
      ]),
    ).toMatchObject({ valid: false, code: 'OVERLAP' });

    // Earlier segment crosses midnight -> overlaps next segment
    expect(
      validateScheduleTimeSegments([
        { startTime: '10:00', endTime: '02:00' },
        { startTime: '15:00', endTime: '18:00' },
      ]),
    ).toMatchObject({ valid: false, code: 'OVERLAP' });

    // Last segment crosses midnight and wraps into first segment next day
    expect(
      validateScheduleTimeSegments([
        { startTime: '09:00', endTime: '12:00' },
        { startTime: '22:00', endTime: '10:00' },
      ]),
    ).toMatchObject({ valid: false, code: 'OVERLAP' });

    expect(
      validateScheduleTimeSegments([{ startTime: '25:00', endTime: '12:00' }]),
    ).toMatchObject({ valid: false, code: 'INVALID_FORMAT' });

    // Exceeds 24h total duration when segments wrap past 24h (e.g. 00:00->12:00 + 12:00->00:00 valid = 24h; 00:00->12:00 + 12:00->00:30 overlaps)
    expect(
      validateScheduleTimeSegments([
        { startTime: '00:00', endTime: '12:00' },
        { startTime: '12:00', endTime: '00:00' },
      ]),
    ).toMatchObject({ valid: true, totalMinutes: 1440 });

    // Edge inputs: empty/null/partial segments, invalid sorting, and fallback suggestion when schedule is full
    expect(extractScheduleTimeSegments(null)).toEqual([]);
    expect(extractScheduleTimeSegments(undefined)).toEqual([]);
    expect(extractScheduleTimeSegments({})).toEqual([]);
    expect(extractScheduleTimeSegments({ startTime: '08:00' })).toEqual([{ startTime: '08:00', endTime: '' }]);
    expect(extractScheduleTimeSegments({ endTime: '12:00' })).toEqual([{ startTime: '', endTime: '12:00' }]);
    expect(extractScheduleTimeSegments({ startTime: 'bad', endTime: 'worse' })).toEqual([
      { startTime: 'bad', endTime: 'worse' },
    ]);
    expect(
      sortScheduleTimeSegments([
        { startTime: 'bad', endTime: '12:00' },
        { startTime: '09:00', endTime: 'bad' },
        { startTime: '09:00', endTime: '11:00' },
        { startTime: '09:00', endTime: '10:00' },
      ]),
    ).toHaveLength(4);
    expect(
      formatScheduleSegmentsText([
        { startTime: '', endTime: '' },
        { startTime: '09:00', endTime: '' },
        { startTime: '', endTime: '12:00' },
      ]),
    ).toBe('09:00---:--, --:---12:00');
  });

  it('suggests non-overlapping follow-up segments', () => {
    const afterMorning = suggestNextScheduleSegment([{ startTime: '09:00', endTime: '12:00' }]);
    expect(afterMorning).toEqual({ startTime: '15:00', endTime: '18:00' });

    const afterSplit = suggestNextScheduleSegment([
      { startTime: '09:00', endTime: '12:00' },
      { startTime: '15:00', endTime: '18:00' },
    ]);
    expect(
      validateScheduleTimeSegments([
        { startTime: '09:00', endTime: '12:00' },
        { startTime: '15:00', endTime: '18:00' },
        afterSplit,
      ]).valid,
    ).toBe(true);

    // Covers gap-scan & fallback when 15:00-18:00 and late evening are occupied
    const crowded = suggestNextScheduleSegment([
      { startTime: '15:00', endTime: '18:00' },
      { startTime: '18:00', endTime: '23:00' },
      { startTime: '23:00', endTime: '08:00' },
    ]);
    expect(crowded.startTime).not.toBe(crowded.endTime);

    const completelyFull = suggestNextScheduleSegment([
      { startTime: '00:00', endTime: '12:00' },
      { startTime: '12:00', endTime: '00:00' },
    ]);
    expect(completelyFull).toEqual({ startTime: '18:00', endTime: '20:00' });

    const emptyStart = suggestNextScheduleSegment([]);
    expect(emptyStart).toEqual({ startTime: '15:00', endTime: '18:00' });
  });

  it('enforces multi-segment rules inside ScheduleCellSchema and BulkSaveScheduleRequestSchema', () => {
    expect(
      ScheduleCellSchema.safeParse({
        dayOfWeek: 0,
        timeSlot: 'Part-time',
        employeeIds: [1],
        attendances: [
          {
            employeeId: 1,
            mode: 'CUSTOM_HOURS',
            startTime: '09:00',
            endTime: '12:00',
            segments: [
              { startTime: '09:00', endTime: '12:00' },
              { startTime: '15:00', endTime: '18:00' },
            ],
          },
        ],
      }).success,
    ).toBe(true);

    // Full-time rejects > 1 segment
    expect(
      ScheduleCellSchema.safeParse({
        dayOfWeek: 0,
        timeSlot: 'Full-time',
        employeeIds: [1],
        attendances: [
          {
            employeeId: 1,
            mode: 'CUSTOM_HOURS',
            segments: [
              { startTime: '09:00', endTime: '12:00' },
              { startTime: '15:00', endTime: '18:00' },
            ],
          },
        ],
      }).success,
    ).toBe(false);

    // FULL_SHIFT cannot carry segments
    expect(
      ScheduleCellSchema.safeParse({
        dayOfWeek: 0,
        timeSlot: 'Full-time',
        employeeIds: [1],
        attendances: [
          {
            employeeId: 1,
            mode: 'FULL_SHIFT',
            segments: [{ startTime: '09:00', endTime: '12:00' }],
          },
        ],
      }).success,
    ).toBe(false);

    // > MAX_PART_TIME_SEGMENTS rejected
    expect(MAX_PART_TIME_SEGMENTS).toBe(4);
    expect(
      BulkSaveScheduleRequestSchema.safeParse({
        weekStartDate: '2026-11-02',
        cells: Array.from({ length: 7 }, (_, dayOfWeek) => ({
          dayOfWeek,
          timeSlot: 'Part-time',
          employeeIds: dayOfWeek === 0 ? [1] : [],
          ...(dayOfWeek === 0
            ? {
                attendances: [
                  {
                    employeeId: 1,
                    mode: 'CUSTOM_HOURS',
                    segments: [
                      { startTime: '06:00', endTime: '07:00' },
                      { startTime: '08:00', endTime: '09:00' },
                      { startTime: '10:00', endTime: '11:00' },
                      { startTime: '12:00', endTime: '13:00' },
                      { startTime: '14:00', endTime: '15:00' },
                    ],
                  },
                ],
              }
            : {}),
        })),
      }).success,
    ).toBe(false);
  });
});
