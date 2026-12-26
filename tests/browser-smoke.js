// End-to-end smoke test of Orbita's core flows, run INSIDE the app page (the unit tests only cover pure functions).
//
//   1. Serve the app (e.g. `npx serve -l 8790 .`) and open it in a browser. No account is needed.
//   2. Paste this whole file into the DevTools console (or evaluate it with a browser tool). It resolves to a list of results.
//
// It backs up whatever contacts the page holds, works on synthetic people only, and restores everything at the end.
(async () => {
  const app = window.orbita; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const results = []; const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: cond ? '' : String(extra) });
  const keep = { people: JSON.stringify(app.people), theme: app.theme, local: ['orbita-tier-skip', 'orbita-recent-places'].map((k) => [k, localStorage.getItem(k)]), geocode: app.geocode };
  const reset = (list = []) => { app.people = list; app.saveToStorage(); app.clearFilters(); app.updateMap({ fit: true }); };
  const toasts = () => [...document.querySelectorAll('.toast')].map((e) => e.firstChild.textContent);
  const quiet = () => document.querySelector('.toasts')?.replaceChildren();
  try {
    reset();
    // ---- add a contact through the real form ----
    app.showAddContactModal();
    const set = (id, v) => { document.getElementById(id).value = v; };
    set('contactName', 'Smoke Alpha'); set('contactEmail', 'alpha@example.test'); set('contactPhone', '+34 600 111 222'); set('contactCompany', 'Acme'); set('contactTags', 'Work, Friends'); set('contactBirthday', '05-21'); set('contactNotes', 'line one\nline two');
    app.submitContactForm(); await sleep(300);
    const alpha = app.people.find((p) => p.name === 'Smoke Alpha');
    ok('add contact via the form', alpha && alpha.company === 'Acme' && alpha.tags.join() === 'Work,Friends' && alpha.birthday === '--05-21' && /line two/.test(alpha.notes), JSON.stringify(alpha));
    ok('the new contact gets an approximate pin from the phone number', alpha && Number.isFinite(alpha.lat) && /phone|country/.test(alpha.geoSource || ''), alpha && alpha.geoSource);
    // ---- edit, tier, contacted, undo ----
    app.commitField(alpha, 'occupation', 'Chef'); ok('inline edit saves', alpha.occupation === 'Chef');
    app.commitField(alpha, 'birthday', 'not a date'); ok('a bad birthday is refused and the old one kept', alpha.birthday === '--05-21');
    app.commitField(alpha, 'tier', '2'); ok('tier can be set', alpha.tier === 2);
    app.applyTierFilter(2); ok('tier filter shows them', app.visiblePeople.length === 1); app.applyTierFilter(2); app.clearFilters();
    quiet(); app.withUndo('Logged', () => { alpha.lastContacted = todayStr(); }); ok('contacted today recorded', alpha.lastContacted === todayStr());
    document.querySelector('.toast button')?.click(); await sleep(200); ok('undo restores the previous state', !app.people.find((p) => p.name === 'Smoke Alpha').lastContacted);
    // ---- delete and undo ----
    quiet(); app.deleteContact(alpha.id); ok('delete removes them', !app.people.some((p) => p.name === 'Smoke Alpha'));
    document.querySelector('.toast button')?.click(); await sleep(200); ok('delete can be undone', app.people.some((p) => p.name === 'Smoke Alpha'));
    // ---- CSV import: Google-style headers, quotes, multi-line notes, accents, several emails ----
    reset();
    const csv = '\uFEFFFirst Name,Last Name,E-mail 1 - Value,E-mail 2 - Value,Phone 1 - Value,Organization Name,Notes,Labels,Birthday,Address 1 - City,Address 1 - Country\n'
      + 'José,Martínez,jose@example.test,jm2@example.test,+34 986 000 001,"Café ""Sol"", S.L.","Met in Vigo.\nLoves ""sailing"".",Friends ::: Work,1990-05-21,Vigo,Spain\n'
      + 'Åsa,Öberg,asa@example.test,,,Volvo,,* myContacts,--12-25,Gothenburg,Sweden\n'
      + ',,only@example.test,,,,,,,,\n'
      + 'Dup,Licate,dup@example.test,,,,,,,,\n';
    const r1 = await app.importCsvInput(csv); await sleep(300);
    const jose = app.people.find((p) => /Mart/.test(p.name));
    ok('CSV: four rows become four contacts', app.people.length === 4, app.people.map((p) => p.name).join('|'));
    ok('CSV: accents, quotes, newlines and extra emails survive', jose && jose.name === 'José Martínez' && jose.company === 'Café "Sol", S.L.' && /Loves "sailing"/.test(jose.notes) && jose.altEmails.includes('jm2@example.test'), JSON.stringify(jose));
    ok('CSV: birthday and labels are read', jose && jose.birthday === '1990-05-21' && jose.tags.includes('Friends') && jose.tags.includes('Work'));
    ok('CSV: a row with only an email still gets a name', app.people.some((p) => p.email === 'only@example.test' && p.name));
    const before = app.people.length; await app.importCsvInput(csv); await sleep(300);
    ok('CSV: importing the same file again does not duplicate anyone', app.people.length === before, `${before} -> ${app.people.length}`);
    // ---- export CSV and JSON, then restore them ----
    let blobs = []; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { blobs.push(b); return orig.call(URL, b); };
    app.exportToCSV(); app.exportToJSON(); await sleep(200); URL.createObjectURL = orig;
    const csvOut = await blobs[0].text(); const jsonOut = JSON.parse(await blobs[1].text());
    ok('export CSV has a header and one line per contact (plus the quoted newline)', csvOut.split('\n')[0].includes('name') && csvOut.includes('Café "Sol"') || csvOut.includes('"Café ""Sol"", S.L."'), csvOut.slice(0, 120));
    ok('export JSON holds every contact', jsonOut.people.length === app.people.length);
    const snapshot = JSON.stringify(app.people.map((p) => [p.name, p.email, p.tier, p.birthday]));
    reset(); await app.importCsvInput(csvOut); await sleep(300);
    ok('a CSV export imports back to the same people', JSON.stringify(app.people.map((p) => [p.name, p.email, p.tier, p.birthday]).sort()) === JSON.stringify(JSON.parse(snapshot).sort()), `${app.people.length} people`);
    reset(); app.finishImport(jsonOut.people, 'JSON'); await sleep(200);
    ok('a JSON backup restores everyone', app.people.length === jsonOut.people.length);
    // ---- duplicates ----
    reset([{ id: 'd1', name: 'Dana Duplicate', email: 'dana@example.test', tags: [], altEmails: [], altPhones: [] }, { id: 'd2', name: 'Dana Duplicate', phone: '+34 600 000 001', tags: [], altEmails: [], altPhones: [] }, { id: 'd3', name: 'Someone Else', tags: [], altEmails: [], altPhones: [] }]);
    app.people = app.people.map(normalizePerson);
    const cands = findDuplicateCandidates(app.people, app.ignoredPairs()); ok('duplicate finder spots the pair', cands.length === 1, cands.length);
    app.mergePair(app.people[0], app.people[1]); await sleep(200);
    ok('merging keeps one contact with both details', app.people.length === 2 && app.people.some((p) => p.email === 'dana@example.test' && p.phone), JSON.stringify(app.people.map((p) => [p.name, p.email, p.phone])));
    // ---- search, filters, bulk ----
    reset(Array.from({ length: 30 }, (_, i) => normalizePerson({ id: 's' + i, name: `Person ${i}`, email: `s${i}@example.test`, company: i % 2 ? 'Acme' : 'Globex', tags: i % 3 ? [] : ['VIP'], tier: [1, 2, 3, null][i % 4], lat: 40 + i / 10, lng: -3, geoSource: 'manual' })));
    app.currentSearchQuery = fold('acme'); app.updateMap(); ok('search by company', app.visiblePeople.length === 15, app.visiblePeople.length); app.clearFilters();
    app.currentTagFilter = 'VIP'; app.updateMap(); ok('filter by tag', app.visiblePeople.length === 10, app.visiblePeople.length); app.clearFilters();
    ok('the map has one marker per located contact', app.markers.length === 30);
    app.listOpen || app.toggleList(true); app.setListTab('all'); app.setSelectMode(true); app.selected = new Set(['s0', 's1', 's2']); $('bulkTagInput').value = 'Batch'; app.bulkTag(true); await sleep(200);
    ok('bulk tagging adds the tag to everyone selected', ['s0', 's1', 's2'].every((id) => app.people.find((p) => p.id === id).tags.includes('Batch')));
    app.setSelectMode(false); app.toggleList(false);
    // ---- modes and panels ----
    app.toggleHeatmap(); await sleep(200); const heatOn = app.heatmapEnabled; app.toggleHeatmap(); ok('heatmap turns on and off', heatOn && !app.heatmapEnabled);
    app.setPresenting(true); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); ok('Esc leaves presentation mode', !document.body.classList.contains('presenting'));
    for (const d of ['people', 'more', 'map']) { app.navTo(d); await sleep(120); ok(`navigation reaches ${d}`, app.currentNav() === d, app.currentNav()); }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); ok('Ctrl+K opens the palette', !$('palette').hidden); app.closePalette();
    // ---- sort into tiers, from the keyboard ----
    localStorage.removeItem('orbita-tier-skip');
    reset(Array.from({ length: 8 }, (_, i) => normalizePerson({ id: 't' + i, name: `Sort ${i}`, phone: `+34 600 00 00 0${i}`, tags: i > 2 ? ['Class'] : [] })));
    const key = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    const tiers = () => app.people.map((p) => p.tier || '-').join('');
    app.openSort(); key('1'); key('2'); ok('sorting: one key per person', tiers() === '12------', tiers());
    key('s'); key('3'); ok('sorting: skip moves on', tiers() === '12-3----', tiers());
    key('Backspace'); key('Backspace'); ok('sorting: Backspace undoes, including a skip', tiers() === '12------' && app.sortId === 't2', `${tiers()} ${app.sortId}`);
    key('s'); document.querySelector('[data-sort="tag"][data-tier="3"]').click(); ok('sorting: a whole tag at once', tiers() === '12-33333', tiers());
    ok('sorting: the finish screen appears when only skipped people remain', /everyone/.test(document.getElementById('sortBody').textContent));
    key('Escape'); ok('sorting: Esc closes', !document.getElementById('sortModal').classList.contains('open'));
    // ---- reaching someone and logging it ----
    reset([normalizePerson({ id: 'r1', name: 'Rita Reach', phone: '+34 600 123 123', email: 'rita@example.test', tier: 1 })]);
    app.showContactPanel('r1');
    const hrefs = [...document.querySelectorAll('#contactPanel .reach')].map((a) => a.getAttribute('href'));
    ok('contact card offers WhatsApp, call, text and email', hrefs.join(' ') === 'https://wa.me/34600123123 tel:+34600123123 sms:+34600123123 mailto:rita@example.test', hrefs.join(' '));
    const stop = (e) => e.preventDefault(); document.addEventListener('click', stop, true);
    quiet(); document.querySelector('#contactPanel .reach').click(); document.removeEventListener('click', stop, true);
    document.querySelector('.toast button')?.click(); await sleep(150);
    ok('after reaching out, one click logs it', app.people[0].lastContacted === todayStr(), app.people[0].lastContacted);
    document.querySelector('#contactPanel [data-edit="phone"]').click(); ok('one click on a value edits it', !!document.querySelector('#contactPanel .inline-edit'));
    app.closeContactPanel();
    // ---- placing by typing a town (the lookup is stubbed, so no network) ----
    localStorage.removeItem('orbita-recent-places');
    reset([normalizePerson({ id: 'n1', name: 'Nopin One' }), normalizePerson({ id: 'n2', name: 'Nopin Two' })]);
    app.geocode = async () => ({ lat: 42.24, lng: -8.72, country: 'Spain', city: 'Vigo' });
    app.startPlaceQueue(); await app.placeByName('vigo'); 
    ok('typing a town pins the person and moves on', app.people[0].city === 'Vigo' && app.people[0].geoSource === 'geocoded' && app.placingContactId === 'n2', JSON.stringify(app.people[0]));
    document.querySelector('#placeBar [data-act="spot"]')?.click();
    ok('the same town is then one click', app.people[1].city === 'Vigo' && !app.placingContactId, JSON.stringify(app.people[1]));
    // ---- places are searchable by the name the lists show ----
    reset([normalizePerson({ id: 'b1', name: 'Bo Area', phone: '+1 617 555 0100', ...inferLocation({ phones: ['+1 617 555 0100'] }) })]);
    app.currentSearchQuery = fold('boston'); app.updateMap(); ok('search finds "Boston" from an area code', app.visiblePeople.length === 1, app.visiblePeople.length); app.clearFilters();
    // ---- survives a reload of its own storage ----
    app.saveToStorage(); const stored = JSON.parse(localStorage.getItem('orbita-contacts')); ok('contacts persist to localStorage', stored.length === app.people.length);
  } catch (e) { ok('the test ran to the end without throwing', false, e && e.stack || e); }
  finally {
    app.geocode = keep.geocode; if (app.placingContactId) app.endPlacing();
    keep.local.forEach(([k, v]) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v)));
    app.people = JSON.parse(keep.people); app.saveToStorage(); app.updateMap({ fit: true }); app.applyTheme(keep.theme); quiet(); }
  const failed = results.filter((r) => !r.pass);
  return { passed: results.length - failed.length, failed: failed.length, failures: failed, all: results.map((r) => `${r.pass ? 'ok  ' : 'FAIL'} ${r.name}`) };
})();
