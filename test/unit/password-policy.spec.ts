import { validatePasswordStrength } from '../../src/auth/password-policy';

describe('Password Policy', () => {
  it('rejects passwords shorter than 8 characters', () => {
    expect(validatePasswordStrength('Ab12345')).toContain('at least 8 characters');
  });

  it('rejects common passwords case-insensitively', () => {
    expect(validatePasswordStrength('Password123')).toContain('too common');
    expect(validatePasswordStrength('ADMIN123')).toContain('too common');
  });

  it('rejects passwords matching the email local-part', () => {
    expect(validatePasswordStrength('johndoe12', 'johndoe12@unicross.edu.ng')).toContain(
      'email address',
    );
  });

  it('accepts strong unique passwords', () => {
    expect(validatePasswordStrength('Unicross!2026Secure', 'ada@unicross.edu.ng')).toBeNull();
  });
});
