import { describe, expect, it } from 'vitest';
import { assertActiveSessionMatches, staffSessionDeadline } from '../session-validation.util';

const minute = 60_000;
const hour = 60 * minute;
const started = Date.UTC(2026, 11, 2, 8);
const staff = {
  activeSessionId: 'fixture',
  activeSessionAt: new Date(started),
  activeSessionMfaVerified: true,
};

describe('staff session lifetime', () => {
  it.each([
    { isSuperAdmin: false, idle: 30 * minute, absolute: 12 * hour },
    { isSuperAdmin: true, idle: 15 * minute, absolute: 8 * hour },
  ])('enforces the idle and absolute boundary for role $isSuperAdmin', ({ isSuperAdmin, idle, absolute }) => {
    const session = { ...staff, isSuperAdmin, activeSessionActivityAt: null };
    const idleDeadline = started + idle;
    expect(assertActiveSessionMatches(session, 'fixture', idleDeadline - 1)).toBe(idleDeadline);
    expect(() => assertActiveSessionMatches(session, 'fixture', idleDeadline)).toThrow('Phiên đăng nhập đã hết hạn');
    expect(() => assertActiveSessionMatches(session, 'fixture', idleDeadline + 1)).toThrow('Phiên đăng nhập đã hết hạn');
    const active = { ...session, activeSessionActivityAt: new Date(started + absolute - minute) };
    expect(assertActiveSessionMatches(active, 'fixture', started + absolute - 1)).toBe(started + absolute);
    expect(() => assertActiveSessionMatches(active, 'fixture', started + absolute)).toThrow('Phiên đăng nhập đã hết hạn');
    expect(() => assertActiveSessionMatches(active, 'fixture', started + absolute + 1)).toThrow('Phiên đăng nhập đã hết hạn');
  });

  it('rejects a session with no start time or activity before the start', () => {
    expect(staffSessionDeadline({ ...staff, activeSessionAt: null })).toBeNull();
    expect(staffSessionDeadline({ ...staff, activeSessionActivityAt: new Date(started - 1) })).toBeNull();
    expect(() => assertActiveSessionMatches({ ...staff, activeSessionAt: null }, 'fixture', started)).toThrow('Phiên đăng nhập đã hết hạn');
  });
});
