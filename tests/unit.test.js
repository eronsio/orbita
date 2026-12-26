// Unit tests for Orbita's pure logic (parsing, location inference, merging, duplicates, CSV safety).
// Run with:  node tests/unit.test.js
//
// index.html is a single file, so this pulls the inline <script> out of it, drops the DOM-bound `Orbita`
// class, and exercises the top-level functions. All data below is synthetic: never paste real contacts here,
// this repo is public.
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
// Syntax check of EVERY inline script exactly as served. (The tests below strip the Orbita class, so a typo inside it would
// otherwise slip through and only show up as a blank page in the browser.)
{
  const vm = require('vm');
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  scripts.forEach((code, i) => { try { new vm.Script(code, { filename: `inline-script-${i}.js` }); } catch (e) { console.error(`Syntax error in inline script ${i}: ${e.message}`); process.exit(1); } });
  console.log(`ok   all ${scripts.length} inline scripts parse`);
}
let src = html.slice(html.indexOf("<script>\n    'use strict'") + '<script>\n'.length, html.lastIndexOf('</script>'));
src = src.replace(/class Orbita \{[\s\S]*\n    \}\n\n    document\.addEventListener[\s\S]*$/, '');
if (/class Orbita/.test(src)) throw new Error('Could not strip the Orbita class: the extraction pattern needs updating');
src += `\nmodule.exports = { parsePhone, inferLocation, normalizePerson, contactKeys, fillMissing, rowToPerson, parseVCF,
  parseLocationText, applyInferredLocation, findDuplicateCandidates, mergeScore, csvSafe, esc, fold, SAMPLE_PEOPLE, threeWayMerge, mergeInto, sortPeople, daysSince, agoLabel, needsCatchUp, todayStr, CATCH_UP_DAYS, bloomLayout, bloomFit, BLOOM,
  parseBirthday, nextBirthday, bdaySoon, birthdayLabel, birthdayInput, parseEmails, splitNames, circleTitle, haversineKm, geoPrecise, nearbyPeople, buildToday, fitWithin, scoreMatch, waNumber, isLandline, placeName, tierQueue };`;
const sandbox = path.join(require('os').tmpdir(), `orbita_unit_${process.pid}.js`);
fs.writeFileSync(sandbox, src.replace("'use strict';", "'use strict'; const document = { getElementById() { return null; } }; const location = { hostname: 'example.com', search: '' }; const localStorage = { getItem() { return null; } }; const L = { Map: { mergeOptions() {}, addInitHook() {} }, Handler: { extend: (o) => o }, DomEvent: {} };"));
const m = require(sandbox);
fs.unlinkSync(sandbox);

let failures = 0;
const eq = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('ok  ', name); return; }
  failures++;
  console.log('FAIL', name, '\n  got ', JSON.stringify(got), '\n  want', JSON.stringify(want));
};
const person = (o) => m.normalizePerson({ name: 'X', ...o });

// ---- phone parsing ----
eq('es mobile, no plus', m.parsePhone('665 21 05 45'), { cc: 'ES', national: '665210545' });
eq('es dashed', m.parsePhone('608-362-142'), { cc: 'ES', national: '608362142' });
eq('+34', m.parsePhone('+34 600 111 222'), { cc: 'ES', national: '600111222' });
eq('00 prefix is international', m.parsePhone('00 33 1 23 45 67 89').cc, 'FR');
eq('us 10 digits', m.parsePhone('5855550123'), { cc: 'US', national: '5855550123' });
eq('us 1-xxx', m.parsePhone('1-412-555-0123'), { cc: 'US', national: '4125550123' });
eq('+216', m.parsePhone('+216 53 000 000').cc, 'TN');
eq('+86', m.parsePhone('+8613800000000').cc, 'CN');
eq('+54', m.parsePhone('+54 9 11 5555 5555').cc, 'AR');
eq('garbage', m.parsePhone('abc'), null);

// ---- location inference (label AND coordinates) ----
const loc = (o) => { const r = m.inferLocation(o); return r && [r.geoSource, r.country]; };
const coords = (o) => { const r = m.inferLocation(o); return r && [r.lat, r.lng]; };
eq('Rochester area code', loc({ phones: ['(585) 555-0123'] }), ['area-code', 'United States']);
eq('LA 818 coords', coords({ phones: ['+1-818-555-0100'] }), [34.0522, -118.2437]);
eq('NYC 646 coords', coords({ phones: ['+1 646-555-0100'] }), [40.7128, -74.006]);
eq('Rochester 585 coords', coords({ phones: ['5855550123'] }), [43.1566, -77.6088]);
eq('unknown US area code falls back to country', loc({ phones: ['+1 999 111 2222'] }), ['phone', 'United States']);
eq('Galicia landline label', loc({ phones: ['986 00 00 00'] }), ['area-code', 'Spain']);
eq('Vigo landline coords', coords({ phones: ['986 00 00 00'] }), [42.2406, -8.7207]);
eq('A Coruna landline coords', coords({ phones: ['981000000'] }), [43.3623, -8.4115]);
eq('Spanish mobile is country-level', loc({ phones: ['+34 648 00 00 00'] }), ['phone', 'Spain']);
eq('state abbreviation', loc({ region: 'VA' }), ['region', 'United States']);
eq('state name', loc({ region: 'Louisiana' }), ['region', 'United States']);
eq('country text', loc({ country: 'Italy' }), ['country', 'Italy']);
eq('country alias', loc({ country: 'USA' }), ['country', 'United States']);
eq('unknown country is left for the geocoder', loc({ country: 'Narnia' }), null);
eq('ccTLD', loc({ emails: ['someone@university.es'] }), ['email-domain', 'Spain']);
eq('gmail gives nothing', loc({ emails: ['x@gmail.com'] }), null);
eq('phone beats email', loc({ phones: ['+39 300 000 0000'], emails: ['x@foo.es'] }), ['phone', 'Italy']);

// ---- Google CSV rows ----
const g = m.rowToPerson({
  'First Name': 'Ada', 'Middle Name': 'Q', 'Last Name': 'Example', Labels: 'Friends ::: * myContacts',
  'E-mail 1 - Value': 'ada@example.com', 'Phone 1 - Value': '+34 600 000 001 ::: +34 600 000 002',
});
eq('google name parts', g.name, 'Ada Q Example');
eq('google drops the myContacts system label', g.tags, ['Friends']);
eq('google primary + alternate phone', [g.phone, g.altPhones], ['+34 600 000 001', ['+34 600 000 002']]);
eq('blank row -> null', m.rowToPerson({ 'First Name': '', 'E-mail 1 - Value': '' }), null);
eq('email-only contact is named by its email', m.normalizePerson(m.rowToPerson({ 'E-mail 1 - Value': 'only@example.com' })).name, 'only@example.com');
eq('generic csv tags', m.rowToPerson({ Name: 'Ann', Email: 'a@example.com', Tags: 'x, y' }).tags, ['x', 'y']);
eq('generic csv lat/lng', m.normalizePerson(m.rowToPerson({ Name: 'Ann', lat: '10.5', lng: '20.5' })).lat, 10.5);
eq('export guard apostrophe is stripped on import', m.rowToPerson({ Name: "'=SUM(A1)" }).name, '=SUM(A1)');
eq('geosource column round-trips', m.normalizePerson(m.rowToPerson({ Name: 'A', lat: '1', lng: '2', geosource: 'area-code' })).geoSource, 'area-code');
eq('unknown geosource is dropped', m.normalizePerson(m.rowToPerson({ Name: 'A', lat: '1', lng: '2', geosource: 'bogus' })).geoSource, 'imported');

// ---- normalisation ----
eq('legacy identifiers', ((p) => [p.email, p.phone])(m.normalizePerson({ name: 'A', identifiers: { emails: ['e@example.com'], phones: ['1'] } })), ['e@example.com', '1']);
eq('profession -> occupation', m.normalizePerson({ name: 'A', profession: 'Chef' }).occupation, 'Chef');
eq('latitude/longitude aliases', m.normalizePerson({ name: 'A', latitude: '41.4', longitude: '2.1' }).lat, 41.4);
eq('0,0 is rejected', m.normalizePerson({ name: 'A', lat: 0, lng: 0 }).lat, null);
eq('tier "Tier 2"', m.normalizePerson({ name: 'A', tier: 'Tier 2' }).tier, 2);
eq('tags string', m.normalizePerson({ name: 'A', tags: 'a, b ,a' }).tags, ['a', 'b']);
eq('legacy pin on a country centre is labelled country', m.normalizePerson({ name: 'A', lat: 39.8283, lng: -98.5795 }).geoSource, 'country');
eq('legacy pin elsewhere is labelled imported', m.normalizePerson({ name: 'A', lat: 41.1, lng: 2.2 }).geoSource, 'imported');

// ---- merge keys ----
const k1 = m.contactKeys(person({ id: 'x', phone: '+34 600 11 22 33' }));
const k2 = m.contactKeys(person({ id: 'y', phone: '600-112-233' }));
eq('same phone in two formats shares a key', k1.filter((k) => k2.includes(k)), ['t:600112233']);

// ---- merging (coordinates, not just labels) ----
const approx = person({ id: 'a', phone: '+1-818-555-0100', lat: 34.0522, lng: -118.2437, geoSource: 'area-code' });
m.fillMissing(approx, person({ id: 'b', phone: '+1-818-555-0100', lat: 39.8283, lng: -98.5795 }));
eq('coarse legacy pin does not replace an area-code pin', [approx.lat, approx.lng, approx.geoSource], [34.0522, -118.2437, 'area-code']);
const legacy = person({ id: 'l', phone: '+1-818-555-0100', lat: 39.8283, lng: -98.5795 });
m.fillMissing(legacy, m.applyInferredLocation(person({ id: 'n', phone: '+1-818-555-0100' })));
eq('area-code pin upgrades a country-centre pin', [legacy.lat, legacy.lng, legacy.geoSource], [34.0522, -118.2437, 'area-code']);
const explicit = person({ id: 'e', phone: '+1 646 555 0100', lat: 40.7, lng: -73.9 });
m.fillMissing(explicit, m.applyInferredLocation(person({ id: 'f', phone: '+1 646 555 0100' })));
eq('area-code never beats an explicitly imported pin', [explicit.lat, explicit.geoSource], [40.7, 'imported']);
const rough = person({ id: 'r', phone: '1', lat: 39.8283, lng: -98.5795, geoSource: 'country' });
m.fillMissing(rough, person({ id: 's', phone: '1', lat: 40.1, lng: -75.2, geoSource: 'geocoded' }));
eq('geocoded pin replaces an approximate one', [rough.lat, rough.geoSource], [40.1, 'geocoded']);
const placed = person({ id: 'p', phone: '2', lat: 10, lng: 10, geoSource: 'manual' });
m.fillMissing(placed, person({ id: 'q', phone: '2', lat: 20, lng: 20, geoSource: 'geocoded' }));
eq('hand-placed pin is never replaced', [placed.lat, placed.lng], [10, 10]);
const blank = person({ id: 'z', phone: '3' });
m.fillMissing(blank, person({ id: 'zz', phone: '3', email: 'z@example.com', tags: ['a'], lat: 5, lng: 6 }));
eq('blank target takes coords, email and tags', [blank.lat, blank.lng, blank.email, blank.tags], [5, 6, 'z@example.com', ['a']]);
const keep = person({ id: 'k', name: 'A', email: 'keep@example.com' });
m.fillMissing(keep, person({ id: 'kk', name: 'B', email: 'other@example.com' }));
eq('existing fields survive; the other value becomes an alternate', [keep.email, keep.altEmails, keep.name], ['keep@example.com', ['other@example.com'], 'A']);

// ---- vCard ----
const vcf = `BEGIN:VCARD
VERSION:3.0
N:Example;Pat;;;
FN:Pat Example
EMAIL;type=INTERNET;type=pref:pat@example.com
TEL;type=CELL;type=VOICE;type=pref:+1 540-555-0100
item1.TEL;type=pref:+34 600 111 222
item1.X-ABLabel:Mobile
ADR;type=HOME:;;1 Test Street;Springfield;VA;24141;USA
NOTE:Neighbor\\, friend
END:VCARD
BEGIN:VCARD
VERSION:3.0
N:;Solo;;;
FN:Solo
TEL;type=CELL;type=VOICE;type=pref:+31 600000000
END:VCARD`;
const v = m.parseVCF(vcf);
eq('vcf: two cards', v.length, 2);
eq('vcf: email with params', v[0].email, 'pat@example.com');
eq('vcf: phones with params and item prefix', [v[0].phone, v[0].altPhones], ['+1 540-555-0100', ['+34 600 111 222']]);
eq('vcf: address parts', [v[0].city, v[0].region, v[0].country], ['Springfield', 'VA', 'USA']);
eq('vcf: note unescaping', v[0].notes, 'Neighbor, friend');
eq('vcf: second card', [v[1].name, v[1].phone], ['Solo', '+31 600000000']);

// ---- location text ----
eq('"City, Country"', m.parseLocationText('Madrid, Spain'), { city: 'Madrid', region: null, country: 'Spain' });
eq('"City, Region, Country"', m.parseLocationText('Austin, TX, USA'), { city: 'Austin', region: 'TX', country: 'USA' });
eq('country only', m.parseLocationText('Italy'), { country: 'Italy' });

// ---- escaping ----
eq('esc neutralises markup and quotes', m.esc('<img src=x onerror=alert(1)>"\''), '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;');

// ---- CSV formula safety ----
eq('formula is neutralised', m.csvSafe('=HYPERLINK("http://x")'), "'=HYPERLINK(\"http://x\")");
eq('@ and - are neutralised', [m.csvSafe('@cmd'), m.csvSafe('-cmd')], ["'@cmd", "'-cmd"]);
eq('international phone numbers are left alone', [m.csvSafe('+34 600 111 222'), m.csvSafe('+1 (555) 010-0100')], ['+34 600 111 222', '+1 (555) 010-0100']);
eq('several phone numbers in one cell are left alone', m.csvSafe('+34 600 111 222 ::: +34 600 111 333'), '+34 600 111 222 ::: +34 600 111 333');
eq('ordinary text is untouched', m.csvSafe('Hello'), 'Hello');

// ---- duplicate finder ----
const D = (id, name, extra = {}) => m.normalizePerson({ id, name, ...extra });
const reasons = (people, ignored) => m.findDuplicateCandidates(people, ignored).map((c) => [c.a.name, c.b.name, c.reason]);
eq('same name, accents ignored', reasons([D('1', 'Jose Perez', { email: 'a@example.com' }), D('2', 'José Pérez', { email: 'b@example.com' })]),
  [['Jose Perez', 'José Pérez', 'Same name']]);
eq('same email', reasons([D('1', 'A', { email: 'x@example.com' }), D('2', 'B', { email: 'X@example.com' })]),
  [['A', 'B', 'Same email address']]);
eq('same phone, different formats', reasons([D('1', 'A', { phone: '+34 600 111 222' }), D('2', 'B', { phone: '600-111-222' })]),
  [['A', 'B', 'Same phone number']]);
eq('first name + complementary details', reasons([D('1', 'Alex', { phone: '+1 555 010 0100' }), D('2', 'Alex Example', { email: 'n@example.com' })]).map((r) => r[2]),
  ['Same first name, and the details complement each other']);
eq('first name + conflicting phones is NOT flagged', reasons([D('1', 'Abel', { phone: '+34 600 000 001' }), D('2', 'Abel Che', { phone: '+34 600 000 002' })]), []);
eq('unrelated people are not flagged', reasons([D('1', 'Alice', { email: 'a@example.com' }), D('2', 'Bob', { email: 'b@example.com' })]), []);
eq('email-style names are never matched by name', reasons([D('1', 'a@example.com'), D('2', 'a@example.com', { phone: '+34 600 000 009' })]).map((r) => r[2]).filter((r) => r === 'Same name'), []);
const pairs = m.findDuplicateCandidates([D('1', 'Pat Dup', { email: 'p@example.com' }), D('2', 'Pat Dup', { email: 'q@example.com' })]);
eq('dismissed pairs stay hidden', m.findDuplicateCandidates([pairs[0].a, pairs[0].b], new Set([pairs[0].key])), []);
eq('exact matches sort before fuzzy ones', reasons([
  D('1', 'Alex', { phone: '+1 555 010 0100' }), D('2', 'Alex Example', { email: 'n@example.com' }),
  D('3', 'Twin', { email: 't@example.com' }), D('4', 'Twin', { email: 'u@example.com' }),
]).map((r) => r[2]), ['Same name', 'Same first name, and the details complement each other']);
eq('merge score prefers the fuller record', m.mergeScore(D('1', 'A', { email: 'a@example.com', phone: '1', tags: ['x'] })) > m.mergeScore(D('2', 'A')), true);

// ---- regression: a contact listing one email twice must never be paired with itself (merging would delete it) ----
const twice = m.normalizePerson(m.rowToPerson({ 'First Name': 'Sam', 'E-mail 1 - Value': 'Sam@Example.com', 'E-mail 2 - Value': 'sam@example.com', 'Phone 1 - Value': '+34 600 000 111', 'Phone 2 - Value': '600-000-111' }));
eq('alternates never repeat the primary (case-insensitive)', twice.altEmails, []);
eq('alternate phones never repeat the primary (any format)', twice.altPhones, []);
eq('contactKeys are unique', m.contactKeys(twice).length, new Set(m.contactKeys(twice)).size);
eq('a lone contact has no duplicate candidates', m.findDuplicateCandidates([twice]), []);
const selfAlt = m.normalizePerson({ id: 's1', name: 'Sam', email: 'a@example.com', altEmails: ['a@example.com'], altPhones: [] });
selfAlt.altEmails = ['a@example.com']; // even if an old save left the repeat in place
eq('no self-pair even with a stale repeated alternate', m.findDuplicateCandidates([selfAlt, D('s2', 'Other')]), []);

// ---- sample data for the welcome screen ----
const sample = m.SAMPLE_PEOPLE.map((p) => m.normalizePerson({ ...p }));
eq('sample: has a worldwide spread', sample.length >= 12 && new Set(sample.map((p) => p.country)).size === sample.length, true);
eq('sample: every contact is on the map and precisely sourced', sample.every((p) => Number.isFinite(p.lat) && p.geoSource === 'geocoded'), true);
eq('sample: emails are all on example.com (fictional)', sample.every((p) => /@example\.com$/.test(p.email)), true);
eq('sample: ids are unique and stable', new Set(sample.map((p) => p.id)).size === sample.length && sample[0].id === 'sample-1', true);
eq('sample: tiers are valid', sample.every((p) => [1, 2, 3].includes(p.tier)), true);
eq('sample: not flagged as duplicates of each other', m.findDuplicateCandidates(sample), []);
eq('sample: all tagged Sample so they are easy to select and remove', sample.every((p) => p.tags.includes('Sample')), true);

// ---- three-way merge for cloud sync ----
const P = (id, extra = {}) => m.normalizePerson({ id, name: `Person ${id}`, ...extra });
const names = (r) => r.list.map((p) => p.id).sort();
const find = (r, id) => r.list.find((p) => p.id === id);
const base2 = [P('a', { email: 'a@example.com' }), P('b', { email: 'b@example.com' })];
const copy = (l) => JSON.parse(JSON.stringify(l));

let r = m.threeWayMerge(base2, copy(base2), copy(base2));
eq('merge: nothing changed anywhere', [names(r), r.stats.edited, r.stats.added], [['a', 'b'], 0, 0]);

{ const local = copy(base2); local[0].tier = 3; const remote = copy(base2); remote[0].notes = 'from cloud';
  r = m.threeWayMerge(base2, local, remote);
  eq('merge: different fields of one contact are both kept', [find(r, 'a').tier, find(r, 'a').notes], [3, 'from cloud']); }

{ const local = copy(base2); local[0].tier = 3; const remote = copy(base2); remote[0].tier = 1;
  r = m.threeWayMerge(base2, local, remote);
  eq('merge: same field changed on both sides -> this device wins', find(r, 'a').tier, 3); }

{ const local = copy(base2); local[0].tier = 3; const remote = copy(base2); remote[0].tier = 1; remote[1].tier = 2;
  r = m.threeWayMerge(base2, local, remote);
  eq('merge: untouched-here fields still follow the cloud', find(r, 'b').tier, 2); }

{ const local = [...copy(base2), P('c')]; const remote = [...copy(base2), P('d')];
  r = m.threeWayMerge(base2, local, remote);
  eq('merge: new contacts on both sides are both kept', names(r), ['a', 'b', 'c', 'd']); }

{ const local = [copy(base2)[0]]; const remote = copy(base2);
  r = m.threeWayMerge(base2, local, remote);
  eq('merge: deleted here and untouched in the cloud -> deleted', names(r), ['a']); }
{ const local = [copy(base2)[0]]; const remote = copy(base2); remote[1].notes = 'edited elsewhere';
  r = m.threeWayMerge(base2, local, remote);
  eq('merge: deleted here but edited in the cloud -> kept', names(r), ['a', 'b']); }
{ const local = copy(base2); const remote = [copy(base2)[0]];
  r = m.threeWayMerge(base2, local, remote);
  eq('merge: deleted in the cloud and untouched here -> deleted', names(r), ['a']); }
{ const local = copy(base2); local[1].notes = 'edited here'; const remote = [copy(base2)[0]];
  r = m.threeWayMerge(base2, local, remote);
  eq('merge: deleted in the cloud but edited here -> kept', names(r), ['a', 'b']); }

{ const local = [...copy(base2), P('n1', { email: 'a@example.com', tags: ['x'] })]; const remote = copy(base2);
  r = m.threeWayMerge(base2, local, remote);
  eq('merge: a new local contact matching an existing one is de-duplicated, not doubled', [names(r), find(r, 'a').tags], [['a', 'b'], ['x']]); }

{ const b = [P('a', { lat: 10, lng: 10, geoSource: 'phone' })]; const local = copy(b); local[0].lat = 20; local[0].lng = 30; local[0].geoSource = 'manual';
  const remote = copy(b); remote[0].lat = 99; remote[0].geoSource = 'geocoded';
  r = m.threeWayMerge(b, local, remote);
  eq('merge: a pin moves as one unit (never half one place, half another)', [find(r, 'a').lat, find(r, 'a').lng, find(r, 'a').geoSource], [20, 30, 'manual']); }

{ const local = copy(base2); local[0].tags = ['x', 'y']; const remote = copy(base2); remote[0].tags = ['y', 'z'];
  r = m.threeWayMerge(base2, local, remote);
  eq('merge: tags changed on both sides are combined', find(r, 'a').tags.slice().sort(), ['x', 'y', 'z']); }

{ const local = copy(base2); local[0].tags = ['mine']; const remote = copy(base2);
  r = m.threeWayMerge(base2, local, remote);
  eq('merge: tags changed only here follow this device (so removing a tag sticks)', find(r, 'a').tags, ['mine']); }

{ const local = copy(base2); const remote = copy(base2); const before = JSON.stringify(local);
  m.threeWayMerge(base2, local, remote);
  eq('merge: does not modify its inputs', JSON.stringify(local), before); }

{ const list = [P('a', { email: 'a@example.com' })]; const add = m.mergeInto(list, [P('z', { email: 'A@example.com' }), P('y')]);
  eq('mergeInto: matches by email ignoring case, adds the rest', [add, list.map((p) => p.id)], [{ added: 1, merged: 1 }, ['a', 'y']]); }

// ---- list sorting ----
const S = (name, extra = {}) => m.normalizePerson({ id: name, name, ...extra });
const sortList = [S('Zed', { tier: 2, lat: 1, lng: 1, addedAt: '2026-01-01' }), S('álvaro', { addedAt: '2026-03-01' }), S('Bea', { tier: 1, lat: 2, lng: 2, addedAt: '2026-02-01' }), S('Carl', { tier: 2, addedAt: '2026-03-01' })];
const order = (mode) => m.sortPeople(sortList, mode).map((p) => p.name);
eq('sort: A to Z ignores accents and case', order('name'), ['álvaro', 'Bea', 'Carl', 'Zed']);
eq('sort: recently added, ties by name', order('recent'), ['álvaro', 'Carl', 'Bea', 'Zed']);
eq('sort: no pin first', order('nopin'), ['álvaro', 'Carl', 'Bea', 'Zed']);
eq('sort: by tier, untiered last', order('tier'), ['Bea', 'Carl', 'Zed', 'álvaro']);
eq('sort: does not reorder the original list', sortList.map((p) => p.name), ['Zed', 'álvaro', 'Bea', 'Carl']);

// ---- last contacted / catch-up ----
const NOW = new Date(2026, 9, 18); // 18 Oct 2026, pinned so these tests never depend on today's date
eq('days since: same day', m.daysSince('2026-10-18', NOW), 0);
eq('days since: 30 days', m.daysSince('2026-09-18', NOW), 30);
eq('days since: across a year boundary', m.daysSince('2025-10-18', NOW), 365);
eq('days since: invalid or empty -> null', [m.daysSince(''), m.daysSince('yesterday'), m.daysSince(null)], [null, null, null]);
eq('ago label', [0, 1, 5, 20, 100, 800].map(m.agoLabel), ['today', 'yesterday', '5 days ago', '3 weeks ago', '3 months ago', '2 years ago']);
const due = (tier, last) => m.needsCatchUp(m.normalizePerson({ id: 'x', name: 'X', tier, lastContacted: last }), NOW);
eq('catch-up: untiered contacts are never due', due(null, '2020-01-01'), false);
eq('catch-up: close friend after 31 days is due, at 30 is not', [due(1, '2026-09-17'), due(1, '2026-09-18')], [true, false]);
eq('catch-up: friend cadence is 90 days', [due(2, '2026-07-20'), due(2, '2026-07-19')], [false, true]);
eq('catch-up: acquaintance cadence is 180 days', [due(3, '2026-04-21'), due(3, '2026-04-20')], [false, true]);
eq('catch-up: a tiered contact never logged is due', due(2, null), true);
eq('normalize: keeps a valid date, trims a timestamp, drops junk', [person({ lastContacted: '2026-03-04' }).lastContacted, person({ lastContacted: '2026-03-04T10:00:00Z' }).lastContacted, person({ lastContacted: 'soon' }).lastContacted], ['2026-03-04', '2026-03-04', null]);
eq('csv: last contacted column is read', m.normalizePerson(m.rowToPerson({ Name: 'A', lastcontacted: '2026-02-01' })).lastContacted, '2026-02-01');
{ const a = person({ id: 'a', phone: '1', lastContacted: '2026-01-01' }); m.fillMissing(a, person({ id: 'b', phone: '1', lastContacted: '2026-05-01' }));
  const b = person({ id: 'c', phone: '2', lastContacted: '2026-06-01' }); m.fillMissing(b, person({ id: 'd', phone: '2', lastContacted: '2026-02-01' }));
  eq('merge keeps the most recent contact date', [a.lastContacted, b.lastContacted], ['2026-05-01', '2026-06-01']); }
{ const base3 = [person({ id: 'a', tier: 1, lastContacted: '2026-01-01' })]; const local = JSON.parse(JSON.stringify(base3)); local[0].lastContacted = '2026-09-01';
  eq('sync merge: logging contact on one device survives', m.threeWayMerge(base3, local, JSON.parse(JSON.stringify(base3))).list[0].lastContacted, '2026-09-01'); }
{ const L = [person({ id: 'p', name: 'Recent', tier: 1, lastContacted: '2026-10-10' }), person({ id: 'q', name: 'Old', tier: 1, lastContacted: '2025-01-01' }), person({ id: 'r', name: 'Never', tier: 1 }), person({ id: 's', name: 'Mid', tier: 1, lastContacted: '2026-08-01' })];
  eq('sort: longest since contact, never-contacted first', m.sortPeople(L, 'catchup').map((p) => p.name), ['Never', 'Old', 'Mid', 'Recent']); }

{ const L = [person({ id: 'u1', name: 'Aaa untiered' }), person({ id: 'p', name: 'Fresh', tier: 1, lastContacted: '2026-10-17' }), person({ id: 'q', name: 'Overdue', tier: 1, lastContacted: '2025-01-01' }), person({ id: 'n', name: 'Never', tier: 2 })];
  eq('sort: tiered and due first, then tiered but up to date, then untiered', m.sortPeople(L, 'catchup').map((p) => p.name), ['Never', 'Overdue', 'Fresh', 'Aaa untiered']); }

// ---- bloom layout: pins must never overlap each other or the hub, and the fit must respect the space given ----
{ const minGap = (lay) => { let m = Infinity; for (let i = 0; i < lay.length; i++) for (let j = i + 1; j < lay.length; j++) m = Math.min(m, Math.hypot(lay[i].x - lay[j].x, lay[i].y - lay[j].y)); return m; };
  const hubGap = (lay) => Math.min(...lay.map((o) => Math.hypot(o.x, o.y)));
  const bad = [];
  for (let n = 1; n <= m.BLOOM.max; n++) { const lay = m.bloomLayout(n); if (lay.length !== n) bad.push(`n=${n} len`); if (n > 1 && minGap(lay) < 38) bad.push(`n=${n} pins ${minGap(lay).toFixed(1)}px apart`); if (hubGap(lay) < m.BLOOM.hubR + 17 + 2) bad.push(`n=${n} touches hub`); }
  eq('bloom: no overlaps for 1..max contacts', bad, []);
  eq('bloom: 0 contacts is empty', m.bloomLayout(0), []);
  const reach = (n) => Math.max(...m.bloomLayout(n).map((o) => Math.hypot(o.x, o.y))) + 17;
  eq('bloom: fit never exceeds the available radius', [10, 30, 90, 160, 400].every((a) => reach(m.bloomFit(500, a)) <= a || m.bloomFit(500, a) === 1), true);
  eq('bloom: small clusters fit entirely, huge ones are capped', [m.bloomFit(5, 300), m.bloomFit(500, 2000)], [5, m.BLOOM.max]);
}

// ---- birthdays ----
{ const pb = m.parseBirthday;
  eq('birthday: full dates in several shapes', [pb('1990-05-21'), pb('19900521'), pb('1990/05/21'), pb('1990-05-21T00:00:00Z')], ['1990-05-21', '1990-05-21', '1990-05-21', '1990-05-21']);
  eq('birthday: no-year shapes (Google --MM-DD, vCard, typed)', [pb('--05-21'), pb('--0521'), pb('05-21'), pb('-05-21')], ['--05-21', '--05-21', '--05-21', '--05-21']);
  eq('birthday: placeholder years mean "no year"', [pb('1604-05-21'), pb('0000-05-21'), pb('2999-05-21')], ['--05-21', '--05-21', '--05-21']);
  eq('birthday: junk and impossible dates are rejected', [pb(''), pb(null), pb('soon'), pb('1990-13-01'), pb('1990-02-30'), pb('--04-31'), pb('00-12')], [null, null, null, null, null, null, null]);
  eq('birthday: 29 Feb is allowed', [pb('--02-29'), pb('1992-02-29')], ['--02-29', '1992-02-29']);
  eq('birthday: input form drops the leading dashes', [m.birthdayInput('--05-21'), m.birthdayInput('1990-05-21'), m.birthdayInput(null)], ['05-21', '1990-05-21', '']);
  const on = new Date(2026, 9, 22); // 22 Oct 2026
  eq('birthday: today is 0 days, with the age they turn', m.nextBirthday({ birthday: '1990-10-22' }, on), { days: 0, age: 36, year: 2026 });
  eq('birthday: tomorrow', m.nextBirthday({ birthday: '1990-10-23' }, on).days, 1);
  eq('birthday: one that already passed this year rolls to next year', m.nextBirthday({ birthday: '1990-10-21' }, on), { days: 364, age: 37, year: 2027 });
  eq('birthday: no year means no age', m.nextBirthday({ birthday: '--12-25' }, on), { days: 64, age: null, year: 2026 });
  eq('birthday: no birthday is null', m.nextBirthday({}, on), null);
  eq('birthday: year-end wraps (31 Dec -> 2 Jan)', m.nextBirthday({ birthday: '--01-02' }, new Date(2026, 11, 31)).days, 2);
  eq('birthday: 29 Feb in a non-leap year lands on 1 Mar', m.nextBirthday({ birthday: '--02-29' }, new Date(2027, 1, 1)).days, 28);
  eq('birthday: soon window', [m.bdaySoon({ birthday: '--11-05' }, 30, on), m.bdaySoon({ birthday: '--12-25' }, 30, on), m.bdaySoon({}, 30, on)], [true, false, false]);
  eq('birthday: labels', [m.birthdayLabel(0), m.birthdayLabel(1), m.birthdayLabel(5)], ['today', 'tomorrow', 'in 5 days']);
  eq('normalize: tidies a birthday and drops junk', [person({ birthday: '19900521' }).birthday, person({ birthday: 'whenever' }).birthday], ['1990-05-21', null]);
  eq('csv: Google "Birthday" column is read', m.normalizePerson(m.rowToPerson({ Name: 'A', Birthday: '--05-21' })).birthday, '--05-21');
  eq('vcard: BDAY is read', m.parseVCF('BEGIN:VCARD\nFN:Test Person\nBDAY:19900521\nEND:VCARD').map((x) => m.normalizePerson(x).birthday), ['1990-05-21']);
  { const a = person({ id: 'a', phone: '1' }); m.fillMissing(a, person({ id: 'b', phone: '1', birthday: '1990-05-21' }));
    eq('merge fills a missing birthday', a.birthday, '1990-05-21'); }
  { const base4 = [person({ id: 'a', tier: 1 })]; const local = JSON.parse(JSON.stringify(base4)); local[0].birthday = '--05-21';
    eq('sync merge: a birthday added on one device survives', m.threeWayMerge(base4, local, JSON.parse(JSON.stringify(base4))).list[0].birthday, '--05-21'); }
  const today = new Date(); const rel = (n) => { const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + n); return `--${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  eq('sort: next birthday first, people without one last', m.sortPeople([person({ id: 'x', name: 'None' }), person({ id: 'y', name: 'Later', birthday: rel(20) }), person({ id: 'z', name: 'Soon', birthday: rel(2) })], 'birthday').map((q) => q.name), ['Soon', 'Later', 'None']);
}

// ---- Together helpers ----
{ const pe = m.parseEmails('Ana@Example.test, bob@example.test;  <carol@example.test>\nana@example.test not-an-email x@y');
  eq('emails: lower-cased, de-duplicated, separators of every kind', pe.valid, ['ana@example.test', 'bob@example.test', 'carol@example.test']);
  eq('emails: junk is reported, not invited', pe.invalid, ['not-an-email', 'x@y']);
  eq('emails: empty input', m.parseEmails('  '), { valid: [], invalid: [] });
  eq('names: split, trimmed, unique ignoring case', m.splitNames('Ana,  Bob Smith\nana; '), ['Ana', 'Bob Smith']);
  eq('names: capped at 30 and 60 characters each', [m.splitNames(Array.from({ length: 40 }, (_, i) => `n${i}`).join(',')).length, m.splitNames('x'.repeat(100))[0].length], [30, 60]);
  const me = 'u1';
  eq('circle title: a group uses its name', m.circleTitle({ kind: 'group', name: 'Trip crew', members: [] }, me), 'Trip crew');
  eq('circle title: a one-to-one chat shows the other person', m.circleTitle({ kind: 'direct', members: [{ user_id: 'u1', name: 'me' }, { user_id: 'u2', name: 'Bob' }], pending: [] }, me), 'Bob');
  eq('circle title: a chat still waiting shows who was invited', m.circleTitle({ kind: 'direct', members: [{ user_id: 'u1', name: 'me' }], pending: [{ id: 'i', email: 'dave@example.test' }] }, me), 'dave@example.test');
}

// ---- near me / today / photos ----
{ const km = (a, b) => Math.round(m.haversineKm(a, b));
  eq('distance: Vigo to Madrid is about 465 km, a city to itself is 0', [km({ lat: 42.24, lng: -8.72 }, { lat: 40.42, lng: -3.70 }), km({ lat: 10, lng: 10 }, { lat: 10, lng: 10 })], [465, 0]);
  eq('distance: crosses the date line sensibly', km({ lat: 0, lng: 179 }, { lat: 0, lng: -179 }), 222);
  const here = { lat: 42.24, lng: -8.72 };
  const ppl = [person({ id: 'a', name: 'Pontevedra', lat: 42.43, lng: -8.64, geoSource: 'manual' }), person({ id: 'b', name: 'Country guess', lat: 42.3, lng: -8.7, geoSource: 'country' }),
    person({ id: 'c', name: 'Madrid', lat: 40.42, lng: -3.7, geoSource: 'geocoded' }), person({ id: 'd', name: 'No pin' }), person({ id: 'e', name: 'Phone guess', lat: 42.2, lng: -8.7, geoSource: 'phone' })];
  eq('near: only precise pins inside the radius, nearest first', m.nearbyPeople(ppl, here, 50).map((x) => x.p.name), ['Pontevedra']);
  eq('near: a bigger radius widens it, approximate pins never count', m.nearbyPeople(ppl, here, 600).map((x) => x.p.name), ['Pontevedra', 'Madrid']);
  eq('near: geoPrecise', ppl.map((p) => m.geoPrecise(p)), [true, false, true, false, false]);
  eq('photo: fits inside the box and is never enlarged', [m.fitWithin(4000, 3000, 1280), m.fitWithin(600, 400, 1280), m.fitWithin(3000, 4000, 320)], [{ w: 1280, h: 960 }, { w: 600, h: 400 }, { w: 240, h: 320 }]);
  const now = new Date(2026, 9, 22);
  const dt = (n) => { const x = new Date(2026, 9, 22 + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const md = (n) => `--${dt(n).slice(5)}`;
  const t1 = m.buildToday([
    person({ id: '1', name: 'Today bday', birthday: md(0) }), person({ id: '2', name: 'Soon bday', birthday: md(5) }), person({ id: '3', name: 'Far bday', birthday: md(20) }),
    person({ id: '4', name: 'Wished already', birthday: md(1), wishedYear: 2026 }),
    person({ id: '5', name: 'Overdue a lot', tier: 1, lastContacted: '2025-01-01' }), person({ id: '6', name: 'Never contacted', tier: 2 }),
    person({ id: '7', name: 'Overdue a little', tier: 1, lastContacted: dt(-40) }), person({ id: '8', name: 'Up to date', tier: 1, lastContacted: dt(-3) }),
    person({ id: '9', name: 'Snoozed', tier: 1, lastContacted: '2025-01-01', snoozedUntil: dt(3) }), person({ id: '10', name: 'Untiered' }),
  ], now);
  eq('today: birthdays this week, soonest first, wished ones and far ones left out', t1.birthdays.map((x) => x.p.name), ['Today bday', 'Soon bday']);
  eq('today: catch-ups are people overdue since a real date, most overdue first; snoozed and untiered left out', t1.catchUp.map((x) => x.p.name), ['Overdue a lot', 'Overdue a little']);
eq('today: someone never logged is a "say hello" suggestion, not a debt', [t1.hello.map((x) => x.p.name), t1.helloTotal], [['Never contacted'], 1]);
  eq('snooze ends: a snoozed contact comes back after the date', m.needsCatchUp(person({ tier: 1, lastContacted: '2025-01-01', snoozedUntil: dt(3) }), new Date(2026, 9, 26)), true);
  eq('normalize: snooze and wished year are validated', [person({ snoozedUntil: '2026-11-01T00:00' }).snoozedUntil, person({ snoozedUntil: 'x' }).snoozedUntil, person({ wishedYear: '2026' }).wishedYear, person({ wishedYear: 'no' }).wishedYear], ['2026-11-01', null, 2026, null]);
}

// ---- command palette matching ----
{ const s = m.scoreMatch;
  eq('palette: exact beats prefix beats word-start beats inside', [s('ava', 'Ava'), s('ava', 'Ava Testperson'), s('test', 'Ava Testperson'), s('stpe', 'Ava Testperson')].every((v, i, a) => i === 0 || a[i - 1] > v), true);
  eq('palette: accents and case do not matter', [s('jose', 'José Martínez') > 0, s('MARTIN', 'José Martínez') > 0], [true, true]);
  eq('palette: several words in any order', s('martinez jose', 'José Martínez') > 0, true);
  eq('palette: letters in order are a weak match, shorter than 3 letters are not', [s('jmz', 'José Martínez') > 0, s('jz', 'José Martínez')], [true, -1]);
  eq('palette: no match, and an empty query matches everything', [s('zzz', 'Ava'), s('', 'Ava')], [-1, 0]);
  eq('palette: matches inside an email address by its parts', s('example', 'ava@example.test') > 0, true);
}

// ---- reaching people ----
const wa = (phone, country) => m.waNumber({ phone, country });
eq('WhatsApp: +34 mobile', wa('+34 600 111 222'), '34600111222');
eq('WhatsApp: 00 prefix', wa('0034 600 111 222'), '34600111222');
eq('WhatsApp: a bare Spanish mobile', wa('665 21 05 45'), '34665210545');
eq('WhatsApp: a bare US number', wa('(585) 555-0123'), '15855550123');
eq('WhatsApp: a country we have no dialling table for still works with "+"', wa('+593 99 123 4567'), '593991234567');
eq('WhatsApp: never for a Spanish landline', wa('+34 986 123 456'), null);
eq('WhatsApp: a bare number that contradicts the contact’s country is not guessed', wa('585-555-0123', 'Spain'), null);
eq('WhatsApp: too short or empty', [wa('12345'), wa(''), wa(null)], [null, null, null]);
eq('landline detection', [m.isLandline({ phone: '986 00 00 00' }), m.isLandline({ phone: '600 111 222' }), m.isLandline({ phone: '+1 212 555 0100' })], [true, false, false]);

// ---- place names instead of coordinates ----
eq('place: city and country', m.placeName({ city: 'Vigo', country: 'Spain' }), 'Vigo, Spain');
eq('place: not repeated when city is the country', m.placeName({ city: 'Singapore', country: 'Singapore' }), 'Singapore');
const ny = m.inferLocation({ phones: ['+1 646-555-0100'] });
eq('place: metro from the area code', m.placeName(ny), 'New York area');
eq('place: every metro lines up with its area code', [['585-555-0100', 'Rochester area'], ['617-555-0100', 'Boston area'], ['907-555-0100', 'Anchorage area'], ['+34 986 000 000', 'Vigo area'], ['+34 954 000 000', 'Seville area']]
  .map(([n, want]) => m.placeName(m.inferLocation({ phones: [n] })) === want), [true, true, true, true, true]);
eq('place: country only', m.placeName({ country: 'France', geoSource: 'country' }), 'France');
eq('place: nothing known', m.placeName({}), '');

// ---- sorting into tiers ----
const q = m.tierQueue([person({ id: 'a', name: 'Email only', email: 'a@example.com' }), person({ id: 'b', name: 'Phone and birthday', phone: '+34 600 000 000', birthday: '05-21' }),
  person({ id: 'c', name: 'Already sorted', tier: 2, phone: '+34 600 000 001' }), person({ id: 'd', name: 'Skipped', phone: '+34 600 000 002' }), person({ id: 'e', name: 'Name only' })], new Set(['d']));
eq('tier queue: best-known first; sorted and skipped people left out', q.map((p) => p.name), ['Phone and birthday', 'Email only', 'Name only']);
const many = Array.from({ length: 10 }, (_, i) => person({ id: 'h' + i, name: 'H' + i, tier: i < 2 ? 1 : 3 }));
const day1 = m.buildToday(many, new Date(2026, 11, 26)); const day1b = m.buildToday(many, new Date(2026, 11, 26, 23, 0));
eq('say hello: three a day, closest friends first', [day1.hello.length, day1.hello[0].p.tier, day1.hello[1].p.tier, day1.helloTotal], [3, 1, 1, 10]);
eq('say hello: the same picks all day', day1.hello.map((x) => x.p.id), day1b.hello.map((x) => x.p.id));

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
