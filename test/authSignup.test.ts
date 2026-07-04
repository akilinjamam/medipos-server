import { describe, it, expect } from 'vitest';
import { signupSchema } from '../src/modules/auth/auth.validation';
import { TRIAL_DAYS, trialEndsAt } from '../src/modules/subscriptions/subscription.config';

const validPayload = {
  pharmacyName: 'Lazz Pharma',
  name: 'Owner Name',
  phone: '01700000001',
  password: 'secret1',
};

describe('signupSchema', () => {
  it('accepts a minimal payload and leaves optional fields undefined', () => {
    const parsed = signupSchema.parse(validPayload);
    expect(parsed.pharmacyName).toBe('Lazz Pharma');
    expect(parsed.plan).toBeUndefined(); // service defaults to 'silver'
    expect(parsed.code).toBeUndefined(); // service generates one
    expect(parsed.email).toBeUndefined();
  });

  it('accepts a full payload with plan, code and email', () => {
    const parsed = signupSchema.parse({
      ...validPayload,
      plan: 'gold',
      code: 'LAZZ-01',
      email: 'owner@example.com',
    });
    expect(parsed.plan).toBe('gold');
    expect(parsed.code).toBe('LAZZ-01');
  });

  it('trims and uppercases a custom code', () => {
    const parsed = signupSchema.parse({ ...validPayload, code: '  lazz-01 ' });
    expect(parsed.code).toBe('LAZZ-01');
  });

  it('rejects invalid custom codes', () => {
    for (const code of ['ab', 'has space', 'A'.repeat(16), '-LEADING']) {
      expect(signupSchema.safeParse({ ...validPayload, code }).success).toBe(false);
    }
  });

  it('rejects unknown plans', () => {
    expect(signupSchema.safeParse({ ...validPayload, plan: 'diamond' }).success).toBe(false);
  });

  it('rejects short passwords and invalid emails', () => {
    expect(signupSchema.safeParse({ ...validPayload, password: '12345' }).success).toBe(false);
    expect(signupSchema.safeParse({ ...validPayload, email: 'not-an-email' }).success).toBe(false);
  });

  it('rejects empty pharmacy/owner names and short phones', () => {
    expect(signupSchema.safeParse({ ...validPayload, pharmacyName: '' }).success).toBe(false);
    expect(signupSchema.safeParse({ ...validPayload, name: '' }).success).toBe(false);
    expect(signupSchema.safeParse({ ...validPayload, phone: '01' }).success).toBe(false);
  });

  it('strips privilege-escalation fields (role, tenantId, branchId)', () => {
    // Public endpoint: the role is always 'owner' server-side and the branch is
    // the created Main Branch — none of these may pass through the schema.
    const parsed = signupSchema.parse({
      ...validPayload,
      role: 'owner',
      tenantId: '665f1a2b3c4d5e6f7a8b9c0d',
      branchId: '665f1a2b3c4d5e6f7a8b9c0d',
    });
    expect(parsed).not.toHaveProperty('role');
    expect(parsed).not.toHaveProperty('tenantId');
    expect(parsed).not.toHaveProperty('branchId');
  });
});

describe('trialEndsAt', () => {
  it(`returns a date exactly ${TRIAL_DAYS} days after the given date`, () => {
    const from = new Date('2026-07-01T10:00:00.000Z');
    const ends = trialEndsAt(from);
    const diffDays = (ends.getTime() - from.getTime()) / (24 * 60 * 60 * 1000);
    expect(diffDays).toBe(TRIAL_DAYS);
  });

  it('defaults to now and does not mutate its input', () => {
    const from = new Date('2026-07-01T10:00:00.000Z');
    const before = from.toISOString();
    trialEndsAt(from);
    expect(from.toISOString()).toBe(before);

    const fromNow = trialEndsAt();
    expect(fromNow.getTime()).toBeGreaterThan(Date.now());
  });
});
