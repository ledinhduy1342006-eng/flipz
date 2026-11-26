/* FlipZ Standalone Offline HTML Exporter, Web Audio Flip Sound & QR Renderer */
(function (global) {
  'use strict';

  let cachedAudioCtx = null;

  function playFlipSound() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!cachedAudioCtx) cachedAudioCtx = new AudioCtx();
      if (cachedAudioCtx.state === 'suspended') cachedAudioCtx.resume();

      const ctx = cachedAudioCtx;
      const duration = 0.16;
      const sampleRate = ctx.sampleRate;
      const bufferSize = Math.floor(sampleRate * duration);
      const buffer = ctx.createBuffer(1, bufferSize, sampleRate);
      const data = buffer.getChannelData(0);

      for (let i = 0; i < bufferSize; i++) {
        const t = i / bufferSize;
        const env = Math.sin(Math.PI * t) * Math.pow(1 - t, 1.3);
        data[i] = (Math.random() * 2 - 1) * env * 0.45;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1400, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(650, ctx.currentTime + duration);
      filter.Q.value = 1.1;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.32, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + duration);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start();
    } catch (_) {
      // Ignore audio restrictions
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeInlineScript(code) {
    return String(code || '').replace(/<\/script/gi, '<\\/script');
  }

  function renderQRCodeToCanvas(canvas, text, size) {
    if (!canvas || typeof global.qrcode !== 'function') return false;
    const qrSize = size || 420;
    canvas.width = qrSize;
    canvas.height = qrSize;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, qrSize, qrSize);

    if (!text) return false;

    const qr = global.qrcode(0, 'M');
    qr.addData(text, 'Byte');
    qr.make();

    const count = qr.getModuleCount();
    const quiet = 3;
    const totalModules = count + quiet * 2;
    const cell = qrSize / totalModules;

    ctx.fillStyle = '#18181B';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (!qr.isDark(r, c)) continue;
        const x = (c + quiet) * cell;
        const y = (r + quiet) * cell;
        const w = Math.ceil(cell);
        const h = Math.ceil(cell);
        ctx.fillRect(Math.floor(x), Math.floor(y), w, h);
      }
    }
    return true;
  }

  function exportQRCardPNG(url, title) {
    const canvas = document.createElement('canvas');
    const W = 680;
    const H = 820;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Gen Z card background
    ctx.fillStyle = '#F6F5EE';
    ctx.fillRect(0, 0, W, H);

    // Inner white frame with neo-brutalist border + shadow
    ctx.fillStyle = '#18181B';
    roundRect(ctx, 48, 48, W - 84, H - 84, 30);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = 6;
    roundRect(ctx, 38, 38, W - 84, H - 84, 30);
    ctx.fill();
    ctx.stroke();

    // Top badge
    ctx.fillStyle = '#CEFF1A';
    roundRect(ctx, W / 2 - 115, 74, 230, 44, 22);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#18181B';
    ctx.font = '800 21px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('FlipZ · Quét lật sách', W / 2, 103);

    // QR Code
    const qrCanvas = document.createElement('canvas');
    renderQRCodeToCanvas(qrCanvas, url, 460);
    ctx.drawImage(qrCanvas, (W - 460) / 2, 146, 460, 460);

    // Book title
    ctx.fillStyle = '#18181B';
    ctx.font = '800 28px "Segoe UI", system-ui, sans-serif';
    const cleanTitle = (title || 'Flipbook').slice(0, 34);
    ctx.fillText(cleanTitle, W / 2, 654);

    // URL subtitle
    ctx.fillStyle = '#52525B';
    ctx.font = '600 18px Consolas, monospace';
    const shortUrl = url.length > 48 ? url.slice(0, 45) + '...' : url;
    ctx.fillText(shortUrl, W / 2, 694);

    ctx.fillStyle = '#7C3AED';
    ctx.font = '700 17px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('Mở bằng camera điện thoại · Hỗ trợ lưu xem Offline', W / 2, 738);

    return canvas.toDataURL('image/png');
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function buildStandaloneFlipbookHTML(book, pageFlipSource) {
    const safeTitle = escapeHtml(book.title || 'FlipZ Book');
    const config = {
      id: book.id || 'offline',
      title: book.title || 'FlipZ Book',
      pageWidth: Math.round(book.pageWidth || 520),
      pageHeight: Math.round(book.pageHeight || 735),
      layoutMode: book.layoutMode || (((book.pageWidth || 520) / (book.pageHeight || 735)) > 1.15 ? 'single' : 'double'),
      sourceType: book.sourceType || 'pdf',
      showCover: book.pages.length > 1 ? Boolean(book.showCover) : false,
      soundEnabled: book.soundEnabled !== false,
      vibe: book.vibe || 'cream',
      bookmarks: Array.isArray(book.bookmarks) ? book.bookmarks : [],
      pages: book.pages
    };

    const configJson = safeInlineScript(JSON.stringify(config));
    const inlineLib = safeInlineScript(pageFlipSource);

    return `<!DOCTYPE html>
<html lang="vi" data-vibe="${escapeHtml(config.vibe)}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=3.0">
<title>${safeTitle} — FlipZ Offline Flipbook</title>
<style>
  :root {
    --bg-a: #f5f1e6;
    --bg-b: #e2dccb;
    --surface: #ffffff;
    --ink: #18181b;
    --muted: #52525b;
    --border: #18181b;
    --accent: #ceff1a;
    --accent-ink: #111114;
    --shadow: 3px 3px 0 #18181b;
    --font: "Plus Jakarta Sans", "Be Vietnam Pro", "Segoe UI", system-ui, -apple-system, sans-serif;
  }
  [data-vibe="dark"] {
    --bg-a: #212132;
    --bg-b: #0f0f17;
    --surface: #1b1b26;
    --ink: #f4f4f8;
    --muted: #a1a1b5;
    --border: #35354a;
    --shadow: 3px 3px 0 #000000;
  }
  [data-vibe="violet"] {
    --bg-a: #efeaff;
    --bg-b: #d6cbff;
    --surface: #ffffff;
    --ink: #1e1635;
    --muted: #5b4d82;
    --border: #1e1635;
  }
  [data-vibe="matcha"] {
    --bg-a: #e7f6ec;
    --bg-b: #c7e8d3;
    --surface: #ffffff;
    --ink: #132a1e;
    --muted: #3d634f;
    --border: #132a1e;
  }
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    font-family: var(--font);
    color: var(--ink);
    background: radial-gradient(circle at 50% 38%, var(--bg-a) 0%, var(--bg-b) 100%);
    -webkit-font-smoothing: antialiased;
  }
  .stf__wrapper { position: relative; width: 100%; box-sizing: border-box; }
  .reader {
    display: flex;
    flex-direction: column;
    height: 100vh;
    height: 100dvh;
    padding: 12px 16px;
    gap: 8px;
  }
  .bm-strip {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 6px 12px;
    background: var(--surface);
    border: 2px solid var(--border);
    border-radius: 14px;
    box-shadow: var(--shadow);
    overflow-x: auto;
    white-space: nowrap;
    z-index: 19;
  }
  .bm-strip.is-empty {
    display: none;
  }
  .bm-strip-label {
    font-size: 0.74rem;
    font-weight: 800;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    flex-shrink: 0;
  }
  .bm-chip {
    display: inline-flex;
    align-items: center;
    border: 1.5px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    color: var(--ink);
    overflow: hidden;
    flex-shrink: 0;
    box-shadow: 2px 2px 0 var(--border);
  }
  .bm-chip.is-current {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: #18181b;
  }
  .bm-jump {
    border: 0;
    background: transparent;
    color: inherit;
    font-family: inherit;
    font-size: 0.78rem;
    font-weight: 800;
    padding: 4px 9px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .bm-pg {
    font-size: 0.7rem;
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(124, 58, 237, 0.16);
    color: #7c3aed;
  }
  .bm-chip.is-current .bm-pg {
    background: #18181b;
    color: #ceff1a;
  }
  .bm-del {
    border: 0;
    border-left: 1px solid rgba(128, 128, 128, 0.25);
    background: transparent;
    color: inherit;
    font-weight: 800;
    font-size: 0.78rem;
    padding: 4px 7px;
    cursor: pointer;
    opacity: 0.7;
  }
  .bm-del:hover { opacity: 1; color: #e11d48; }
  .btn-bm-on {
    background: #ff5d8f;
    color: #ffffff;
    border-color: #18181b;
  }
  .bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    background: var(--surface);
    border: 2px solid var(--border);
    border-radius: 16px;
    padding: 8px 14px;
    box-shadow: var(--shadow);
    z-index: 20;
    flex-wrap: wrap;
  }
  .title-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1;
  }
  .logo-pill {
    background: var(--accent);
    color: var(--accent-ink);
    border: 1.5px solid #18181b;
    border-radius: 999px;
    font-weight: 800;
    font-size: 0.78rem;
    padding: 3px 10px;
    flex-shrink: 0;
  }
  .book-title {
    margin: 0;
    font-size: 0.98rem;
    font-weight: 800;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .toolbar-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border: 2px solid var(--border);
    background: var(--surface);
    color: var(--ink);
    font-family: inherit;
    font-weight: 700;
    font-size: 0.84rem;
    padding: 6px 11px;
    border-radius: 11px;
    cursor: pointer;
    box-shadow: 2px 2px 0 var(--border);
    transition: transform 0.1s ease;
    text-decoration: none;
  }
  .btn:hover { transform: translate(-1px, -1px); }
  .btn:active { transform: translate(1px, 1px); box-shadow: none; }
  .btn-accent {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: #18181b;
  }
  .stage {
    position: relative;
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    min-height: 0;
    user-select: none;
    touch-action: pan-y;
  }
  .zoom-wrap {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    transition: transform 0.18s ease;
    transform-origin: center center;
  }
  .page {
    background: #ffffff;
    overflow: hidden;
    box-shadow: inset 0 0 24px rgba(0,0,0,0.06);
  }
  .page img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
    pointer-events: none;
    background: #ffffff;
  }
  .bottom-bar {
    justify-content: center;
    gap: 12px;
  }
  .page-box {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 800;
    font-size: 0.88rem;
  }
  .page-input {
    width: 48px;
    text-align: center;
    font-weight: 800;
    font-size: 0.86rem;
    padding: 4px;
    border-radius: 8px;
    border: 2px solid var(--border);
    background: var(--surface);
    color: var(--ink);
  }
  .hint-chip {
    font-size: 0.76rem;
    color: var(--muted);
    font-weight: 600;
  }
  .swatches {
    display: inline-flex;
    gap: 5px;
    align-items: center;
  }
  .dot {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 2px solid var(--border);
    cursor: pointer;
    padding: 0;
  }
  @media (max-width: 640px) {
    .reader { padding: 8px; gap: 8px; }
    .hint-chip, .hide-sm { display: none; }
    .bar { padding: 7px 10px; border-radius: 14px; }
  }
</style>
</head>
<body>
<div class="reader" id="readerRoot">
  <header class="bar">
    <div class="title-wrap">
      <span class="logo-pill">FlipZ</span>
      <h1 class="book-title" id="bookTitle">${safeTitle}</h1>
    </div>
    <div class="toolbar-group">
      <div class="swatches" title="Đổi nền đọc sách">
        <button class="dot" style="background:#f5f1e6" data-set-vibe="cream" aria-label="Nền kem"></button>
        <button class="dot" style="background:#1c1c28" data-set-vibe="dark" aria-label="Nền tối"></button>
        <button class="dot" style="background:#dcd1ff" data-set-vibe="violet" aria-label="Nền tím"></button>
        <button class="dot" style="background:#c7e8d3" data-set-vibe="matcha" aria-label="Nền matcha"></button>
      </div>
      <button class="btn" id="layoutBtn" title="Đổi chế độ 1 trang (Slide) / 2 trang (Sách)">📖 2 trang</button>
      <button class="btn" id="bmBtn" title="Đánh dấu trang hiện tại (B)">🔖</button>
      <button class="btn" id="soundBtn" title="Bật/tắt tiếng lật giấy">🔊</button>
      <button class="btn" id="zoomOutBtn" title="Thu nhỏ">−</button>
      <button class="btn" id="zoomResetBtn" title="Mặc định">100%</button>
      <button class="btn" id="zoomInBtn" title="Phóng to">+</button>
      <button class="btn" id="fsBtn" title="Toàn màn hình">⛶</button>
      <a class="btn btn-accent" id="offlineDlBtn" style="display:none" download>⬇ Lưu Offline</a>
    </div>
  </header>

  <nav class="bm-strip is-empty" id="bmStrip" aria-label="Dấu trang"></nav>

  <main class="stage" id="stage">
    <div class="zoom-wrap" id="zoomWrap">
      <div id="bookMount"></div>
    </div>
  </main>

  <footer class="bar bottom-bar">
    <button class="btn" id="firstBtn" title="Trang đầu">⏮</button>
    <button class="btn btn-accent" id="prevBtn" title="Trang trước (←)">◀ Trước</button>
    <div class="page-box">
      <input class="page-input" id="pageInput" type="number" min="1" value="1" aria-label="Số trang">
      <span id="pageTotal">/ 1</span>
    </div>
    <button class="btn btn-accent" id="nextBtn" title="Trang sau (→)">Sau ▶</button>
    <button class="btn" id="lastBtn" title="Trang cuối">⏭</button>
    <span class="hint-chip">Kéo góc trang hoặc bấm ← → để lật</span>
  </footer>
</div>

<script>${inlineLib}</script>
<script>
(function () {
  const BOOK = ${configJson};
  const stage = document.getElementById('stage');
  const zoomWrap = document.getElementById('zoomWrap');
  const mount = document.getElementById('bookMount');
  const pageInput = document.getElementById('pageInput');
  const pageTotal = document.getElementById('pageTotal');
  const soundBtn = document.getElementById('soundBtn');
  const layoutBtn = document.getElementById('layoutBtn');
  const bmBtn = document.getElementById('bmBtn');
  const bmStrip = document.getElementById('bmStrip');
  const zoomResetBtn = document.getElementById('zoomResetBtn');
  const offlineDlBtn = document.getElementById('offlineDlBtn');

  let soundOn = BOOK.soundEnabled !== false;
  let layoutMode = BOOK.layoutMode || 'double';
  let zoom = 1;
  let audioCtx = null;
  let pageFlip = null;
  const BM_KEY = 'flipz-bm-' + (BOOK.id || 'offline');

  function updateLayoutBtnUI() {
    layoutBtn.textContent = layoutMode === 'single' ? '📄 1 trang' : '📖 2 trang';
  }
  updateLayoutBtnUI();

  function loadBookmarks() {
    let base = Array.isArray(BOOK.bookmarks) ? BOOK.bookmarks.slice() : [];
    try {
      const saved = JSON.parse(localStorage.getItem(BM_KEY) || 'null');
      if (Array.isArray(saved)) base = saved;
    } catch (_) {}
    const map = {};
    base.forEach(function (b) {
      if (b && b.page >= 1 && b.page <= (BOOK.pages || []).length) {
        map[b.page] = { page: b.page, label: b.label || ('Trang ' + b.page) };
      }
    });
    return Object.keys(map).map(Number).sort(function (a, b) { return a - b; }).map(function (p) { return map[p]; });
  }

  let bookmarks = loadBookmarks();

  function persistBookmarks() {
    try { localStorage.setItem(BM_KEY, JSON.stringify(bookmarks)); } catch (_) {}
  }

  function currentPageNum() {
    const v = parseInt(pageInput.value, 10);
    if (!isNaN(v) && v >= 1) return v;
    return pageFlip ? (pageFlip.getCurrentPageIndex() || 0) + 1 : 1;
  }

  function jumpTo(pageNum) {
    if (!pageFlip) return;
    const total = (BOOK.pages || []).length;
    const target = Math.max(1, Math.min(total, parseInt(pageNum, 10) || 1));
    const idx = target - 1;
    pageInput.value = String(target);
    try {
      const curSpread = pageFlip.getPageCollection().getCurrentSpreadIndex();
      const targetSpread = pageFlip.getPageCollection().getSpreadIndexByPage(idx);
      if (targetSpread !== null && targetSpread !== curSpread && pageFlip.getState() === 'read') {
        pageFlip.flip(idx);
      } else {
        pageFlip.turnToPage(idx);
      }
    } catch (_) {
      pageFlip.turnToPage(idx);
    }
    renderBookmarks();
  }

  function renderBookmarks() {
    const cur = currentPageNum();
    const isCur = bookmarks.some(function (b) { return b.page === cur; });
    bmBtn.classList.toggle('btn-bm-on', isCur);
    bmBtn.title = isCur ? 'Gỡ dấu trang này (B)' : 'Đánh dấu trang hiện tại (B)';
    bmStrip.classList.toggle('is-empty', bookmarks.length === 0);
    bmStrip.innerHTML = '';
    if (bookmarks.length === 0) return;

    const lbl = document.createElement('span');
    lbl.className = 'bm-strip-label';
    lbl.textContent = '🔖 Dấu trang:';
    bmStrip.appendChild(lbl);

    bookmarks.forEach(function (bm) {
      const chip = document.createElement('span');
      chip.className = 'bm-chip' + (bm.page === cur ? ' is-current' : '');

      const jBtn = document.createElement('button');
      jBtn.type = 'button';
      jBtn.className = 'bm-jump';
      jBtn.title = 'Nhảy sang trang ' + bm.page;

      const pg = document.createElement('span');
      pg.className = 'bm-pg';
      pg.textContent = 'Tr.' + bm.page;

      const txt = document.createElement('span');
      txt.textContent = bm.label || ('Trang ' + bm.page);

      jBtn.appendChild(pg);
      jBtn.appendChild(txt);
      jBtn.addEventListener('click', function () { jumpTo(bm.page); });

      const dBtn = document.createElement('button');
      dBtn.type = 'button';
      dBtn.className = 'bm-del';
      dBtn.textContent = '×';
      dBtn.title = 'Xóa dấu trang';
      dBtn.addEventListener('click', function () {
        bookmarks = bookmarks.filter(function (x) { return x.page !== bm.page; });
        persistBookmarks();
        renderBookmarks();
      });

      chip.appendChild(jBtn);
      chip.appendChild(dBtn);
      bmStrip.appendChild(chip);
    });
  }

  function toggleBookmark() {
    const p = currentPageNum();
    const exists = bookmarks.some(function (b) { return b.page === p; });
    if (exists) {
      bookmarks = bookmarks.filter(function (b) { return b.page !== p; });
    } else {
      bookmarks.push({ page: p, label: 'Trang ' + p });
      bookmarks.sort(function (a, b) { return a.page - b.page; });
    }
    persistBookmarks();
    renderBookmarks();
  }

  // Show direct offline download button when served over HTTP/LAN
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    if (location.pathname.indexOf('/book/') === 0) {
      offlineDlBtn.href = location.pathname.replace(/\\/+$/, '') + '/download';
      offlineDlBtn.style.display = 'inline-flex';
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(function () {});
    }
  }

  function playFlip() {
    if (!soundOn) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const dur = 0.15;
      const buf = audioCtx.createBuffer(1, Math.floor(audioCtx.sampleRate * dur), audioCtx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) {
        const t = i / ch.length;
        ch[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * t) * Math.pow(1 - t, 1.3) * 0.42;
      }
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      const flt = audioCtx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(1400, audioCtx.currentTime);
      flt.frequency.exponentialRampToValueAtTime(650, audioCtx.currentTime + dur);
      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + dur);
      src.connect(flt); flt.connect(gain); gain.connect(audioCtx.destination);
      src.start();
    } catch (_) {}
  }

  function updateSoundUI() {
    soundBtn.textContent = soundOn ? '🔊' : '🔇';
  }
  updateSoundUI();

  function setZoom(next) {
    zoom = Math.max(0.75, Math.min(2.2, Math.round(next * 100) / 100));
    zoomWrap.style.transform = 'scale(' + zoom + ')';
    zoomResetBtn.textContent = Math.round(zoom * 100) + '%';
  }

  function initBook() {
    const pages = BOOK.pages || [];
    pageTotal.textContent = '/ ' + pages.length;
    pageInput.max = String(pages.length);

    if (pages.length === 0) return;

    const rect = stage.getBoundingClientRect();
    const availW = Math.max(300, rect.width - 28);
    const availH = Math.max(260, rect.height - 20);
    const ratio = (BOOK.pageWidth || 520) / (BOOK.pageHeight || 735);
    const isSingle = layoutMode === 'single' || availW < 700 || pages.length === 1;

    let pageH = availH;
    let pageW = pageH * ratio;
    const maxSingleW = isSingle ? availW : availW / 2;
    if (pageW > maxSingleW) {
      pageW = maxSingleW;
      pageH = pageW / ratio;
    }

    pageW = Math.max(200, Math.floor(pageW));
    pageH = Math.max(200, Math.floor(pageH));

    mount.innerHTML = '';
    const host = document.createElement('div');
    mount.appendChild(host);

    const useHardCover = !isSingle && BOOK.showCover && pages.length > 1;
    const els = pages.map(function (src, idx) {
      const div = document.createElement('div');
      div.className = 'page';
      if (useHardCover && (idx === 0 || idx === pages.length - 1)) {
        div.dataset.density = 'hard';
      }
      const img = document.createElement('img');
      img.src = src;
      img.alt = 'Trang ' + (idx + 1);
      div.appendChild(img);
      return div;
    });

    pageFlip = new St.PageFlip(host, {
      width: pageW,
      height: pageH,
      size: 'fixed',
      minWidth: 200,
      maxWidth: 1400,
      minHeight: 200,
      maxHeight: 1400,
      drawShadow: true,
      maxShadowOpacity: isSingle ? 0.35 : 0.45,
      flippingTime: 620,
      usePortrait: isSingle,
      showCover: useHardCover,
      mobileScrollSupport: false,
      swipeDistance: 25
    });

    pageFlip.loadFromHTML(els);
    pageFlip.on('flip', function (e) {
      pageInput.value = String((e.data || 0) + 1);
      renderBookmarks();
      playFlip();
    });
    renderBookmarks();
  }

  initBook();

  let resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      const cur = pageFlip ? pageFlip.getCurrentPageIndex() : 0;
      if (pageFlip) {
        try { pageFlip.destroy(); } catch (_) {}
      }
      initBook();
      if (pageFlip && cur > 0) {
        try { pageFlip.turnToPage(cur); } catch (_) {}
      }
    }, 220);
  });

  document.getElementById('prevBtn').addEventListener('click', function () {
    if (pageFlip) pageFlip.flipPrev();
  });
  document.getElementById('nextBtn').addEventListener('click', function () {
    if (pageFlip) pageFlip.flipNext();
  });
  document.getElementById('firstBtn').addEventListener('click', function () {
    if (pageFlip) pageFlip.turnToPage(0);
  });
  document.getElementById('lastBtn').addEventListener('click', function () {
    if (pageFlip) pageFlip.turnToPage(BOOK.pages.length - 1);
  });
  pageInput.addEventListener('change', function () {
    jumpTo(pageInput.value);
  });
  bmBtn.addEventListener('click', toggleBookmark);
  layoutBtn.addEventListener('click', function () {
    const cur = pageFlip ? pageFlip.getCurrentPageIndex() : 0;
    layoutMode = layoutMode === 'single' ? 'double' : 'single';
    updateLayoutBtnUI();
    if (pageFlip) { try { pageFlip.destroy(); } catch (_) {} }
    initBook();
    if (pageFlip && cur > 0) { try { pageFlip.turnToPage(cur); } catch (_) {} }
  });

  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    updateSoundUI();
  });
  document.getElementById('zoomInBtn').addEventListener('click', function () { setZoom(zoom + 0.2); });
  document.getElementById('zoomOutBtn').addEventListener('click', function () { setZoom(zoom - 0.2); });
  zoomResetBtn.addEventListener('click', function () { setZoom(1); });

  document.getElementById('fsBtn').addEventListener('click', function () {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    } else {
      document.exitFullscreen && document.exitFullscreen();
    }
  });

  document.querySelectorAll('[data-set-vibe]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.documentElement.setAttribute('data-vibe', btn.getAttribute('data-set-vibe'));
    });
  });

  window.addEventListener('keydown', function (e) {
    if (document.activeElement === pageInput) return;
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); pageFlip && pageFlip.flipNext(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); pageFlip && pageFlip.flipPrev(); }
    else if (e.key === 'Home') { pageFlip && pageFlip.turnToPage(0); }
    else if (e.key === 'End') { pageFlip && pageFlip.turnToPage(BOOK.pages.length - 1); }
    else if (e.key === '+' || e.key === '=') { setZoom(zoom + 0.2); }
    else if (e.key === '-') { setZoom(zoom - 0.2); }
    else if (e.key === '0') { setZoom(1); }
    else if (e.key === 'b' || e.key === 'B') { e.preventDefault(); toggleBookmark(); }
  });
})();
</script>
</body>
</html>`;
  }

  global.FlipZExporter = {
    playFlipSound: playFlipSound,
    renderQRCodeToCanvas: renderQRCodeToCanvas,
    exportQRCardPNG: exportQRCardPNG,
    buildStandaloneFlipbookHTML: buildStandaloneFlipbookHTML
  };
})(window);
