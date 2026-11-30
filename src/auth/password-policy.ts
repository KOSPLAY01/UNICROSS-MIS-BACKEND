import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator';

const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'qwertyui',
  'admin123',
  'admin1234',
  'letmein1',
  'welcome1',
  '11111111',
  '00000000',
  'abc12345',
  'iloveyou',
  'football',
  'unicross',
  'unicross123',
  'changeme',
  'changeme123',
  'pass1234',
]);

export function validatePasswordStrength(password: string, email?: string): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must be at least 8 characters long';
  }
  if (password.length > 128) {
    return 'Password must not exceed 128 characters';
  }

  const normalized = password.trim().toLowerCase();
  if (COMMON_PASSWORDS.has(normalized)) {
    return 'Password is too common; choose a stronger password';
  }

  if (email) {
    const localPart = email.split('@')[0]?.trim().toLowerCase();
    if (localPart && localPart.length >= 3 && normalized === localPart) {
      return 'Password must not match your email address';
    }
  }

  return null;
}

export function IsStrongAppPassword(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isStrongAppPassword',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          if (typeof value !== 'string') return false;
          const obj = args.object as { email?: string };
          return validatePasswordStrength(value, obj.email) === null;
        },
        defaultMessage(args: ValidationArguments): string {
          const value = args.value as string;
          const obj = args.object as { email?: string };
          return validatePasswordStrength(value, obj.email) ?? 'Password is too weak';
        },
      },
    });
  };
}
