import test from 'node:test';
import assert from 'node:assert/strict';
import { geocodeAddress, isWithinMumbaiRegion, reverseGeocode } from '../src/lib/maps/geocoding';
import { ValidationError } from '../src/lib/errors';

test('geocoding resolves Mumbai, Navi Mumbai, and Thane localities accurately', async () => {
  const cases = [
    ['Bandra West', 19.0596, 72.8295],
    ['Lower Parel', 18.9996, 72.8283],
    ['BKC', 19.0660, 72.8668],
    ['Thane West', 19.2183, 72.9781],
    ['Ghodbunder Road, Thane', 19.2597, 72.9718],
    ['Vashi, Navi Mumbai', 19.0745, 72.9978],
    ['Kharghar', 19.0222, 73.0644],
    ['CBD Belapur', 19.0180, 73.0392],
    ['Panvel', 18.9894, 73.1175],
    ['Navi Mumbai', 19.0330, 73.0297],
  ] as const;

  for (const [query, expectedLat, expectedLng] of cases) {
    const res = await geocodeAddress(query);
    assert.ok(Math.abs(res.lat - expectedLat) < 0.05, `${query} lat mismatch: ${res.lat}`);
    assert.ok(Math.abs(res.lng - expectedLng) < 0.05, `${query} lng mismatch: ${res.lng}`);
    assert.ok(isWithinMumbaiRegion(res.lat, res.lng), `${query} outside region`);
  }
});

test('geocoding enforces longest-match precedence over generic substrings', async () => {
  const lowerParel = await geocodeAddress('Lower Parel');
  const parel = await geocodeAddress('Parel');
  assert.notEqual(lowerParel.formattedAddress, parel.formattedAddress);

  const naviMumbai = await geocodeAddress('Navi Mumbai');
  const mumbai = await geocodeAddress('Mumbai');
  assert.notEqual(naviMumbai.lat, mumbai.lat);
});

test('geocoding rejects coordinates and cities outside Mumbai, Navi Mumbai, and Thane', async () => {
  await assert.rejects(() => geocodeAddress('Pune, Maharashtra'), ValidationError);
  await assert.rejects(() => geocodeAddress('Bengaluru'), ValidationError);
  await assert.rejects(() => geocodeAddress('18.5204, 73.8567'), ValidationError);
  await assert.rejects(() => geocodeAddress('28.6139, 77.2090'), ValidationError);

  const validCoords = await geocodeAddress('19.2183, 72.9781');
  assert.equal(validCoords.lat, 19.2183);
  assert.equal(validCoords.lng, 72.9781);
});

test('reverseGeocode resolves nearest local railway station in MMR', async () => {
  const station = await reverseGeocode(19.0596, 72.8295);
  assert.match(station, /Bandra/i);
  const thaneStation = await reverseGeocode(19.1860, 72.9630);
  assert.match(thaneStation, /Thane/i);
});
