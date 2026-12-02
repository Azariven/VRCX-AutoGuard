import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWhitelistEntries, parseWhitelistImport, serializeWhitelist } from '../src/autoguard/whitelistTools.js';

const first = 'usr_01234567-89ab-cdef-0123-456789abcdef';
const second = 'usr_11234567-89ab-cdef-0123-456789abcdef';

test('normalizes, validates, and deduplicates whitelist IDs', () => {
  assert.deepEqual(normalizeWhitelistEntries([first, first.toUpperCase(), 'usr_invalid', null]), [first]);
});

test('imports a plain JSON array and object envelope', () => {
  assert.deepEqual(parseWhitelistImport(JSON.stringify([first, second, 'bad'])), [first, second]);
  assert.deepEqual(parseWhitelistImport(JSON.stringify({ version: 1, whitelist: [first] })), [first]);
});

test('rejects malformed JSON and unsupported JSON shapes', () => {
  assert.throws(() => parseWhitelistImport('{broken'), SyntaxError);
  assert.throws(() => parseWhitelistImport(JSON.stringify({ users: [first] })), /whitelist/);
});

test('exports a versioned normalized whitelist document', () => {
  assert.deepEqual(JSON.parse(serializeWhitelist([first, 'bad'])), { version: 1, whitelist: [first] });
});
