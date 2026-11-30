/*
 * The book drop: a hidden panel for adding books to the shelf from the browser.
 *
 * Type "drop" anywhere on the page (or open it with #drop on the end, for phones; in
 * ?edit mode there is also a "Book drop" button in the bar), drop in a Goodreads
 * library export (goodreads.com/review/import -> Export library), and it:
 *   - finds books on the "read" shelf with a Date Read in a year the site shows
 *     (the earliest year in DATA onwards; a later year gets a new shelf of its own),
 *     whose Goodreads Book Id isn't on the shelf yet,
 *   - offers covers for them from Open Library (by ISBN, then by title and author);
 *     pick one, choose or paste your own, or add the book with no cover,
 *   - lets you tidy the title, author, spine name, date, pages and rating first,
 *   - syncs changed ratings on books already on the shelf (rating only: titles, dates
 *     and the "undated" flag are hand-tuned, so they are never touched),
 *   - lists shelf books that aren't in the export, to remove if you tick them,
 *   - commits index.html + the new covers to main in one commit. Pages redeploys in about a minute.
 *
 * New books have no spine picture, so they get the page's generated coloured spine until
 * spinegen makes them one (see CLAUDE.md, "Adding a spine for a new book").
 *
 * Uses the same GitHub token as ?edit mode (localStorage "readings.githubToken"), sent only to api.github.com.
 */
(() => {
  'use strict';

  const R = window.readings;
  if (!R) return;

  const GH_REPO = 'niddy1/readings', GH_BRANCH = 'main';
  const TOKEN_KEY = 'readings.githubToken';
  const COVER_MAX_H = 900, COVER_QUALITY = 0.86;
  const store = {
    get: () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } },
    set: (v) => { try { v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY); } catch (e) { /* storage off */ } },
  };

  /* ---------- trigger: type d-r-o-p, #drop in the URL, or the edit bar's button ---------- */
  let typed = '';
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || !e.key || e.key.length !== 1) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    typed = (typed + e.key.toLowerCase()).slice(-4);
    if (typed === 'drop') { typed = ''; open(); }
  });
  window.addEventListener('hashchange', () => { if (location.hash === '#drop') open(); });

  /* ---------- small helpers ---------- */
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const stars = (r) => (r ? String(r) + '★' : 'unrated');

  function parseCSV(text) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = ''; if (row.some((v) => v.trim())) rows.push(row); row = [];
      } else cur += c;
    }
    if (cur || row.length) { row.push(cur); if (row.some((v) => v.trim())) rows.push(row); }
    return rows.map((r) => r.map((v) => v.trim()));
  }

  // Goodreads writes ISBNs as ="0140143912" so spreadsheets keep the leading zeros.
  const isbnOf = (v) => (v || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  // "Pigs Have Wings (Blandings Castle, #8)" -> "Pigs Have Wings"; "Minor Feelings: An Asian American Reckoning" -> "Minor Feelings"
  const cleanTitle = (t) => t.replace(/\s+/g, ' ').replace(/\s*\([^()]*#\s*[\d.]+\)\s*$/, '').replace(/^(.{3,}?):\s.*$/, '$1').trim();
  const cleanAuthor = (a) => a.replace(/\s+/g, ' ').trim();
  // The name printed on the spine: the surname, keeping particles ("Van Pelt") and dropping "Jr.".
  function lastName(author) {
    const w = author.replace(/,?\s+(Jr\.?|Sr\.?|II|III|IV)$/i, '').split(' ');
    let i = w.length - 1;
    while (i > 1 && /^(van|von|de|da|del|della|di|du|la|le|der|den|ten|ter|st\.?)$/i.test(w[i - 1])) i--;
    return w.slice(i).join(' ');
  }

  /* ---------- GitHub ---------- */
  async function gh(path, method, body) {
    const res = await fetch('https://api.github.com/repos/' + GH_REPO + path, {
      method: method || 'GET',
      headers: {
        Authorization: 'Bearer ' + store.get(),
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    if (!res.ok) { const e = new Error('GitHub said ' + res.status); e.status = res.status; throw e; }
    return res.json();
  }
  function ghMessage(e) {
    if (e.status === 401) return "GitHub didn't accept the token. Check it was copied in full, or make a new one.";
    if (e.status === 403 || e.status === 404) return "This token can't write to " + GH_REPO + '. Give it Contents: Read and write on that repository.';
    if (e.status === 409 || e.status === 422) return 'Someone else changed the repo at the same moment. Try saving again.';
    if (e instanceof TypeError) return "Couldn't reach GitHub. Check your connection and try again.";
    return e.message || 'Something went wrong.';
  }
  function b64ToText(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
    return new TextDecoder().decode(bytes);
  }

  /* ---------- covers ---------- */
  function loadImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
      img.src = url;
    });
  }
  // Same treatment as edit mode's Change cover: at most 900px tall, re-encoded as JPEG.
  async function prepareCover(blob) {
    const img = await loadImage(blob);
    if (img.naturalWidth < 40 || img.naturalHeight < 60) throw new Error('too small');
    const k = Math.min(1, COVER_MAX_H / img.naturalHeight);
    const w = Math.max(1, Math.round(img.naturalWidth * k)), ht = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas'); c.width = w; c.height = ht;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, ht);
    g.drawImage(img, 0, 0, w, ht);
    const url = c.toDataURL('image/jpeg', COVER_QUALITY);
    return { url, b64: url.slice(url.indexOf(',') + 1), cr: Math.round((w / ht) * 1000) / 1000 };
  }

  // Open Library: the edition's own ISBN cover first, then covers of works matching title + author.
  async function findCovers(b) {
    const found = [], seen = new Set();
    const add = (big, small) => { if (!seen.has(big)) { seen.add(big); found.push({ big, small }); } };
    for (const isbn of [b.isbn13, b.isbn]) {
      if (!isbn) continue;
      try {
        const r = await fetch('https://covers.openlibrary.org/b/isbn/' + isbn + '-M.jpg?default=false', { method: 'HEAD' });
        if (r.ok) { add('https://covers.openlibrary.org/b/isbn/' + isbn + '-L.jpg', 'https://covers.openlibrary.org/b/isbn/' + isbn + '-M.jpg'); break; }
      } catch (e) { /* try the search */ }
    }
    const search = async (params) => {
      const u = 'https://openlibrary.org/search.json?' + new URLSearchParams(Object.assign({ limit: '8', fields: 'cover_i,title' }, params));
      const r = await fetch(u);
      if (!r.ok) return [];
      return ((await r.json()).docs || []).filter((d) => d.cover_i);
    };
    try {
      let docs = await search({ title: b.title, author: b.author });
      if (!docs.length) docs = await search({ q: b.title + ' ' + b.author });
      docs.slice(0, 6).forEach((d) => add('https://covers.openlibrary.org/b/id/' + d.cover_i + '-L.jpg', 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-M.jpg'));
    } catch (e) { /* no search results; a file or paste still works */ }
    return found;
  }

  /* ---------- the panel ---------- */
  let root, keysEl, out, goBtn, fileIn, state = null, saving = false;

  function open() {
    if (!root) build();
    root.hidden = false;
    document.documentElement.classList.add('bd-lock');
    renderKeys();
    setTimeout(() => root.querySelector('.bd-box').focus(), 0);
  }
  function close() {
    if (!root || saving) return;
    root.hidden = true;
    document.documentElement.classList.remove('bd-lock');
    if (location.hash === '#drop') history.replaceState(null, '', location.pathname + location.search);
  }

  function build() {
    const css = h('style');
    css.textContent = CSS;
    document.head.append(css);

    root = h('div', 'bd'); root.hidden = true;
    const dim = h('div', 'bd-dim'); dim.addEventListener('click', close);
    const box = h('div', 'bd-box'); box.tabIndex = -1;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'bdTitle');

    const top = h('div', 'bd-top');
    const plate = h('div', 'bd-plate');
    plate.append(h('span', 'bd-slot'), h('h2', null, 'Book drop'));
    plate.querySelector('h2').id = 'bdTitle';
    const x = h('button', 'bd-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.addEventListener('click', close);
    top.append(plate, h('p', 'bd-sub', 'Returns. Drop in your Goodreads export to shelve what you have read.'), x);

    keysEl = h('div', 'bd-keys');

    const drop = h('label', 'bd-drop');
    fileIn = h('input'); fileIn.type = 'file'; fileIn.accept = '.csv,text/csv';
    drop.append(h('strong', null, 'Drop the Goodreads CSV here'), h('span', null, 'Goodreads → My Books → Import and export → Export library. Click to choose the file, or drag it in.'), fileIn);
    fileIn.addEventListener('change', () => fileIn.files[0] && readFile(fileIn.files[0]));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]); });

    out = h('div', 'bd-out');
    const foot = h('div', 'bd-foot');
    goBtn = h('button', 'btn', 'Shelve and save'); goBtn.type = 'button'; goBtn.disabled = true;
    goBtn.addEventListener('click', save);
    foot.append(goBtn);

    box.append(top, keysEl, drop, out, foot);
    root.append(dim, box);
    document.body.append(root);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !root.hidden) { e.stopPropagation(); e.preventDefault(); close(); } }, true);
    // A copied image pasted anywhere in the panel goes to the book whose cover was last clicked (or the only one).
    box.addEventListener('paste', (e) => {
      const it = [...(e.clipboardData ? e.clipboardData.items : [])].find((i) => i.type.startsWith('image/'));
      if (!it || !state) return;
      const target = state.adds.find((a) => a.focus) || (state.adds.length === 1 ? state.adds[0] : null);
      if (!target) { status('Click a book’s cover first, then paste.', 'err'); return; }
      e.preventDefault();
      useBlob(target, it.getAsFile(), 'pasted');
    });
  }

  function renderKeys() {
    keysEl.textContent = '';
    if (store.get()) {
      const p = h('p', 'bd-note', 'Connected to GitHub in this browser. ');
      const f = h('button', 'bd-link', 'Disconnect'); f.type = 'button';
      f.addEventListener('click', () => { store.set(''); renderKeys(); });
      p.append(f);
      keysEl.append(p);
      return;
    }
    const form = h('form', 'bd-token');
    const lab = h('label', null);
    lab.append(h('span', null, 'GitHub token (kept in this browser only; the same one ?edit uses). '));
    const a = h('a', null, 'Make one'); a.href = 'https://github.com/settings/personal-access-tokens/new'; a.target = '_blank'; a.rel = 'noopener noreferrer';
    lab.append(a, document.createTextNode(': niddy1/readings only, Contents: Read and write.'));
    const inp = h('input'); inp.type = 'password'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.placeholder = 'github_pat_…';
    const btn = h('button', 'btn', 'Connect'); btn.type = 'submit';
    const st = h('p', 'bd-note');
    form.append(lab, inp, btn, st);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = inp.value.trim(); if (!t) return;
      store.set(t); inp.value = ''; st.textContent = 'Checking the token…'; st.classList.remove('err');
      try {
        const repo = await gh('');
        if (!repo.permissions || !repo.permissions.push) { const err = new Error(); err.status = 403; throw err; }
        renderKeys();
        syncGo();
      } catch (err) {
        store.set('');
        st.textContent = ghMessage(err); st.classList.add('err');
      }
    });
    keysEl.append(form);
  }

  const status = (msg, cls) => { const p = h('p', 'bd-status' + (cls ? ' ' + cls : ''), msg); out.append(p); return p; };

  /* ---------- 1. read the CSV and work out what changes ---------- */
  async function readFile(f) {
    if (saving) return;
    out.textContent = ''; state = null; syncGo();
    try {
      const rows = parseCSV(await f.text());
      const head = (rows.shift() || []).map((v) => v.replace(/^﻿/, ''));
      const col = (n) => head.indexOf(n);
      const C = { id: col('Book Id'), title: col('Title'), author: col('Author'), rating: col('My Rating'), read: col('Date Read'),
        shelf: col('Exclusive Shelf'), added: col('Date Added'), pages: col('Number of Pages'), isbn: col('ISBN'), isbn13: col('ISBN13') };
      if ([C.id, C.title, C.author, C.rating, C.read, C.shelf].includes(-1)) {
        throw new Error(head.includes('WatchedDate') || head.includes('Watched Date')
          ? 'That is a film export. The book drop wants the Goodreads library export (goodreads_library_export.csv).'
          : 'Missing columns. Expected the Goodreads library export (Book Id, Title, Author, My Rating, Date Read, Exclusive Shelf).');
      }

      const data = R.DATA;
      const years = Object.keys(data).map(Number);
      const first = Math.min.apply(null, years);
      const onShelf = new Map();
      Object.keys(data).forEach((y) => data[y].forEach((b) => onShelf.set(String(b.id), b)));

      const adds = [], updates = [], inCsv = new Set();
      for (const r of rows) {
        const id = (r[C.id] || '').trim();
        if (!/^\d+$/.test(id)) continue;
        inCsv.add(id);
        const rating = Number(r[C.rating]) || 0;
        const have = onShelf.get(id);
        if (have) {
          // re-rated on Goodreads: sync the rating only (an unrated row never wipes a rating)
          if (rating && rating !== (have.rating || 0)) updates.push({ id, title: have.title, from: have.rating || 0, to: rating });
          continue;
        }
        if (r[C.shelf] !== 'read') continue;
        const m = (r[C.read] || '').match(/^(\d{4})[\/-](\d{2})[\/-](\d{2})/);
        // No Date Read on Goodreads: offered unticked, to shelve by ticking it and filling in Finished.
        const year = m ? Number(m[1]) : 0;
        if (m && year < first) continue;
        const author = cleanAuthor(r[C.author] || '');
        const pages = parseInt(r[C.pages], 10);
        adds.push({
          id, year, author, rating,
          csvTitle: r[C.title],
          title: cleanTitle(r[C.title] || ''),
          last: lastName(author),
          finished: m ? m[1] + '-' + m[2] + '-01' : '', // Ian files books by month: the 1st shows as just the month
          undated: !m, keep: !!m,
          pages: pages > 0 ? pages : 0,
          isbn: C.isbn > -1 ? isbnOf(r[C.isbn]) : '', isbn13: C.isbn13 > -1 ? isbnOf(r[C.isbn13]) : '',
          covers: null, pick: null, cover: null, note: '',
        });
      }
      const missing = [...onShelf.values()].filter((b) => !inCsv.has(String(b.id))).map((b) => ({ id: String(b.id), title: b.title, year: b.year, remove: false }));
      adds.sort((a, b) => (a.undated - b.undated) || a.finished.localeCompare(b.finished));

      state = { adds, updates, missing, first, years };
      render();
      adds.forEach((a) => { if (!a.undated) lookUp(a); });
    } catch (e) {
      status(e.message, 'err');
    }
  }

  /* ---------- 2. show the plan ---------- */
  function render() {
    const { updates, missing, first, years } = state;
    const adds = state.adds.filter((a) => !a.undated), undated = state.adds.filter((a) => a.undated);
    out.textContent = '';
    const newYears = [...new Set(adds.map((a) => a.year))].filter((y) => !years.includes(y));
    let line = adds.length ? adds.length + ' new book' + (adds.length > 1 ? 's' : '') + ' to shelve' : 'No new books';
    line += updates.length ? ', ' + updates.length + ' changed rating' + (updates.length > 1 ? 's' : '') + '.' : '.';
    status(line);
    if (newYears.length) status('Starts a new shelf for ' + newYears.join(' and ') + '.', 'ok');
    if (!adds.length && !updates.length) {
      status('Nothing to shelve. Every book read since ' + first + ' is already on the shelf, with the same rating.', 'ok');
    }

    adds.forEach((a) => out.append(addRow(a)));
    if (undated.length) {
      const d = h('details', 'bd-list');
      d.open = true;
      d.append(h('summary', null, undated.length + ' on your read shelf with no Date Read on Goodreads (tick one and fill in Finished to shelve it)'));
      undated.forEach((a) => d.append(addRow(a)));
      out.append(d);
    }

    if (updates.length) {
      const d = h('details', 'bd-list'); d.open = true;
      d.append(h('summary', null, 'Re-rated on Goodreads (only the rating changes)'));
      const ul = h('ul');
      updates.forEach((u) => ul.append(h('li', null, u.title + ': ' + stars(u.from) + ' → ' + stars(u.to))));
      d.append(ul);
      out.append(d);
    }
    if (missing.length) {
      const d = h('details', 'bd-list');
      d.append(h('summary', null, missing.length + ' on the shelf but not in this export (tick to take off the shelf)'));
      const ul = h('ul');
      missing.forEach((m) => {
        const li = h('li'), lab = h('label'), cb = h('input'); cb.type = 'checkbox'; cb.checked = m.remove;
        cb.addEventListener('change', () => { m.remove = cb.checked; syncGo(); });
        lab.append(cb, document.createTextNode(' ' + m.title + ' (' + m.year + ')'));
        li.append(lab); ul.append(li);
      });
      d.append(ul);
      out.append(d);
    }
    syncGo();
  }

  // Finished: a month and a year (saved as the 1st of the month).
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function monthField(a) {
    const l = h('div', 'bd-f bd-f-finished');
    l.append(h('span', null, 'Finished'));
    const wrap = h('div', 'bd-month');
    const mo = h('select'), yr = h('select');
    mo.setAttribute('aria-label', 'Month finished'); yr.setAttribute('aria-label', 'Year finished');
    const opt = (sel, v, t) => { const o = h('option', null, t); o.value = v; sel.append(o); };
    opt(mo, '', 'Month'); MONTHS.forEach((n, k) => opt(mo, String(k + 1).padStart(2, '0'), n));
    opt(yr, '', 'Year');
    const last = Math.max(new Date().getFullYear(), Math.max.apply(null, state.years), a.year || 0);
    for (let y = last; y >= state.first; y--) opt(yr, String(y), String(y));
    if (a.finished) { mo.value = a.finished.slice(5, 7); yr.value = a.finished.slice(0, 4); }
    const sync = () => {
      a.finished = mo.value && yr.value ? yr.value + '-' + mo.value + '-01' : '';
      a.year = yr.value ? Number(yr.value) : 0;
      syncGo();
    };
    mo.addEventListener('change', sync); yr.addEventListener('change', sync);
    wrap.append(mo, yr);
    l.append(wrap);
    return l;
  }

  function addRow(a) {
    const row = h('section', 'bd-book');
    a.el = row;

    const coverCol = h('div', 'bd-covercol');
    const cv = h('button', 'bd-cover'); cv.type = 'button';
    cv.title = 'Click to choose a cover file, or click then paste a copied image';
    cv.addEventListener('click', () => { state.adds.forEach((x) => { x.focus = false; }); a.focus = true; pickFile(a); });
    const strip = h('div', 'bd-strip');
    const opts = h('div', 'bd-coveropts');
    const none = h('button', 'bd-link', 'No cover'); none.type = 'button';
    none.addEventListener('click', () => { a.pick = null; a.cover = null; a.note = 'No cover: the book is shelved without one. Add it later from ?edit.'; paint(a); });
    opts.append(none);
    coverCol.append(cv, strip, opts);

    const f = h('div', 'bd-fields');
    const keep = h('label', 'bd-keep'), kcb = h('input'); kcb.type = 'checkbox'; kcb.checked = a.keep;
    kcb.addEventListener('change', () => {
      a.keep = kcb.checked; row.classList.toggle('off', !a.keep);
      if (a.keep && a.covers === null && !a.looking) { a.looking = true; lookUp(a); }
      if (a.keep && !a.finished) row.querySelector('.bd-f-finished select').focus();
      syncGo();
    });
    keep.append(kcb, document.createTextNode(' Shelve it'));
    const field = (label, key, type, attrs) => {
      const l = h('label', 'bd-f bd-f-' + key);
      const i = h('input'); i.type = type || 'text'; i.value = a[key] || (type === 'number' ? '' : '');
      Object.assign(i, attrs || {});
      i.addEventListener('input', () => {
        a[key] = type === 'number' ? Number(i.value) || 0 : i.value.trim();
        if (key === 'author' && !a.lastEdited) { a.last = lastName(a.author); row.querySelector('.bd-f-last input').value = a.last; }
        if (key === 'last') a.lastEdited = true;
        syncGo();
      });
      l.append(h('span', null, label), i);
      return l;
    };
    const gr = h('a', 'bd-gr', 'Goodreads ↗'); gr.href = 'https://www.goodreads.com/book/show/' + a.id; gr.target = '_blank'; gr.rel = 'noopener noreferrer';
    const headLine = h('div', 'bd-head');
    headLine.append(keep, gr);
    f.append(
      headLine,
      field('Title', 'title'),
      field('Author', 'author'),
      field('Name on the spine', 'last'),
      monthField(a),
      field('Pages', 'pages', 'number', { min: 0, step: 1 }),
      field('Rating', 'rating', 'number', { min: 0, max: 5, step: 0.25 }),
    );
    if (a.csvTitle && cleanTitle(a.csvTitle) !== a.csvTitle.replace(/\s+/g, ' ').trim()) f.append(h('p', 'bd-small', 'Goodreads title: ' + a.csvTitle));
    if (a.undated) f.append(h('p', 'bd-small', 'No Date Read on Goodreads: pick the month you finished it.'));
    f.append(h('p', 'bd-note bd-covernote'));
    row.append(coverCol, f);
    paint(a);
    return row;
  }

  function paint(a) {
    const row = a.el; if (!row) return;
    const cv = row.querySelector('.bd-cover');
    cv.textContent = '';
    if (a.cover) { const im = h('img'); im.src = a.cover.url; im.alt = ''; cv.append(im); }
    else cv.append(h('span', null, a.covers === null ? (a.undated && !a.looking ? 'Tick to look\nfor a cover' : 'Looking for a cover…') : 'No cover\n(click to choose one)'));
    const strip = row.querySelector('.bd-strip');
    strip.textContent = '';
    (a.covers || []).forEach((c, k) => {
      const b = h('button', 'bd-thumb' + (a.pick === k ? ' on' : '')); b.type = 'button';
      b.setAttribute('aria-label', 'Use cover ' + (k + 1));
      const im = h('img'); im.src = c.small; im.alt = ''; im.loading = 'lazy';
      im.addEventListener('error', () => b.remove());
      b.append(im);
      b.addEventListener('click', () => useCandidate(a, k));
      strip.append(b);
    });
    const n = row.querySelector('.bd-covernote');
    n.textContent = a.note; n.classList.toggle('err', !!a.noteErr);
    row.classList.toggle('off', !a.keep);
  }

  async function lookUp(a) {
    a.covers = await findCovers(a);
    if (!a.cover && a.pick == null) {
      if (a.covers.length) await useCandidate(a, 0);
      else { a.note = 'No cover found on Open Library. Choose a file, or copy an image (e.g. from the Goodreads page) and paste it here.'; a.noteErr = false; }
    }
    paint(a); syncGo();
  }

  async function useCandidate(a, k) {
    a.pick = k; a.note = 'Fetching the cover…'; a.noteErr = false; paint(a);
    try {
      const r = await fetch(a.covers[k].big);
      if (!r.ok) throw new Error('missing');
      a.cover = await prepareCover(await r.blob());
      a.note = 'Cover from Open Library. Not the right edition? Pick another, choose a file or paste an image.';
    } catch (e) {
      a.cover = null;
      a.note = "Couldn't download that cover. Pick another, choose a file or paste an image.";
      a.noteErr = true;
    }
    if (a.pick === k) { paint(a); syncGo(); }
  }

  async function useBlob(a, blob, how) {
    try {
      a.cover = await prepareCover(blob);
      a.pick = -1; a.note = 'Using the ' + how + ' image.'; a.noteErr = false;
    } catch (e) {
      a.note = "Couldn't read that image. Use a JPEG, PNG or WebP."; a.noteErr = true;
    }
    paint(a); syncGo();
  }

  function pickFile(a) {
    const i = h('input'); i.type = 'file'; i.accept = 'image/jpeg,image/png,image/webp';
    i.addEventListener('change', () => i.files[0] && useBlob(a, i.files[0], 'chosen'));
    i.click();
  }

  function work() {
    if (!state) return null;
    const adds = state.adds.filter((a) => a.keep);
    const removes = state.missing.filter((m) => m.remove);
    return { adds, updates: state.updates, removes };
  }
  function syncGo() {
    const w = work();
    const bad = w && w.adds.find((a) => !a.title || !a.author || !a.last || !/^\d{4}-\d{2}-\d{2}$/.test(a.finished) || a.year < state.first);
    const why = bad && (!/^\d{4}-\d{2}-\d{2}$/.test(bad.finished) ? 'Pick the month you finished ' : bad.year < state.first ? 'Finished must be ' + state.first + ' or later: ' : 'Fill in ');
    const n = w ? w.adds.length + w.updates.length + w.removes.length : 0;
    goBtn.disabled = saving || !n || !!bad || !store.get();
    goBtn.textContent = !store.get() && n ? 'Connect GitHub to save' : bad ? why + (bad.title || 'a book') : 'Shelve and save';
  }

  /* ---------- 3. commit index.html + covers ---------- */
  function apply(html, w, stamp) {
    const m = html.match(/const DATA = (\{.*?\});\s*$/m);
    if (!m) throw new Error("Couldn't find the book list in index.html.");
    const data = JSON.parse(m[1]);
    const all = new Map();
    Object.keys(data).forEach((y) => data[y].forEach((b) => all.set(String(b.id), b)));

    w.updates.forEach((u) => { const b = all.get(u.id); if (b) b.rating = u.to; });
    w.removes.forEach((r) => { Object.keys(data).forEach((y) => { data[y] = data[y].filter((b) => String(b.id) !== r.id); }); });
    const files = [], added = [];
    w.adds.forEach((a) => {
      if (all.has(a.id)) return; // already shelved (someone saved the same export first)
      const b = { title: a.title, author: a.author, last: a.last, finished: a.finished, id: a.id, year: a.year };
      if (a.pages) b.pages = a.pages;
      if (a.rating) b.rating = a.rating;
      if (a.cover) {
        const path = 'books/' + a.id + '-cover.jpg';
        b.cover = path + '?v=' + stamp;
        b.cr = a.cover.cr;
        files.push({ path, b64: a.cover.b64 });
      }
      const list = data[String(a.year)] || (data[String(a.year)] = []);
      const at = list.findIndex((x) => x.finished > b.finished);
      at < 0 ? list.push(b) : list.splice(at, 0, b);
      added.push(b.title);
    });
    // keep DATA's years in order, oldest first, as it is now
    const sorted = {};
    Object.keys(data).sort().forEach((y) => { if (data[y].length || y in R.DATA) sorted[y] = data[y]; });
    let out = html.slice(0, m.index) + 'const DATA = ' + JSON.stringify(sorted) + ';' + html.slice(m.index + m[0].replace(/\s*$/, '').length);

    // a new year: put it on the page (YEARS is newest first; YEAR is the current year's shelf)
    const ys = Object.keys(sorted).map(Number).sort((p, q) => q - p);
    out = out.replace(/const YEARS = \[[^\]]*\];/, 'const YEARS = [' + ys.join(', ') + '];')
      .replace(/const YEAR = \d{4};/, 'const YEAR = ' + ys[0] + ';')
      .replace(/<title>Read in \d{4}<\/title>/, '<title>Read in ' + ys[0] + '</title>');
    return { html: out, files, added };
  }

  async function save() {
    const w = work();
    if (!w || saving) return;
    saving = true; syncGo();
    const st = status('Saving to GitHub…');
    st.scrollIntoView({ block: 'nearest' });
    try {
      let made, res;
      for (let attempt = 0; ; attempt++) {
        try {
          const ref = await gh('/git/ref/heads/' + GH_BRANCH);
          const head = ref.object.sha;
          const commit = await gh('/git/commits/' + head);
          const file = await gh('/contents/index.html?ref=' + head);
          res = apply(b64ToText(file.content), w, Date.now().toString(36));
          if (!res.added.length && !w.updates.length && !w.removes.length) { made = null; break; } // all already saved: no empty commit
          const tree = [];
          for (const f of res.files) {
            const blob = await gh('/git/blobs', 'POST', { content: f.b64, encoding: 'base64' });
            tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
          }
          const hb = await gh('/git/blobs', 'POST', { content: res.html, encoding: 'utf-8' });
          tree.push({ path: 'index.html', mode: '100644', type: 'blob', sha: hb.sha });
          const t = await gh('/git/trees', 'POST', { base_tree: commit.tree.sha, tree });
          const parts = [];
          if (res.added.length) parts.push('shelve ' + (res.added.length <= 3 ? res.added.join(', ') : res.added.length + ' books'));
          if (w.updates.length) parts.push(w.updates.length + ' rating' + (w.updates.length > 1 ? 's' : ''));
          if (w.removes.length) parts.push('take off ' + w.removes.map((r) => r.title).join(', '));
          const msg = 'Book drop: ' + parts.join('; ') + '\n\n' +
            res.added.map((x) => '+ ' + x).concat(w.updates.map((u) => '~ ' + u.title + ': ' + u.from + ' -> ' + u.to), w.removes.map((r) => '- ' + r.title)).join('\n');
          made = await gh('/git/commits', 'POST', { message: msg, tree: t.sha, parents: [head] });
          await gh('/git/refs/heads/' + GH_BRANCH, 'PATCH', { sha: made.sha });
          break;
        } catch (e) {
          if (attempt === 0 && (e.status === 409 || e.status === 422)) continue; // main moved under us: rebuild once on the new head
          throw e;
        }
      }
      saving = false;
      out.textContent = '';
      // remember what is now on the shelf, so dropping the CSV again before a reload doesn't offer it twice
      w.adds.forEach((a) => {
        const y = String(a.year);
        (R.DATA[y] || (R.DATA[y] = [])).push({ id: a.id, title: a.title, year: a.year, finished: a.finished, rating: a.rating });
      });
      w.updates.forEach((u) => Object.keys(R.DATA).forEach((y) => R.DATA[y].forEach((b) => { if (String(b.id) === u.id) b.rating = u.to; })));
      w.removes.forEach((r) => Object.keys(R.DATA).forEach((y) => { R.DATA[y] = R.DATA[y].filter((b) => String(b.id) !== r.id); }));
      if (!made) {
        status('Nothing new to save: those books are already on the shelf on GitHub (from an earlier save). Reload the page to see them.', 'ok');
        const again0 = h('button', 'btn ghost', 'Reload the page'); again0.type = 'button';
        again0.addEventListener('click', () => location.reload());
        out.append(again0);
        state = null; fileIn.value = ''; syncGo();
        return;
      }
      const ok = status('Shelved. The live site updates in about a minute. ', 'ok');
      const a = h('a', null, 'See the commit'); a.href = 'https://github.com/' + GH_REPO + '/commit/' + made.sha; a.target = '_blank'; a.rel = 'noopener noreferrer';
      ok.append(a);
      if (res.added.length) status('New books get a plain coloured spine until spinegen makes them a designed one.', 'muted');
      const again = h('button', 'btn ghost', 'Reload the page'); again.type = 'button';
      again.addEventListener('click', () => location.reload());
      out.append(again);
      state = null; fileIn.value = ''; syncGo();
    } catch (e) {
      saving = false; syncGo();
      st.textContent = 'Not saved. ' + ghMessage(e); st.classList.add('err');
    }
  }

  /* ---------- edit mode gets a button for it ---------- */
  const bar = document.getElementById('editbar');
  if (bar && new URLSearchParams(location.search).has('edit')) {
    const b = h('button', 'btn ghost bd-open', 'Book drop…'); b.type = 'button';
    b.addEventListener('click', open);
    bar.insertBefore(b, bar.querySelector('.edit-status'));
  }

  const CSS = `
html.bd-lock { overflow: hidden; }
.bd { position: fixed; inset: 0; z-index: 80; display: flex; align-items: flex-start; justify-content: center; padding: max(20px, env(safe-area-inset-top, 0px)) 14px 20px; overflow-y: auto; }
.bd[hidden] { display: none; }
.bd-dim { position: fixed; inset: 0; background: rgba(10, 14, 12, .62); }
.bd-box {
  position: relative; width: min(760px, 100%); margin: 2vh 0 4vh; padding: 0 0 18px; outline: none;
  background: var(--paper); color: var(--paper-ink); border-radius: 4px;
  box-shadow: 0 30px 70px -20px rgba(0,0,0,.7), 0 0 0 1px rgba(0,0,0,.12);
  font: 14px / 1.45 var(--font-ui);
}
.bd-box > * { margin-inline: 22px; }
.bd-top { position: relative; margin: 0; padding: 18px 22px 12px; border-bottom: 1.5px solid var(--stamp); }
.bd-plate {
  display: inline-flex; align-items: center; gap: 12px; padding: 8px 16px 8px 12px; border-radius: 4px;
  background: linear-gradient(180deg, var(--brass-hi), var(--brass) 55%, var(--brass-lo));
  box-shadow: inset 0 1px 0 rgba(255,255,255,.5), 0 2px 4px rgba(0,0,0,.3);
}
.bd-plate h2 { margin: 0; font: 600 18px / 1 Oswald, "Arial Narrow", sans-serif; letter-spacing: .28em; text-transform: uppercase; color: #3a2a0c; text-shadow: 0 1px 0 rgba(255,255,255,.4); }
.bd-slot { width: 46px; height: 9px; border-radius: 5px; background: #1b1409; box-shadow: inset 0 2px 3px #000, 0 1px 0 rgba(255,255,255,.45); }
.bd-sub { margin: 10px 0 0; font: 14px / 1.4 var(--font-type); }
.bd-x { position: absolute; top: 12px; right: 14px; width: 36px; height: 36px; border: 0; border-radius: 50%; background: transparent; color: var(--paper-ink); font-size: 26px; line-height: 1; cursor: pointer; }
.bd-x:hover { background: rgba(0,0,0,.08); }
.bd-keys { margin-top: 14px; }
.bd-token { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 12px; border: 1px dashed rgba(0,0,0,.3); border-radius: 4px; }
.bd-token label { flex-basis: 100%; font-size: 13px; }
.bd-token a, .bd-status a { color: var(--stamp); font-weight: 700; }
.bd-token input { flex: 1 1 200px; min-height: 36px; padding: 0 10px; border: 1px solid rgba(0,0,0,.25); border-radius: 4px; background: #fffdf6; color: var(--paper-ink); font: inherit; }
.bd .btn { --accent: #7a4a12; --on-accent: #fff6e4; min-height: 36px; }
.bd .btn.ghost { color: var(--paper-ink); border-color: rgba(0,0,0,.25); }
.bd .btn:disabled { opacity: .5; cursor: default; filter: none; }
.bd-drop {
  display: flex; flex-direction: column; gap: 4px; margin-top: 14px; padding: 18px; text-align: center; cursor: pointer;
  border: 2px dashed rgba(0,0,0,.28); border-radius: 6px; background: rgba(255,255,255,.35);
}
.bd-drop.over { border-color: var(--stamp); background: rgba(180,48,42,.06); }
.bd-drop strong { font: 600 15px / 1.2 Oswald, "Arial Narrow", sans-serif; letter-spacing: .12em; text-transform: uppercase; }
.bd-drop span { font-size: 13px; opacity: .8; }
.bd-drop input { position: absolute; width: 1px; height: 1px; opacity: 0; }
.bd-out { margin-top: 12px; }
.bd-status { margin: 8px 0; font: 15px / 1.4 var(--font-type); }
.bd-status.ok { color: #2f5d34; }
.bd-status.err, .bd-note.err { color: #b3261e; }
.bd-status.muted { opacity: .7; font-size: 13px; }
.bd-note { margin: 0; font-size: 13px; opacity: .85; }
.bd-small { margin: 0; font-size: 12px; opacity: .7; }
.bd-link { padding: 0; border: 0; background: none; color: var(--stamp); font: 700 13px var(--font-ui); text-decoration: underline; cursor: pointer; }
.bd-book { display: grid; grid-template-columns: 136px 1fr; gap: 16px; margin: 12px 0; padding: 14px; border: 1px solid rgba(0,0,0,.16); border-radius: 4px; background: #fbf6e8; }
.bd-book.off { opacity: .5; }
.bd-cover { display: flex; align-items: center; justify-content: center; width: 136px; height: 204px; padding: 0; border: 1px solid rgba(0,0,0,.2); border-radius: 2px; background: #e9e0c8; cursor: pointer; overflow: hidden; color: inherit; font: 12px / 1.3 var(--font-type); white-space: pre-line; }
.bd-cover img { width: 100%; height: 100%; object-fit: contain; background: #ddd3ba; }
.bd-cover:focus-visible, .bd-thumb:focus-visible { outline: 2px solid var(--stamp); outline-offset: 2px; }
.bd-strip { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.bd-thumb { width: 31px; height: 46px; padding: 0; border: 1px solid rgba(0,0,0,.2); background: #ddd; cursor: pointer; overflow: hidden; }
.bd-thumb img { width: 100%; height: 100%; object-fit: cover; }
.bd-thumb.on { outline: 2px solid var(--stamp); outline-offset: 1px; }
.bd-coveropts { margin-top: 6px; }
.bd-fields { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px 10px; align-content: start; }
.bd-fields > * { grid-column: span 6; }
.bd-head { display: flex; justify-content: space-between; align-items: center; }
.bd-keep { font-weight: 700; }
.bd-gr { color: var(--stamp); font-weight: 700; font-size: 13px; }
.bd-f { display: flex; flex-direction: column; gap: 2px; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; opacity: .95; }
.bd-f-author, .bd-f-last { grid-column: span 3; }
.bd-f-finished, .bd-f-pages, .bd-f-rating { grid-column: span 2; }
.bd-month { display: flex; gap: 4px; }
.bd-month select { flex: 1 1 0; min-width: 0; min-height: 34px; padding: 0 4px; border: 1px solid rgba(0,0,0,.25); border-radius: 3px; background: #fffdf6; color: var(--paper-ink); font: 15px var(--font-type); letter-spacing: 0; text-transform: none; }
.bd-f input { min-height: 34px; padding: 0 8px; border: 1px solid rgba(0,0,0,.25); border-radius: 3px; background: #fffdf6; color: var(--paper-ink); font: 15px var(--font-type); letter-spacing: 0; text-transform: none; min-width: 0; }
.bd-list { margin: 12px 0; padding: 10px 12px; border: 1px solid rgba(0,0,0,.16); border-radius: 4px; background: #fbf6e8; }
.bd-list summary { cursor: pointer; font-weight: 700; }
.bd-list ul { margin: 8px 0 0; padding-left: 20px; font: 14px / 1.6 var(--font-type); }
.bd-foot { display: flex; justify-content: flex-end; margin-top: 14px; }
.bd-open { min-height: 36px; }
@media (max-width: 560px) {
  .bd-box > * { margin-inline: 14px; }
  .bd-top { padding-inline: 14px; }
  .bd-book { grid-template-columns: 1fr; }
  .bd-covercol { display: grid; grid-template-columns: 96px 1fr; gap: 6px 10px; }
  .bd-cover { width: 96px; height: 144px; grid-row: span 2; }
  .bd-f-author, .bd-f-last { grid-column: span 6; }
}
`;

  if (location.hash === '#drop') open();
})();
