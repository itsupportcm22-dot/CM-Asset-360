import { describe, expect, it } from 'vitest';
import { generateSecurePassword } from '../src/services/admin-users';

describe('admin-users helpers', () => {
  it('generates strong, readable random passwords with required character classes', () => {
    for (let i = 0; i < 20; i++) {
      const pw = generateSecurePassword(12);
      expect(pw).toHaveLength(12);
      expect(pw).toMatch(/[A-Z]/);
      expect(pw).toMatch(/[a-z]/);
      expect(pw).toMatch(/[0-9]/);
      expect(pw).toMatch(/[@#$%&*!]/);
      expect(pw).not.toMatch(/[0O1lI]/);
    }
    expect(generateSecurePassword(4).length).toBeGreaterThanOrEqual(8);
  });
});
