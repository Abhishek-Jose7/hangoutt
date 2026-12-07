import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { isAdminEmail } from '../src/lib/auth/adminEmails';
import { apiResponse } from '../src/lib/utils/apiResponse';
import { ValidationError } from '../src/lib/errors';
import { estimateCostCents } from '../src/lib/services/costLedger';
import {
  isHangoutWorthyCandidate,
  getMealTypeForSlot,
  isMumbaiCrossCorridor,
  calculateMumbaiTravelBreakdown,
  resolveAndValidateMemberLocations,
  executePlanningEngineForEval,
} from '../src/lib/services/planner.service';
import { selectCandidateZones } from '../src/lib/algorithms/zoneSelection';
import { decodePolyline5, estimateMumbaiLegTravel } from '../src/lib/maps/directions';
import { getNearestStation, formatOriginLegEstimate } from '../src/lib/maps/stations';
import { geocodeAddress } from '../src/lib/maps/geocoding';
import { estimateMmrVenueCost } from '../src/lib/maps/pricing';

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

test('accent-folded chain/campus filter, dinner meal classification, and route leg fallback hold', () => {
  assert.equal(
    isHangoutWorthyCandidate({ name: 'Café Coffee Day', category: 'CAFE', rating: 4.1, reviewCount: 1500 }),
    false
  );
  assert.equal(
    isHangoutWorthyCandidate({ name: 'Civil Engineering Students Lounge and Cafe', category: 'CAFE', rating: 4.2, reviewCount: 100 }),
    false
  );
  assert.equal(getMealTypeForSlot('RESTAURANT', '10:22 PM'), 'DINNER');
  const leg = estimateMumbaiLegTravel({
    from: { lat: 19.1197, lng: 72.9051 },
    to: { lat: 19.1243, lng: 72.9154 },
    outingTime: '20:30',
    headcount: 2,
  });
  assert.ok(leg.durationMinutes > 0);
  assert.ok(leg.distanceKm > 0.5);
  assert.equal(leg.path.length, 2);
  const decoded = decodePolyline5('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  assert.equal(decoded.length, 3);
});

test('cross-corridor Mumbai rail estimates Virar to Seawoods realistically (~2.5-3h)', async () => {
  const virar = await geocodeAddress('virar');
  const seawoods = await geocodeAddress('seawoods');
  assert.ok(virar.lat > 19.4 && virar.lng < 72.85, 'virar should resolve far northern western suburbs');
  assert.ok(seawoods.lat < 19.05 && seawoods.lng > 73.0, 'seawoods should resolve Navi Mumbai');

  assert.equal(isMumbaiCrossCorridor(virar, seawoods), true);
  const breakdown = calculateMumbaiTravelBreakdown(virar, seawoods, '20:30');
  assert.ok(breakdown.totalTime >= 150 && breakdown.totalTime <= 210, `expected 150-210m, got ${breakdown.totalTime}m`);
  assert.ok(breakdown.trainTime >= 120, `expected realistic cross-corridor rail time, got ${breakdown.trainTime}m`);

  const legEst = estimateMumbaiLegTravel({ from: virar, to: seawoods, outingTime: '20:30', headcount: 2 });
  assert.equal(legEst.mode, 'TRAIN');
  assert.ok(legEst.durationMinutes >= 150, `expected >=150m leg travel, got ${legEst.durationMinutes}m`);

  const topZones = selectCandidateZones([virar, seawoods], '18:00').slice(0, 6).map((z) => z.name);
  assert.ok(!topZones.some((n) => ['Seawoods', 'Sanpada', 'Vashi', 'Airoli', 'Dahisar'].includes(n)), `skewed zone appeared in top 6: ${topZones.join(', ')}`);
  assert.ok(topZones.includes('Andheri') || topZones.includes('Bandra'), `expected fair transit hub in top 6, got ${topZones.join(', ')}`);
});

test('stations helper finds nearest MMR station and estimates origin legs', () => {
  const station = getNearestStation(19.0212, 73.0192);
  assert.match(station.name, /Seawoods/i);

  const nearbyWalk = formatOriginLegEstimate({ lat: 19.0212, lng: 73.0192 }, { lat: 19.0230, lng: 73.0200 });
  assert.equal(nearbyWalk.modeLabel, 'Walk');
  assert.ok(nearbyWalk.durationMinutes >= 2);

  const farRail = formatOriginLegEstimate({ lat: 19.4570, lng: 72.8110 }, { lat: 19.0212, lng: 73.0192 });
  assert.equal(farRail.modeLabel, 'Local Train + Auto');
  assert.ok(farRail.durationMinutes > 120);
});

test('selectCandidateZones finds corridor-fair midpoints instead of skewed endpoints', async () => {
  const virar = await geocodeAddress('virar');
  const seawoods = await geocodeAddress('seawoods');
  const vsZones = selectCandidateZones([virar, seawoods], '18:00').slice(0, 5).map((z) => z.name);
  assert.ok(vsZones.some((n) => ['Andheri', 'Bandra', 'Vile Parle', 'Santacruz', 'Khar'].includes(n)), `got ${vsZones.join(', ')}`);
  assert.equal(vsZones.includes('Seawoods'), false);
  assert.equal(vsZones.includes('Sanpada'), false);

  const andheri = await geocodeAddress('andheri');
  const vashi = await geocodeAddress('vashi');
  const avZones = selectCandidateZones([andheri, vashi], '18:00').slice(0, 5).map((z) => z.name);
  assert.ok(avZones.some((n) => ['Chembur', 'Ghatkopar', 'Vikhroli', 'Kurla'].includes(n)), `got ${avZones.join(', ')}`);
  assert.equal(avZones.includes('Andheri'), false);
  assert.equal(avZones.includes('Vashi'), false);

  const churchgate = await geocodeAddress('churchgate');
  const panvel = await geocodeAddress('panvel');
  const cpZones = selectCandidateZones([churchgate, panvel], '18:00').slice(0, 5).map((z) => z.name);
  assert.equal(cpZones.includes('Seawoods'), false);
  assert.equal(cpZones.includes('Belapur'), false);
});

test('quality venues with CHS/Tower/Residency addresses pass filter and fair zones cover balanced corridors', async () => {
  assert.equal(
    isHangoutWorthyCandidate({
      name: "Fresto'm",
      address: 'Shop 12, Green Park CHS Residency, Mulund West, Mumbai',
      category: 'CAFE',
      rating: 4.9,
      reviewCount: 423,
    }),
    true
  );
  assert.equal(
    isHangoutWorthyCandidate({
      name: 'Gremy All Day',
      address: 'Shop 4, Sai Tower, Bhandup West, Mumbai',
      category: 'RESTAURANT',
      rating: 4.5,
      reviewCount: 612,
    }),
    true
  );

  const borivali = await geocodeAddress('borivali');
  const seawoods = await geocodeAddress('seawoods');
  const bsZones = selectCandidateZones([borivali, seawoods], '17:30').slice(0, 6).map((z) => z.name);
  assert.equal(bsZones.includes('Nerul'), false, `Borivali+Seawoods should not bias into Nerul: ${bsZones.join(', ')}`);
  assert.ok(bsZones.some((z) => ['Bandra', 'Ghatkopar', 'Kurla', 'Dadar', 'BKC', 'Andheri'].includes(z)), `expected Western/Harbour rail hubs, got ${bsZones.join(', ')}`);

  const midHop = calculateMumbaiTravelBreakdown({ lat: 19.1519, lng: 72.9396 }, { lat: 19.1660, lng: 72.9420 }, '17:30');
  assert.ok(midHop.autoTime > 0, `expected short auto/cab leg for >1km hop instead of long walk, got walk=${midHop.walkingTime}m, auto=${midHop.autoTime}m`);

  const bandra = await geocodeAddress('bandra');
  const bbZones = selectCandidateZones([bandra, borivali], '17:30').slice(0, 6).map((z) => z.name);
  assert.ok(bbZones.some((z) => ['Andheri', 'Goregaon', 'Jogeshwari', 'Malad', 'Santacruz', 'Vile Parle', 'Juhu'].includes(z)), `got ${bbZones.join(', ')}`);
});

test('extended MMR towns (Kalyan, Ulhasnagar, Mira Road, Virar) resolve within bounds and central trunk stays aligned', async () => {
  const kalyan = await geocodeAddress('kalyan');
  const dadar = await geocodeAddress('dadar');
  const ulhasnagar = await geocodeAddress('ulhasnagar');
  const miraRoad = await geocodeAddress('mira road');
  const outerVirarCoord = await geocodeAddress('19.5076, 72.8110');
  assert.ok(kalyan.lat > 19.2 && kalyan.lng > 73.1);
  assert.ok(ulhasnagar.lat > 19.2 && ulhasnagar.lng > 73.15);
  assert.ok(miraRoad.lat > 19.25 && miraRoad.lng < 72.88);
  assert.equal(outerVirarCoord.lat, 19.5076);

  const kdZones = selectCandidateZones([kalyan, dadar], '17:30').slice(0, 6).map((z) => z.name);
  assert.ok(kdZones.some((z) => ['Mulund', 'Thane', 'Ghatkopar', 'Bhandup', 'Vikhroli', 'Kurla'].includes(z)), `expected Central trunk midpoints for Kalyan+Dadar, got ${kdZones.join(', ')}`);
  assert.ok(!kdZones.some((z) => ['Kharghar', 'Vashi', 'Airoli', 'Belapur', 'Panvel'].includes(z)), `Kalyan+Dadar must not detour to Navi Mumbai: ${kdZones.join(', ')}`);

  const bsTop = selectCandidateZones([await geocodeAddress('seawoods'), await geocodeAddress('borivali')], '17:30').slice(0, 6).map((z) => z.name);
  assert.ok(bsTop.some((z) => ['Bandra', 'Dadar', 'Kurla'].includes(z)), `expected direct-rail Bandra/Dadar/Kurla in top 6 for Seawoods+Borivali, got ${bsTop.join(', ')}`);

  assert.equal(
    isHangoutWorthyCandidate({
      name: 'Happy Home Fabrication & Glass',
      category: 'RESTAURANT',
      rating: 4.9,
      reviewCount: 150,
    }),
    false
  );
  assert.equal(
    isHangoutWorthyCandidate({
      name: 'Art Guild House - B Wing',
      category: 'MUSEUM',
      rating: 4.4,
      reviewCount: 200,
    }),
    false
  );
});

test('MMR pricing helper and reconciled local.db reflect realistic comfortable costs and crisp icons', () => {
  const koaEst = estimateMmrVenueCost({ name: 'KOA - Cafe & Bar (Thane)', category: 'CAFE' });
  assert.ok(koaEst.optionalCostMin >= 650 && koaEst.optionalCostMin <= 800, `expected gastrobar comfortable min ~650-800, got ${koaEst.optionalCostMin}`);
  assert.ok(koaEst.optionalCostMax >= 1200, `expected gastrobar comfort >= 1200, got ${koaEst.optionalCostMax}`);

  const relishEst = estimateMmrVenueCost({
    name: 'Cafe Relish Meadows',
    category: 'RESTAURANT',
    priceLevel: 'PRICE_LEVEL_EXPENSIVE',
  });
  assert.ok(relishEst.optionalCostMin >= 500 && relishEst.optionalCostMin <= 650, `got ${relishEst.optionalCostMin}`);
  assert.ok(relishEst.optionalCostMax >= 950, `expected comfort >= 950, got ${relishEst.optionalCostMax}`);

  const thirdWaveMallEst = estimateMmrVenueCost({
    name: 'Third Wave Coffee - Oberoi Mall',
    category: 'CAFE',
    priceLevel: 'PRICE_LEVEL_VERY_EXPENSIVE',
  });
  assert.equal(thirdWaveMallEst.optionalCostMin, 325);
  assert.equal(thirdWaveMallEst.optionalCostMax, 750);

  const bbqEst = estimateMmrVenueCost({
    name: 'Barbeque Nation',
    category: 'RESTAURANT',
  });
  assert.equal(bbqEst.optionalCostMin, 1050);

  const rangeEst = estimateMmrVenueCost({
    name: 'Test Lounge',
    category: 'RESTAURANT',
    priceRange: { startPrice: { currencyCode: 'INR', units: '850' }, endPrice: { currencyCode: 'INR', units: '1300' } },
  });
  assert.equal(rangeEst.optionalCostMin, 700);
  assert.equal(rangeEst.optionalCostMax, 1300);

  const dbPath = path.resolve(process.cwd(), 'local.db');
  const db = new Database(dbPath, { readonly: true });
  try {
    const koaRow = db.prepare(`SELECT pc.optional_cost_min AS minCost, pc.optional_cost_max AS maxCost FROM places p JOIN place_costs pc ON pc.place_id = p.id WHERE p.id = 'GOOGLE_ChIJXR5cHua55zsRUksF1No0oUY'`).get() as any;
    const relishRow = db.prepare(`SELECT pc.optional_cost_min AS minCost, pc.optional_cost_max AS maxCost FROM places p JOIN place_costs pc ON pc.place_id = p.id WHERE p.id = 'mmr_2d8be3fc556b'`).get() as any;
    const satkkarRow = db.prepare(`SELECT pc.optional_cost_min AS minCost, c.category FROM places p JOIN place_costs pc ON pc.place_id = p.id JOIN place_categories c ON c.place_id = p.id WHERE p.id = 'GOOGLE_ChIJbVKHy8LH5zsRThFUjdv7S5A'`).get() as any;
    const lilGambyRow = db.prepare(`SELECT pc.optional_cost_min AS minCost FROM places p JOIN place_costs pc ON pc.place_id = p.id WHERE p.id = 'district_b5f61831bf5b6455343a'`).get() as any;
    const bbqRow = db.prepare(`SELECT pc.optional_cost_min AS minCost FROM places p JOIN place_costs pc ON pc.place_id = p.id WHERE p.id = 'GOOGLE_ChIJoQV1aBq55zsRNP51HJE9S0s'`).get() as any;
    assert.ok((koaRow?.minCost ?? 0) >= 650 && (koaRow?.minCost ?? 0) <= 750, `expected KOA comfortable min ~700, got ${koaRow?.minCost}`);
    assert.ok((koaRow?.maxCost ?? 0) >= 1400, `expected KOA comfort >= 1400, got ${koaRow?.maxCost}`);
    assert.equal(relishRow?.minCost, 525, `expected Cafe Relish Meadows comfortable min 525, got ${relishRow?.minCost}`);
    assert.equal(satkkarRow?.category, 'RESTAURANT', `expected Satkkar Bar & Kitchen reclassified to RESTAURANT`);
    assert.ok((satkkarRow?.minCost ?? 0) >= 475, `expected Satkkar comfortable min >= 475, got ${satkkarRow?.minCost}`);
    assert.ok((lilGambyRow?.minCost ?? 0) >= 500, `expected Lil Gamby comfortable min >= 500, got ${lilGambyRow?.minCost}`);
    assert.equal(bbqRow?.minCost, 1050, `expected Barbeque Nation fixed buffet min 1050, got ${bbqRow?.minCost}`);
  } finally {
    db.close();
  }

  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src', 'app', 'icon.svg')), true);
  const icon512Stat = fs.statSync(path.resolve(process.cwd(), 'public', 'icons', 'icon-512.png'));
  assert.ok(icon512Stat.size > 5000, 'icon-512.png should be crisp high-res render');
});

test('geocoder prioritizes specific station/suburb over broad city and self-heals corrupted Borivali Bangalore coordinates', async () => {
  const seawoods = await geocodeAddress('Seawoods Darave , Navi Mumbai');
  assert.ok(seawoods.lat > 19.01 && seawoods.lat < 19.03 && seawoods.lng > 73.01 && seawoods.lng < 73.025, `got ${seawoods.lat},${seawoods.lng}`);

  const khar = await geocodeAddress('Khar, Mumbai');
  assert.ok(Math.abs(khar.lat - 19.070) < 0.02, `expected Khar lat ~19.07, got ${khar.lat}`);

  const dadar = await geocodeAddress('Dadar, Mumbai');
  assert.ok(Math.abs(dadar.lat - 19.0178) < 0.01, `expected Dadar lat ~19.018, got ${dadar.lat}`);

  const locs: any[] = [
    { userId: 'u1', lat: 12.9348, lng: 77.6189, locationName: 'Borivali, Mumbai' },
    { userId: 'u2', lat: 19.0178, lng: 72.8478, locationName: 'virar' },
  ];
  await resolveAndValidateMemberLocations(locs);
  assert.ok(locs[0].lat > 19.20 && locs[0].lat < 19.26 && locs[0].lng > 72.84 && locs[0].lng < 72.87, `expected healed Borivali, got ${locs[0].lat},${locs[0].lng}`);
  assert.ok(locs[1].lat > 19.43 && locs[1].lat < 19.48, `expected healed Virar, got ${locs[1].lat},${locs[1].lng}`);

  await assert.rejects(
    resolveAndValidateMemberLocations([{ userId: 'u3', lat: 12.9348, lng: 77.6189, locationName: 'Koramangala, Bengaluru' }]),
    (err: any) => err instanceof ValidationError
  );
});

test('dynamic tight ₹699 travel-included CHILL+FOODIE+ROMANTIC plan works cleanly with healed Borivali member', async () => {
  const memberLocs: any[] = [
    { userId: 'm1', lat: 19.0596, lng: 72.8295, locationName: 'Bandra West, Mumbai' },
    { userId: 'm2', lat: 12.9348, lng: 77.6189, locationName: 'Borivali, Mumbai' },
  ];
  await resolveAndValidateMemberLocations(memberLocs);

  const plans = await executePlanningEngineForEval(
    { id: 'test-699', groupType: 'DATE', outingTime: '17:30', outingDate: '2026-12-08' },
    [
      { userId: 'm1', isPresent: 1, name: 'Abhishek' },
      { userId: 'm2', isPresent: 1, name: 'Spectre' },
    ],
    { min: 699, avg: 750, max: 800, submittedCount: 2, totalMembers: 2 },
    memberLocs,
    [],
    ['CHILL', 'FOODIE', 'ROMANTIC'],
    [],
    699,
    [],
  );

  assert.ok(Array.isArray(plans) && plans.length >= 2, `expected >= 2 itineraries on ₹699 tight budget, got ${plans?.length}`);
  const minCost = Math.min(...plans.map((p: any) => p.totalEstimatedCostPerHead ?? 0));
  assert.ok(minCost <= 769, `expected best plan within ₹699*1.10 ceiling, got ₹${minCost}`);
});
