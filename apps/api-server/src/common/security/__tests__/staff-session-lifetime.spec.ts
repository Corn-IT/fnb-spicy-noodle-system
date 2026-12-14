import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEnvConfig } from '../../../config/env.config';
import {
  assertActiveSessionMatches,
  resolveStaffSessionLifetimes,
  staffSessionDeadline,
} from '../session-validation.util';

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const started = Date.UTC(2026, 11, 2, 8);
const staff = {
  activeSessionId: 'fixture',
  activeSessionAt: new Date(started),
  activeSessionMfaVerified: true,
};

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  FNB_DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/fnb_pos',
  FNB_JWT_SECRET: 'a'.repeat(64),
  FNB_CORS_ORIGIN: 'http://localhost:5173',
};

describe('staff session lifetime', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    { isSuperAdmin: false, idle: 6 * hour, absolute: 16 * hour },
    { isSuperAdmin: true, idle: 1 * hour, absolute: 12 * hour },
  ])('enforces the default idle and absolute boundary for role $isSuperAdmin', ({ isSuperAdmin, idle, absolute }) => {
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

  it('supports environment variable overrides for staff and super admin session TTLs', () => {
    vi.stubEnv('FNB_STAFF_SESSION_IDLE_TTL', '8h');
    vi.stubEnv('FNB_STAFF_SESSION_ABSOLUTE_TTL', '24h');
    vi.stubEnv('FNB_SUPERADMIN_SESSION_IDLE_TTL', '30m');
    vi.stubEnv('FNB_SUPERADMIN_SESSION_ABSOLUTE_TTL', '8h');

    expect(resolveStaffSessionLifetimes()).toEqual({
      staff: { idleMs: 8 * hour, absoluteMs: 24 * hour },
      superAdmin: { idleMs: 30 * minute, absoluteMs: 8 * hour },
    });

    expect(staffSessionDeadline({ ...staff, isSuperAdmin: false, activeSessionActivityAt: null })).toBe(started + 8 * hour);
    expect(staffSessionDeadline({ ...staff, isSuperAdmin: true, activeSessionActivityAt: null })).toBe(started + 30 * minute);
  });

  it('rejects a session with no start time or activity before the start', () => {
    expect(staffSessionDeadline({ ...staff, activeSessionAt: null })).toBeNull();
    expect(staffSessionDeadline({ ...staff, activeSessionActivityAt: new Date(started - 1) })).toBeNull();
    expect(() => assertActiveSessionMatches({ ...staff, activeSessionAt: null }, 'fixture', started)).toThrow('Phiên đăng nhập đã hết hạn');
  });

  it('validates session TTL env config defaults, overrides, and invalid bounds', () => {
    const defaults = parseEnvConfig(baseEnv);
    expect(defaults.staffSessionIdleTtl).toBe('6h');
    expect(defaults.staffSessionAbsoluteTtl).toBe('16h');
    expect(defaults.superAdminSessionIdleTtl).toBe('1h');
    expect(defaults.superAdminSessionAbsoluteTtl).toBe('12h');

    const custom = parseEnvConfig({
      ...baseEnv,
      FNB_STAFF_SESSION_IDLE_TTL: '12h',
      FNB_STAFF_SESSION_ABSOLUTE_TTL: '7d',
      FNB_SUPERADMIN_SESSION_IDLE_TTL: '2h',
      FNB_SUPERADMIN_SESSION_ABSOLUTE_TTL: '24h',
    });
    expect(custom.staffSessionIdleTtl).toBe('12h');
    expect(custom.staffSessionAbsoluteTtl).toBe('7d');
    expect(resolveStaffSessionLifetimes({
      FNB_STAFF_SESSION_IDLE_TTL: '12h',
      FNB_STAFF_SESSION_ABSOLUTE_TTL: '7d',
    }).staff).toEqual({ idleMs: 12 * hour, absoluteMs: 7 * day });

    expect(() => parseEnvConfig({ ...baseEnv, FNB_STAFF_SESSION_IDLE_TTL: 'invalid' })).toThrow();
    expect(() => parseEnvConfig({ ...baseEnv, FNB_STAFF_SESSION_IDLE_TTL: '30s' })).toThrow();
    expect(() => parseEnvConfig({ ...baseEnv, FNB_STAFF_SESSION_ABSOLUTE_TTL: '8d' })).toThrow();
    expect(() => parseEnvConfig({
      ...baseEnv,
      FNB_STAFF_SESSION_IDLE_TTL: '18h',
      FNB_STAFF_SESSION_ABSOLUTE_TTL: '16h',
    })).toThrow();
    expect(() => parseEnvConfig({
      ...baseEnv,
      FNB_SUPERADMIN_SESSION_IDLE_TTL: '14h',
      FNB_SUPERADMIN_SESSION_ABSOLUTE_TTL: '12h',
    })).toThrow();
  });
});
