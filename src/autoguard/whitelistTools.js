import { normalizeUserId } from './core.js';

export function normalizeWhitelistEntries(values = []) {
  if (!Array.isArray(values)) return [];
  const ids = values.map(value => {
    if (typeof value === 'string') return normalizeUserId(value);
    if (value && typeof value === 'object') return normalizeUserId(value.userId || value.id);
    return '';
  }).filter(Boolean);
  return [...new Set(ids)];
}

export function parseWhitelistImport(raw) {
  const parsed = JSON.parse(String(raw || ''));
  const values = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.whitelist) ? parsed.whitelist : null;
  if (!values) throw new TypeError('JSON 必須是 User ID 陣列，或包含 whitelist 陣列的物件。');
  return normalizeWhitelistEntries(values);
}

export function serializeWhitelist(values = []) {
  return JSON.stringify({ version: 1, whitelist: normalizeWhitelistEntries(values) }, null, 2);
}
