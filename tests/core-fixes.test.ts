import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { isAdminEmail } from '../src/lib/auth/adminEmails';
import { apiResponse } from '../src/lib/utils/apiResponse';
import { ValidationError } from '../src/lib/errors';
import { estimateCostCents } from '../src/lib/services/costLedger';
import { isHangoutWorthyCandidate } from '../src/lib/services/planner.service';

test('adminEmails matches canonical allowlist and env override', () => {
  assert.equal(isAdminEmail('abhishekjose780@gmail.com'), true);
  assert.equal(isAdminEmail('ABHISHEKJOSE780@GMAIL.COM'), true);
  assert.equal(isAdminEmail('nobody@example.com'), false);
});

test('apiResponse redacts unhandled errors in production mode', () => {
  const mutableEnv = process.env as Record<string, string | undefined>;
  const prev = mutableEnv.NODE_ENV;
  mutableEnv.NODE_ENV = 'production';
  try {
    const res = apiResponse.error(new Error('SQLITE_CONSTRAINT: secret internal table info'));
    assert.equal(res.success, false);
    assert.equal(res.error.code, 'INTERNAL_ERROR');
    assert.equal(res.error.message, 'An unexpected server error occurred.');

    const appRes = apiResponse.error(new ValidationError('Invalid budget'));
    assert.equal(appRes.error.code, 'VALIDATION_ERROR');
    assert.equal(appRes.error.message, 'Invalid budget');
  } finally {
    mutableEnv.NODE_ENV = prev;
  }
});

test('costLedger rate card avoids silent zeroing of normal API calls', () => {
  assert.equal(estimateCostCents('PLACES_TEXTSEARCH', 1), 3);
  assert.ok(estimateCostCents('AI_GROQ', 20000) >= 1);
});

test('planner candidate filter rejects junk places while protecting valid names', () => {
  assert.equal(
    isHangoutWorthyCandidate({ name: 'Cloud Kitchen Express', category: 'RESTAURANT', rating: 4.5, reviewCount: 120 }),
    false
  );
  assert.equal(
    isHangoutWorthyCandidate({ name: 'Bandra Photo Frame Makers', category: 'ART_GALLERY', rating: 4.8, reviewCount: 80 }),
    false
  );
  assert.equal(
    isHangoutWorthyCandidate({ name: 'Royal Delivery Kitchen', category: 'RESTAURANT', rating: 4.6, reviewCount: 95 }),
    false
  );
  assert.equal(
    isHangoutWorthyCandidate({ name: 'Tanjore Tiffin Room', category: 'RESTAURANT', rating: 4.5, reviewCount: 400 }),
    true
  );
  assert.equal(
    isHangoutWorthyCandidate({ name: 'Quiet Spot', category: 'QUIET_CAFE', rating: 4.7, reviewCount: 200 }),
    false
  );
});

test('local.db audit migration invariants hold cleanly', () => {
  const dbPath = path.resolve(process.cwd(), 'local.db');
  const db = new Database(dbPath, { readonly: true });
  try {
    const imgCount = (db.prepare(`SELECT COUNT(*) AS c FROM places WHERE image_data IS NOT NULL`).get() as any).c;
    const pngCount = (db.prepare(`SELECT COUNT(*) AS c FROM places WHERE image_url LIKE '/images/%.png'`).get() as any).c;
    const venueFiles = (db.prepare(`SELECT COUNT(*) AS c FROM places WHERE image_url LIKE '/images/venues/%'`).get() as any).c;
    const feedbackIdx = db.prepare(`SELECT name FROM sqlite_master WHERE type='index' AND name='venue_feedback_unique_idx'`).get();
    const fkRows = db.prepare(`PRAGMA foreign_key_list('history')`).all();

    assert.equal(imgCount, 0, 'all base64 image_data must be null');
    assert.equal(pngCount, 0, 'broken local /images/*.png references must be fixed');
    assert.equal(venueFiles, 13, '13 exported static venue images should be linked');
    assert.ok(feedbackIdx, 'venue_feedback_unique_idx must exist');
    assert.equal(fkRows.length, 0, 'history table should allow sentinel quickuser_ entries without invalid group FK');
  } finally {
    db.close();
  }
});

test('exported static venue image files all exist on disk', () => {
  const venuesDir = path.resolve(process.cwd(), 'public', 'images', 'venues');
  const files = fs.readdirSync(venuesDir).filter((f) => f.endsWith('.jpg'));
  assert.equal(files.length, 13);
});
