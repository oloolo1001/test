import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUsername, validatePassword, usernameToEmail, ValidationError } from './validation.js';

test('normaliza usuarios válidos', () => {
  assert.equal(normalizeUsername('  Antonio_01 '), 'antonio_01');
  assert.equal(usernameToEmail('Antonio_01'), 'antonio_01@players.terra-tycoon.invalid');
});

test('rechaza usuarios inseguros', () => {
  for (const value of ['ab', 'with space', 'email@example.com', 'a'.repeat(21), null]) {
    assert.throws(() => normalizeUsername(value), ValidationError);
  }
});

test('exige contraseñas de longitud razonable', () => {
  assert.equal(validatePassword('1234567890'), '1234567890');
  assert.throws(() => validatePassword('short'), ValidationError);
  assert.throws(() => validatePassword('x'.repeat(129)), ValidationError);
});
