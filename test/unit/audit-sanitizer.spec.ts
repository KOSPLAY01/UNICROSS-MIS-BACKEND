import { sanitizeAuditValue } from '../../src/audit/audit-sanitizer';

describe('Audit sanitizer', () => {
  it('redacts passwords, hashes, and tokens while preserving reference codes', () => {
    const result = sanitizeAuditValue(
      {
        name: 'Calabar Campus',
        code: 'CAL',
        password: 'Secret123!',
        passwordHash: 'argon2id$hash',
        nested: {
          refreshToken: 'tok123',
          codeHash: 'abc',
        },
      },
      { redactAuthCode: false },
    ) as Record<string, unknown>;

    expect(result.name).toBe('Calabar Campus');
    expect(result.code).toBe('CAL');
    expect(result.password).toBe('[REDACTED]');
    expect(result.passwordHash).toBe('[REDACTED]');
    expect((result.nested as Record<string, unknown>).refreshToken).toBe('[REDACTED]');
    expect((result.nested as Record<string, unknown>).codeHash).toBe('[REDACTED]');
  });

  it('redacts OTP code when redactAuthCode is enabled', () => {
    const result = sanitizeAuditValue(
      {
        email: 'user@unicross.edu.ng',
        code: '123456',
      },
      { redactAuthCode: true },
    ) as Record<string, unknown>;

    expect(result.code).toBe('[REDACTED]');
  });
});
