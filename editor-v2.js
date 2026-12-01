/* PDF Editor v2 — TEST SHELL (Phase 0)
   Shell + render + one-line selection proof only, per PLAN.md Phase 0.
   The unified element model, gestures, properties and save arrive in
   Phases 1–2. Everything runs in this tab — files never leave the device. */
'use strict';

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

const $ = id => document.getElementById(id);
const els = {
  fileName: $('fileName'), dropZone: $('dropZone'), dzStatus: $('dzStatus'),
  stage: $('stage'), pageWrap: $('pageWrap'), canvas: $('pageCanvas'),
  overlay: $('overlay'), pageBar: $('pageBar'), pageLabel: $('pageLabel'),
  status: $('statusLine'), panel: $('panel'), elementList: $('elementList'),
  editHint: $('editHint'), thumbGrid: $('thumbGrid'), pagesHint: $('pagesHint'),
  zoomVal: $('zoomVal'), propsText: $('propsText'), fileInput: $('fileInput'),
};
const DPR = Math.min(window.devicePixelRatio || 1, 1.5);
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const ROT_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>';

const S = {
  doc: null, name: '', page: 1, pages: 0,
  zoom: 'fit',            // 'fit' or one of ZOOM_STEPS (multiplier on fit)
  lines: [],              // current page: {text, fx, fy, fw, fh, dx, dy} (fractions; dx/dy = move offset)
  sel: -1,                // selected line index, -1 = none
  tool: 'edit',
  thumbsBuilt: false,
  renderSeq: 0,
};

let statusTimer = 0;
function say(msg, sticky) {
  els.status.textContent = msg || '';
  els.status.classList.toggle('show', !!msg);
  clearTimeout(statusTimer);
  if (msg && !sticky) statusTimer = setTimeout(() => say(''), 4200);
}

/* ── Panel / tools ─────────────────────────── */
const isPhone = () => window.matchMedia('(max-width:1023px)').matches;
function showPanel(name, keepSheetClosed) {
  document.querySelectorAll('.panelpage').forEach(p =>
    p.classList.toggle('hidden', p.dataset.panel !== name));
  if (isPhone() && !keepSheetClosed) els.panel.classList.add('open');
  if (name === 'pages') buildThumbs();
}
function setTool(tool, openSheet) {
  S.tool = tool;
  document.querySelectorAll('.railbtn').forEach(b =>
    b.classList.toggle('active', b.dataset.tool === tool));
  showPanel(tool);
  if (isPhone() && openSheet === false) els.panel.classList.remove('open');
}
document.querySelectorAll('.railbtn').forEach(b =>
  b.addEventListener('click', () => setTool(b.dataset.tool)));
$('propsDeselect').addEventListener('click', () => { selectLine(-1); setTool(S.tool === 'props' ? 'edit' : S.tool); showPanel('edit'); });

/* Phone sheet: tap on empty canvas dismisses (selection kept); handle toggles tall */
$('canvasArea').addEventListener('pointerdown', e => {
  if (isPhone() && !e.target.closest('.v2-line') && !e.target.closest('.pagebar') &&
      !e.target.closest('.dropzone') && !e.target.closest('.statusline'))
    els.panel.classList.remove('open');
});
$('sheetHandle').addEventListener('click', () => els.panel.classList.toggle('tall'));

/* ── Opening files ─────────────────────────── */
els.dropZone.addEventListener('click', e => {
  if (e.target.closest('.samplebtn')) return;
  els.fileInput.click();
});
els.fileInput.addEventListener('change', () => {
  const f = els.fileInput.files[0];
  if (f) openFile(f);
  els.fileInput.value = '';
});
['dragover', 'dragenter'].forEach(ev => document.addEventListener(ev, e => {
  e.preventDefault(); els.dropZone.classList.add('dragging');
}));
['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => {
  e.preventDefault(); els.dropZone.classList.remove('dragging');
}));
document.addEventListener('drop', e => {
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) openFile(f);
});
$('sampleInvoice').addEventListener('click', () => openSample('samples/Invoice.pdf', 'Invoice.pdf'));
$('sampleLetter').addEventListener('click', () => openSample('samples/customs-letter.pdf', 'customs-letter.pdf'));

async function openSample(url, name) {
  els.dzStatus.textContent = 'Reading your PDF…';
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('nf');
    openBytes(new Uint8Array(await res.arrayBuffer()), name);
  } catch (e) {
    els.dzStatus.textContent = 'The sample file could not be loaded.';
  }
}
async function openFile(file) {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    els.dzStatus.textContent = 'This file could not be read. It may be damaged, or it may not be a PDF.';
    return;
  }
  els.dzStatus.textContent = 'Reading your PDF…';
  openBytes(new Uint8Array(await file.arrayBuffer()), file.name);
}
async function openBytes(bytes, name) {
  if (!window.pdfjsLib) { say('The PDF viewer library failed to load — check your connection and reload the page.', true); return; }
  deselect();
  let doc;
  try {
    doc = await pdfjsLib.getDocument({ data: bytes }).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') {
      els.dzStatus.textContent = 'This PDF is locked with a password, so it cannot be edited here. Unlock it first with our Unlock PDF tool, then open it here.';
    } else {
      els.dzStatus.textContent = 'This file could not be read. It may be damaged, or it may not be a PDF.';
    }
    say(''); return;
  }
  if (S.doc) { try { S.doc.destroy(); } catch (e) {} }
  S.doc = doc; S.name = name; S.pages = doc.numPages; S.page = 1;
  S.zoom = 'fit'; S.thumbsBuilt = false;
  els.thumbGrid.innerHTML = '';
  els.fileName.textContent = name;
  els.dropZone.classList.add('hidden');
  els.stage.classList.remove('hidden');
  els.pageBar.classList.remove('hidden');
  els.dzStatus.textContent = '';
  updateZoomLabel();
  await renderPage();
  say(S.pages > 1 ? `Opened ${name} — ${S.pages} pages.` : `Opened ${name}.`);
}

/* ── Page render + text lines ──────────────── */
function fitScale(page) {
  const area = $('canvasArea');
  const base = page.getViewport({ scale: 1 });
  const padX = isPhone() ? 16 : 48, padY = isPhone() ? 90 : 150;
  const aw = Math.max(200, area.clientWidth - padX);
  const ah = Math.max(200, area.clientHeight - padY);
  return Math.min(aw / base.width, ah / base.height);
}
async function renderPage() {
  if (!S.doc) return;
  const seq = ++S.renderSeq;
  say('Preparing page ' + S.page + ' of ' + S.pages + '…', true);
  const page = await S.doc.getPage(S.page);
  if (seq !== S.renderSeq) return;
  const fit = fitScale(page);
  const scale = fit * (S.zoom === 'fit' ? 1 : S.zoom);
  const viewport = page.getViewport({ scale: scale * DPR });
  const cv = els.canvas;
  cv.width = Math.floor(viewport.width);
  cv.height = Math.floor(viewport.height);
  cv.style.width = Math.floor(viewport.width / DPR) + 'px';
  cv.style.height = Math.floor(viewport.height / DPR) + 'px';
  const ctx = cv.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  if (seq !== S.renderSeq) return;
  const tc = await page.getTextContent();
  if (seq !== S.renderSeq) return;
  S.lines = buildLines(tc, page.getViewport({ scale: 1 }));
  drawLines();
  buildElementList();
  els.pageLabel.textContent = 'Page ' + S.page + ' of ' + S.pages;
  markCurrentThumb();
  say('');
  els.editHint.textContent = S.lines.length
    ? S.lines.length + ' text lines on this page. Tap one to select it, then drag it on the page.'
    : 'No editable text on this page. A scanned PDF has no text layer — you can still add elements on top in the full build.';
}

/* Group pdf.js text items into lines. Geometry is computed from each
   item's full transform, so pages with /Rotate (90/180/270) work too:
   every item becomes a quad (baseline start/end, ascender top, descender
   bottom) in display space; items are grouped by their position on the
   cross (ascent) axis and ordered along the advance axis.
   Geometry out is in fractions of the scale-1 page, y from top. */
function buildLines(tc, baseVp) {
  const W = baseVp.width, H = baseVp.height;
  const raw = [];
  for (const it of tc.items) {
    if (!it.str) continue;
    const tx = pdfjsLib.Util.transform(baseVp.transform, it.transform);
    const fs = Math.hypot(tx[2], tx[3]);
    if (!fs) continue;
    /* it.width is in user-space units (font size already included), so the
       user→device factor is the combined scale divided by the item's own. */
    const own = Math.hypot(it.transform[0], it.transform[1]) || 1;
    const adv = Math.hypot(tx[0], tx[1]);
    const w = it.width * adv / own;
    const ux = adv ? tx[0] / adv : 1, uy = adv ? tx[1] / adv : 0;   // advance direction (display space)
    const vx = tx[2] / fs, vy = tx[3] / fs;                          // ascent direction (display space)
    const ox = tx[4], oy = tx[5];                                    // baseline start
    const ex = ox + ux * w, ey = oy + uy * w;                        // baseline end
    const pts = [
      [ox, oy], [ex, ey],
      [ox + vx * fs, oy + vy * fs], [ex + vx * fs, ey + vy * fs],
      [ox - vx * fs * 0.25, oy - vy * fs * 0.25], [ex - vx * fs * 0.25, ey - vy * fs * 0.25],
    ];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [px, py] of pts) {
      x0 = Math.min(x0, px); x1 = Math.max(x1, px);
      y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
    raw.push({
      str: it.str, x0, x1, y0, y1, fs,
      cross: ox * vx + oy * vy,   // line identity: position on the ascent axis
      along: ox * ux + oy * uy,   // reading order within the line
    });
  }
  raw.sort((a, b) => (a.cross - b.cross) || (a.along - b.along));
  const lines = [];
  for (const r of raw) {
    const L = lines[lines.length - 1];
    if (L && Math.abs(r.cross - L.cross) <= Math.max(2, r.fs * 0.5)) {
      L.items.push(r);
    } else lines.push({ cross: r.cross, items: [r] });
  }
  return lines.map(L => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, text = '', fsMax = 0;
    L.items.sort((a, b) => a.along - b.along);
    for (const r of L.items) {
      x0 = Math.min(x0, r.x0); x1 = Math.max(x1, r.x1);
      y0 = Math.min(y0, r.y0); y1 = Math.max(y1, r.y1);
      fsMax = Math.max(fsMax, r.fs);
      text += r.str;
    }
    return {
      text: text.trim(),
      fx: x0 / W, fy: y0 / H, fw: Math.max(0.004, (x1 - x0) / W), fh: Math.max(0.006, (y1 - y0) / H),
      fsf: fsMax / H,   // font size as a page-height fraction (cross-axis size, any rotation)
      dx: 0, dy: 0,
    };
  }).filter(l => l.text)
    .sort((a, b) => (a.fy - b.fy) || (a.fx - b.fx));   // display reading order
}

/* ── Overlay: line hit areas + selection chrome ── */
function drawLines() {
  els.overlay.innerHTML = '';
  S.lines.forEach((l, i) => {
    const d = document.createElement('div');
    d.className = 'v2-line';
    d.dataset.idx = i;
    positionLineEl(d, l);
    d.addEventListener('pointerdown', ev => onLinePointerDown(ev, i));
    els.overlay.appendChild(d);
  });
  drawSelection();
}
function positionLineEl(d, l) {
  d.style.left = ((l.fx + l.dx) * 100) + '%';
  d.style.top = ((l.fy + l.dy) * 100) + '%';
  d.style.width = (l.fw * 100) + '%';
  d.style.height = (l.fh * 100) + '%';
}
function drawSelection() {
  els.overlay.querySelectorAll('.v2-sel,.v2-movtext').forEach(n => n.remove());
  document.querySelectorAll('.elrow').forEach(r =>
    r.classList.toggle('sel', +r.dataset.idx === S.sel));
  if (S.sel < 0 || !S.lines[S.sel]) return;
  const l = S.lines[S.sel];
  const sel = document.createElement('div');
  sel.className = 'v2-sel';
  sel.style.left = ((l.fx + l.dx) * 100) + '%';
  sel.style.top = ((l.fy + l.dy) * 100) + '%';
  sel.style.width = (l.fw * 100) + '%';
  sel.style.height = (l.fh * 100) + '%';
  sel.innerHTML =
    '<span class="v2-rot">' + ROT_SVG + '</span>' +
    '<span class="v2-handle nw"></span><span class="v2-handle ne"></span>' +
    '<span class="v2-handle sw"></span><span class="v2-handle se"></span>';
  els.overlay.appendChild(sel);
  if (l.dx || l.dy) {
    const mv = document.createElement('div');
    mv.className = 'v2-movtext';
    mv.textContent = l.text;
    mv.style.left = ((l.fx + l.dx) * 100) + '%';
    mv.style.top = ((l.fy + l.dy) * 100) + '%';
    mv.style.fontSize = Math.max(9, l.fsf * els.overlay.clientHeight) + 'px';
    els.overlay.appendChild(mv);
  }
}
function selectLine(i, viaList) {
  S.sel = i;
  drawSelection();
  if (i >= 0 && S.lines[i]) {
    els.propsText.textContent = S.lines[i].text;
    /* On the phone, a canvas tap must NOT slide the sheet up over the
       page — the user is about to drag the line they just touched.
       The sheet opens to Properties only when the tap came from the
       element list (the sheet is already open in that flow). */
    showPanel('props', !viaList);
  }
}
function deselect() { S.sel = -1; if (els.overlay) drawSelection(); }

/* Resolve which line a point really belongs to. Each line's hit area is
   expanded by 10px (see .v2-line::after), so on dense pages a neighbour's
   expanded area overlaps this line's centre and wins the raw DOM hit.
   Geometry decides instead: a point inside a line's core box picks that
   line (smallest core wins); otherwise the nearest expanded box. */
function pickLineAt(clientX, clientY) {
  const ov = els.overlay.getBoundingClientRect();
  if (!ov.width || !ov.height) return -1;
  const fx = (clientX - ov.left) / ov.width;
  const fy = (clientY - ov.top) / ov.height;
  const ex = 10 / ov.width, ey = 10 / ov.height;
  let coreBest = -1, coreArea = Infinity, nearBest = -1, nearDist = Infinity;
  S.lines.forEach((l, i) => {
    const x0 = l.fx + l.dx, y0 = l.fy + l.dy, x1 = x0 + l.fw, y1 = y0 + l.fh;
    if (fx >= x0 && fx <= x1 && fy >= y0 && fy <= y1) {
      const a = l.fw * l.fh;
      if (a < coreArea) { coreArea = a; coreBest = i; }
    } else if (fx >= x0 - ex && fx <= x1 + ex && fy >= y0 - ey && fy <= y1 + ey) {
      const d = Math.hypot(fx - (x0 + l.fw / 2), fy - (y0 + l.fh / 2));
      if (d < nearDist) { nearDist = d; nearBest = i; }
    }
  });
  return coreBest >= 0 ? coreBest : nearBest;
}

/* Drag: select-and-drag in one motion (design §2). Moves the overlay box;
   the offset is kept in fractions on the line (Phase 1 wires it to ops). */
function onLinePointerDown(ev, i) {
  ev.preventDefault();
  const picked = pickLineAt(ev.clientX, ev.clientY);
  if (picked >= 0) i = picked;
  if (S.sel !== i) selectLine(i);
  const l = S.lines[i];
  const ov = els.overlay.getBoundingClientRect();
  const startX = ev.clientX, startY = ev.clientY;
  const fromDx = l.dx, fromDy = l.dy;
  let moved = false;
  const move = e => {
    const ddx = (e.clientX - startX) / ov.width;
    const ddy = (e.clientY - startY) / ov.height;
    if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 3) return;
    moved = true;
    l.dx = Math.min(1 - l.fx - 0.01, Math.max(-l.fx + 0.005, fromDx + ddx));
    l.dy = Math.min(1 - l.fy - 0.01, Math.max(-l.fy + 0.005, fromDy + ddy));
    const el = els.overlay.querySelector('.v2-line[data-idx="' + i + '"]');
    if (el) positionLineEl(el, l);
    drawSelection();
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (moved) say('Line moved. In this shell the move is visual only — it is wired to the saved file in Phase 1.');
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}
els.overlay.addEventListener('pointerdown', e => {
  if (e.target === els.overlay) deselect();
});

/* ── Element list (Edit panel) ─────────────── */
function buildElementList() {
  els.elementList.innerHTML = '';
  S.lines.forEach((l, i) => {
    const b = document.createElement('button');
    b.className = 'elrow'; b.type = 'button'; b.dataset.idx = i;
    b.textContent = l.text.length > 60 ? l.text.slice(0, 60) + '…' : l.text;
    b.addEventListener('click', () => {
      selectLine(i, true);
      const el = els.overlay.querySelector('.v2-line[data-idx="' + i + '"]');
      if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    els.elementList.appendChild(b);
  });
}

/* ── Pages: navigation + thumbnails ────────── */
async function goToPage(n) {
  if (!S.doc) return;
  n = Math.min(S.pages, Math.max(1, n));
  if (n === S.page && S.lines.length) return;
  S.page = n; deselect();
  await renderPage();
}
$('prevPage').addEventListener('click', () => goToPage(S.page - 1));
$('nextPage').addEventListener('click', () => goToPage(S.page + 1));

async function buildThumbs() {
  if (!S.doc) return;
  els.pagesHint.textContent = S.pages + (S.pages === 1 ? ' page.' : ' pages.');
  if (S.thumbsBuilt) { markCurrentThumb(); return; }
  S.thumbsBuilt = true;
  els.thumbGrid.innerHTML = '';
  const holders = [];
  for (let n = 1; n <= S.pages; n++) {
    const b = document.createElement('button');
    b.className = 'thumb'; b.type = 'button'; b.dataset.page = n;
    b.innerHTML = '<span class="thumbph">Page ' + n + '</span>';
    b.addEventListener('click', () => { goToPage(n); if (isPhone()) els.panel.classList.remove('open'); });
    els.thumbGrid.appendChild(b); holders.push(b);
  }
  for (let n = 1; n <= S.pages; n++) {
    try {
      const page = await S.doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: 160 / base.width });
      const c = document.createElement('canvas');
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      holders[n - 1].innerHTML = ''; holders[n - 1].appendChild(c);
    } catch (e) { /* placeholder tile stays */ }
  }
  markCurrentThumb();
}
function markCurrentThumb() {
  els.thumbGrid.querySelectorAll('.thumb').forEach(t =>
    t.classList.toggle('cur', +t.dataset.page === S.page));
}

/* ── Zoom ──────────────────────────────────── */
function updateZoomLabel() {
  els.zoomVal.textContent = S.zoom === 'fit' ? 'Fit' : Math.round(S.zoom * 100) + '%';
}
function setZoom(z) {
  S.zoom = z; updateZoomLabel(); renderPage();
}
$('zoomIn').addEventListener('click', () => {
  const cur = S.zoom === 'fit' ? 1 : S.zoom;
  setZoom(ZOOM_STEPS.find(s => s > cur) || ZOOM_STEPS[ZOOM_STEPS.length - 1]);
});
$('zoomOut').addEventListener('click', () => {
  const cur = S.zoom === 'fit' ? 1 : S.zoom;
  const prev = [...ZOOM_STEPS].reverse().find(s => s < cur);
  setZoom(prev || ZOOM_STEPS[0]);
});
$('zoomFit').addEventListener('click', () => setZoom('fit'));
els.zoomVal.addEventListener('click', () => setZoom('fit'));

/* ── Placeholders (top bar) ────────────────── */
$('downloadBtn').addEventListener('click', () => {
  if (!S.doc) { say('Open a PDF first — then Download will save your edited copy.'); return; }
  say('Downloading arrives in Phase 2 of this test build. This shell proves the layout, page rendering and line selection.');
});
$('backBtn').addEventListener('click', () => say('This test build is one page — there is nowhere to go back to.'));

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (S.doc && S.zoom === 'fit') renderPage(); }, 250);
});
