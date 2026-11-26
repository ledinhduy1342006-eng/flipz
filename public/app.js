/* FlipZ Main Application Logic */
(function () {
  'use strict';

  // Configure PDF.js worker locally (100% offline)
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.js';
  }

  // Register Service Worker for PWA offline support when served via HTTP
  if ((location.protocol === 'http:' || location.protocol === 'https:') && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
  }

  // Quality presets
  const QUALITY_PRESETS = {
    light: { maxWidth: 900, jpegQuality: 0.72, label: 'Nhẹ' },
    standard: { maxWidth: 1280, jpegQuality: 0.82, label: 'Chuẩn' },
    hd: { maxWidth: 1650, jpegQuality: 0.9, label: 'Sắc nét' }
  };

  // App state
  const state = {
    quality: 'standard',
    layoutPref: 'auto', // 'auto' | 'double' | 'single'
    vibe: 'cream',
    showCover: true,
    soundEnabled: true,
    zoom: 1,
    serverOnline: false,
    serverInfo: null,
    selectedBaseUrl: location.origin,
    pageFlipSource: '',
    currentBook: null, // { id, title, sourceType, layoutMode, pages, pageWidth, pageHeight, showCover, soundEnabled, vibe, bookmarks, html, sizeBytes, bookPath, coverDataUrl }
    pageFlipInstance: null,
    books: []
  };

  // DOM Elements
  const els = {
    themeToggleBtn: document.getElementById('themeToggleBtn'),
    serverStatusBtn: document.getElementById('serverStatusBtn'),
    serverStatusText: document.getElementById('serverStatusText'),
    dropzone: document.getElementById('dropzone'),
    pdfInput: document.getElementById('pdfInput'),
    pickFileBtn: document.getElementById('pickFileBtn'),
    hardCoverToggle: document.getElementById('hardCoverToggle'),
    soundOptionToggle: document.getElementById('soundOptionToggle'),
    progressPanel: document.getElementById('progressPanel'),
    progressLabel: document.getElementById('progressLabel'),
    progressPercent: document.getElementById('progressPercent'),
    progressBar: document.getElementById('progressBar'),
    workspaceSection: document.getElementById('workspaceSection'),
    activeBookTitle: document.getElementById('activeBookTitle'),
    activeSourceBadge: document.getElementById('activeSourceBadge'),
    activePageCountBadge: document.getElementById('activePageCountBadge'),
    activeSizeBadge: document.getElementById('activeSizeBadge'),
    bookViewport: document.getElementById('bookViewport'),
    bookZoomLayer: document.getElementById('bookZoomLayer'),
    flipbookMount: document.getElementById('flipbookMount'),
    firstPageBtn: document.getElementById('firstPageBtn'),
    prevPageBtn: document.getElementById('prevPageBtn'),
    nextPageBtn: document.getElementById('nextPageBtn'),
    lastPageBtn: document.getElementById('lastPageBtn'),
    pageJumpInput: document.getElementById('pageJumpInput'),
    pageTotalLabel: document.getElementById('pageTotalLabel'),
    layoutModeBtn: document.getElementById('layoutModeBtn'),
    toggleBookmarkBtn: document.getElementById('toggleBookmarkBtn'),
    bookmarkCountLabel: document.getElementById('bookmarkCountLabel'),
    bookmarkLabelInput: document.getElementById('bookmarkLabelInput'),
    addBookmarkNamedBtn: document.getElementById('addBookmarkNamedBtn'),
    bookmarksList: document.getElementById('bookmarksList'),
    bookmarksEmpty: document.getElementById('bookmarksEmpty'),
    previewSoundBtn: document.getElementById('previewSoundBtn'),
    zoomOutBtn: document.getElementById('zoomOutBtn'),
    zoomResetBtn: document.getElementById('zoomResetBtn'),
    zoomInBtn: document.getElementById('zoomInBtn'),
    fullscreenBtn: document.getElementById('fullscreenBtn'),
    qrCanvas: document.getElementById('qrCanvas'),
    qrCaption: document.getElementById('qrCaption'),
    hostSelectRow: document.getElementById('hostSelectRow'),
    hostSelect: document.getElementById('hostSelect'),
    shareLinkInput: document.getElementById('shareLinkInput'),
    copyLinkBtn: document.getElementById('copyLinkBtn'),
    openBookLinkBtn: document.getElementById('openBookLinkBtn'),
    downloadQrBtn: document.getElementById('downloadQrBtn'),
    exportHtmlBtn: document.getElementById('exportHtmlBtn'),
    libraryGrid: document.getElementById('libraryGrid'),
    libraryEmpty: document.getElementById('libraryEmpty'),
    libraryCountBadge: document.getElementById('libraryCountBadge'),
    infoDialog: document.getElementById('infoDialog'),
    infoDialogBody: document.getElementById('infoDialogBody'),
    closeInfoDialogBtn: document.getElementById('closeInfoDialogBtn'),
    toast: document.getElementById('toast')
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove('show');
    }, 2600);
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 1024) return (bytes || 0) + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function slugify(text) {
    return String(text || 'flipbook')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 40) || 'flipbook';
  }

  function generateBookId(title) {
    const base = slugify(title).slice(0, 22);
    const rand = Math.random().toString(36).slice(2, 7);
    return base + '-' + rand;
  }

  function setProgress(percent, label) {
    els.progressPanel.classList.remove('hidden');
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    els.progressBar.style.width = p + '%';
    els.progressPercent.textContent = p + '%';
    if (label) els.progressLabel.textContent = label;
  }

  function hideProgress() {
    els.progressPanel.classList.add('hidden');
  }

  // Theme management
  function initTheme() {
    const saved = localStorage.getItem('flipz-theme');
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(saved || (prefersDark ? 'dark' : 'light'));
  }

  function applyTheme(mode) {
    document.documentElement.setAttribute('data-theme', mode);
    els.themeToggleBtn.textContent = mode === 'dark' ? '☀️' : '🌙';
    localStorage.setItem('flipz-theme', mode);
  }

  // IndexedDB fallback for offline local storage
  const IDB_NAME = 'FlipZLocalDB';
  const IDB_STORE = 'books';

  function openLocalDB() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) return reject(new Error('No IndexedDB'));
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function (e) {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  async function saveBookToIDB(bookRecord) {
    try {
      const db = await openLocalDB();
      return await new Promise(function (resolve, reject) {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(bookRecord);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    } catch (_) {
      return false;
    }
  }

  async function listBooksFromIDB() {
    try {
      const db = await openLocalDB();
      return await new Promise(function (resolve, reject) {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = function () {
          const items = req.result || [];
          items.sort(function (a, b) {
            return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
          });
          resolve(items);
        };
        req.onerror = function () { reject(req.error); };
      });
    } catch (_) {
      return [];
    }
  }

  async function deleteBookFromIDB(id) {
    try {
      const db = await openLocalDB();
      return await new Promise(function (resolve, reject) {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    } catch (_) {
      return false;
    }
  }

  // Load page-flip source text so standalone HTML exporter can inline it 100% offline
  async function loadPageFlipSource() {
    if (state.pageFlipSource) return state.pageFlipSource;
    try {
      const res = await fetch('/vendor/page-flip.browser.js');
      if (res.ok) {
        state.pageFlipSource = await res.text();
        return state.pageFlipSource;
      }
    } catch (_) {}
    return '';
  }

  // Probe local LAN server (/api/info)
  async function checkServerStatus() {
    try {
      const res = await fetch('/api/info', { cache: 'no-store' });
      if (!res.ok) throw new Error('Offline');
      const info = await res.json();
      state.serverOnline = true;
      state.serverInfo = info;

      const isPublic = info.mode === 'public' ||
        (location.hostname &&
          location.hostname !== 'localhost' &&
          location.hostname !== '127.0.0.1' &&
          !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname));

      els.serverStatusBtn.classList.remove('offline-only');

      if (isPublic) {
        state.selectedBaseUrl = location.origin;
        els.serverStatusText.textContent = 'Web Online: ' + location.hostname;
        els.hostSelectRow.classList.add('hidden');
      } else {
        const ips = Array.isArray(info.allIps) ? info.allIps : [];
        const primaryUrl = info.lanUrl || info.localUrl || location.origin;
        state.selectedBaseUrl = primaryUrl;

        els.serverStatusText.textContent = 'Wi-Fi LAN: ' + (info.lanIp || 'localhost') + ':' + info.port;

        // Populate host selector if multiple network interfaces exist
        const options = [];
        ips.forEach(function (ip) {
          options.push({ label: 'Wi-Fi / LAN — http://' + ip + ':' + info.port, value: 'http://' + ip + ':' + info.port });
        });
        options.push({ label: 'Chỉ máy này — http://localhost:' + info.port, value: 'http://localhost:' + info.port });

        els.hostSelect.innerHTML = '';
        options.forEach(function (opt) {
          const o = document.createElement('option');
          o.value = opt.value;
          o.textContent = opt.label;
          els.hostSelect.appendChild(o);
        });
        els.hostSelect.value = state.selectedBaseUrl;
        els.hostSelectRow.classList.toggle('hidden', options.length <= 1);
      }
    } catch (_) {
      state.serverOnline = false;
      state.serverInfo = null;
      state.selectedBaseUrl = location.origin;
      els.serverStatusBtn.classList.add('offline-only');
      els.serverStatusText.textContent = 'Chế độ Offline cục bộ';
      els.hostSelectRow.classList.add('hidden');
    }
  }

  function detectSourceType(filename) {
    const ext = (String(filename || '').split('.').pop() || '').toLowerCase();
    if (ext === 'pdf') return 'pdf';
    if (ext === 'docx' || ext === 'doc' || ext === 'rtf' || ext === 'odt') return 'word';
    if (ext === 'pptx' || ext === 'ppt' || ext === 'ppsx' || ext === 'odp') return 'pptx';
    return '';
  }

  function decodeBase64Utf8(b64) {
    try {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(bytes);
    } catch (_) {
      return '';
    }
  }

  async function extractPdfOutlineBookmarks(pdfDoc) {
    const found = [];
    const seenPages = new Set();
    try {
      const outline = await pdfDoc.getOutline();
      if (!Array.isArray(outline) || outline.length === 0) return found;

      async function walk(items, depth) {
        for (let i = 0; i < items.length; i++) {
          if (found.length >= 40) return;
          const item = items[i];
          const rawTitle = (item.title || '').replace(/\s+/g, ' ').trim();
          if (rawTitle && item.dest) {
            try {
              const dest = typeof item.dest === 'string'
                ? await pdfDoc.getDestination(item.dest)
                : item.dest;
              if (Array.isArray(dest) && dest[0]) {
                const idx = await pdfDoc.getPageIndex(dest[0]);
                const pageNum = idx + 1;
                if (pageNum >= 1 && pageNum <= pdfDoc.numPages && !seenPages.has(pageNum)) {
                  seenPages.add(pageNum);
                  const cleanLbl = rawTitle.length > 34 ? rawTitle.slice(0, 32).trim() + '...' : rawTitle;
                  found.push({ page: pageNum, label: cleanLbl });
                }
              }
            } catch (_) {}
          }
          if (depth < 1 && Array.isArray(item.items) && item.items.length > 0) {
            await walk(item.items, depth + 1);
          }
        }
      }

      await walk(outline, 0);
      found.sort(function (a, b) { return a.page - b.page; });
    } catch (_) {}
    return found;
  }

  // Convert uploaded PDF, Word (.docx/.doc), or PowerPoint (.pptx/.ppt) to compressed page Data URLs
  async function processPdfFile(file) {
    if (!file) return;
    const sourceType = detectSourceType(file.name) || (file.type === 'application/pdf' ? 'pdf' : '');
    if (!sourceType) {
      showToast('Chỉ hỗ trợ PDF, Word (.docx/.doc) và PowerPoint (.pptx/.ppt) nhé!');
      return;
    }
    if (!window.pdfjsLib) {
      showToast('Chưa tải được thư viện đọc tài liệu.');
      return;
    }

    try {
      let arrayBuffer = null;
      let autoBookmarks = [];

      if (sourceType === 'word' || sourceType === 'pptx') {
        if (!state.serverOnline) {
          showToast('Hãy mở FlipZ bằng Start-FlipZ.bat để chuyển đổi file Word / PowerPoint nhé!');
          return;
        }
        const labelType = sourceType === 'pptx' ? 'PowerPoint (giữ nguyên bố cục slide)' : 'Word (giữ nguyên font & bảng biểu)';
        setProgress(8, 'Đang chuyển đổi file ' + labelType + '...');

        const convRes = await fetch('/api/convert', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-File-Name': encodeURIComponent(file.name)
          },
          body: file
        });

        if (!convRes.ok) {
          let errMsg = 'Không thể chuyển đổi file ' + sourceType.toUpperCase() + '.';
          try {
            const errJson = await convRes.json();
            if (errJson && errJson.error) errMsg = errJson.error;
          } catch (_) {}
          hideProgress();
          showToast(errMsg);
          return;
        }

        const bmHeader = convRes.headers.get('X-FlipZ-Bookmarks');
        if (bmHeader) {
          try {
            const parsed = JSON.parse(decodeBase64Utf8(bmHeader));
            if (Array.isArray(parsed)) autoBookmarks = parsed;
          } catch (_) {}
        }

        arrayBuffer = await convRes.arrayBuffer();
        setProgress(22, 'Chuyển đổi xong! Đang dựng từng trang sách lật...');
      } else {
        setProgress(5, 'Đang mở file PDF...');
        arrayBuffer = await file.arrayBuffer();
      }

      const pdfDoc = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      const totalPages = pdfDoc.numPages;

      if (totalPages === 0) {
        hideProgress();
        showToast('Tài liệu này không có trang nào.');
        return;
      }

      // Auto-extract PDF/Word heading bookmarks if not already provided by PowerPoint
      if (autoBookmarks.length === 0) {
        autoBookmarks = await extractPdfOutlineBookmarks(pdfDoc);
      }

      const preset = QUALITY_PRESETS[state.quality] || QUALITY_PRESETS.standard;
      const pages = [];
      let baseWidth = 520;
      let baseHeight = 735;
      let isLandscapeDoc = false;

      // Check WebP support for crisp & lightweight offline HTML size
      const testCanvas = document.createElement('canvas');
      const useWebP = testCanvas.toDataURL('image/webp').indexOf('data:image/webp') === 0;
      const mime = useWebP ? 'image/webp' : 'image/jpeg';

      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        setProgress(
          22 + (pageNum / totalPages) * 65,
          'Đang tối ưu ' + (sourceType === 'pptx' ? 'slide ' : 'trang ') + pageNum + ' / ' + totalPages + '...'
        );

        const page = await pdfDoc.getPage(pageNum);
        const unscaled = page.getViewport({ scale: 1 });
        const ratio = unscaled.width / unscaled.height;

        if (pageNum === 1) {
          isLandscapeDoc = ratio > 1.15;
          if (isLandscapeDoc) {
            baseWidth = 760;
            baseHeight = Math.round(760 / ratio);
          } else {
            baseWidth = 520;
            baseHeight = Math.round(520 / ratio);
          }
        }

        // Smart target pixel width: sharper for wide PPTX slides & Word text
        let targetWidth = preset.maxWidth;
        if (sourceType === 'pptx' || ratio > 1.15) {
          targetWidth = state.quality === 'light' ? 1100 : (state.quality === 'hd' ? 1920 : 1500);
        } else if (sourceType === 'word') {
          targetWidth = state.quality === 'light' ? 980 : (state.quality === 'hd' ? 1720 : 1340);
        }

        const scale = Math.min(2.6, Math.max(0.85, targetWidth / unscaled.width));
        const viewport = page.getViewport({ scale: scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport: viewport }).promise;
        pages.push(canvas.toDataURL(mime, preset.jpegQuality));

        // Yield to UI thread so progress stays buttery smooth
        await new Promise(function (r) { setTimeout(r, 10); });
      }

      // Smart layout choice: Single Slide mode for PPTX / landscape, Double Book mode for Word / portrait PDF
      let resolvedLayout = state.layoutPref;
      if (resolvedLayout === 'auto') {
        resolvedLayout = (sourceType === 'pptx' || isLandscapeDoc) ? 'single' : 'double';
      }
      const resolvedShowCover = resolvedLayout === 'single' ? false : state.showCover;

      setProgress(90, 'Đang đóng gói bản Offline HTML & tạo mã QR...');
      const cleanTitle = file.name.replace(/\.(pdf|docx|doc|rtf|odt|pptx|ppt|ppsx|odp)$/i, '').trim() || 'Sach-Lat-Trang';
      const bookId = generateBookId(cleanTitle);
      const libSource = await loadPageFlipSource();

      // Normalize auto bookmarks cleanly
      const cleanBookmarks = [];
      const seenBm = new Set();
      autoBookmarks.forEach(function (b) {
        const p = parseInt(b && b.page, 10);
        if (!isNaN(p) && p >= 1 && p <= pages.length && !seenBm.has(p) && cleanBookmarks.length < 40) {
          seenBm.add(p);
          cleanBookmarks.push({ page: p, label: String(b.label || ('Trang ' + p)).slice(0, 40) });
        }
      });
      cleanBookmarks.sort(function (a, b) { return a.page - b.page; });

      const bookData = {
        id: bookId,
        title: cleanTitle,
        sourceType: sourceType,
        layoutMode: resolvedLayout,
        pages: pages,
        pageCount: pages.length,
        pageWidth: baseWidth,
        pageHeight: baseHeight,
        showCover: resolvedShowCover,
        soundEnabled: state.soundEnabled,
        vibe: state.vibe,
        bookmarks: cleanBookmarks,
        coverDataUrl: pages[0],
        createdAt: new Date().toISOString()
      };

      const standaloneHtml = window.FlipZExporter.buildStandaloneFlipbookHTML(bookData, libSource);
      bookData.html = standaloneHtml;
      bookData.sizeBytes = new Blob([standaloneHtml]).size;
      bookData.bookPath = '/book/' + bookId;

      // Save to LAN server if online
      if (state.serverOnline) {
        setProgress(95, 'Đang lưu sách lên server nội bộ để tạo link QR...');
        try {
          const resp = await fetch('/api/books', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: bookData.id,
              title: bookData.title,
              pageCount: bookData.pageCount,
              coverDataUrl: bookData.coverDataUrl,
              html: bookData.html
            })
          });
          if (resp.ok) {
            const saved = await resp.json();
            if (saved && saved.book) {
              bookData.bookPath = saved.book.bookPath;
              bookData.sizeBytes = saved.book.sizeBytes || bookData.sizeBytes;
            }
          }
        } catch (_) {
          // Still works locally even if server save fails
        }
      }

      // Also save locally in IndexedDB for offline persistence
      await saveBookToIDB({
        id: bookData.id,
        title: bookData.title,
        sourceType: bookData.sourceType,
        layoutMode: bookData.layoutMode,
        pageCount: bookData.pageCount,
        pageWidth: bookData.pageWidth,
        pageHeight: bookData.pageHeight,
        showCover: bookData.showCover,
        soundEnabled: bookData.soundEnabled,
        vibe: bookData.vibe,
        bookmarks: bookData.bookmarks,
        coverDataUrl: bookData.coverDataUrl,
        sizeBytes: bookData.sizeBytes,
        createdAt: bookData.createdAt,
        bookPath: bookData.bookPath,
        pages: bookData.pages,
        html: bookData.html
      });

      setProgress(100, 'Xong rồi! Đang mở sách lật 3D...');
      state.currentBook = bookData;
      openWorkspaceWithBook(bookData);
      await refreshLibrary();
      setTimeout(hideProgress, 450);

      let doneMsg = '✨ Tạo sách lật 3D + Mã QR thành công!';
      if (sourceType === 'pptx') {
        doneMsg = '✨ Đã tối ưu Slide 16:9' + (cleanBookmarks.length ? ' + tạo sẵn ' + cleanBookmarks.length + ' dấu trang!' : '!');
      } else if (sourceType === 'word' && cleanBookmarks.length) {
        doneMsg = '✨ Chuyển Word xong + tự tạo ' + cleanBookmarks.length + ' dấu trang mục lục!';
      }
      showToast(doneMsg);
    } catch (err) {
      console.error(err);
      hideProgress();
      showToast('Không thể xử lý file này. Hãy kiểm tra file không bị khóa mật khẩu nhé!');
    } finally {
      els.pdfInput.value = '';
    }
  }

  function updateLayoutModeBtnUI(book) {
    const mode = (book && book.layoutMode) || 'double';
    els.layoutModeBtn.textContent = mode === 'single' ? '📄 1 trang (Slide)' : '📖 2 trang';
  }

  function openWorkspaceWithBook(book) {
    if (!Array.isArray(book.bookmarks)) book.bookmarks = [];
    if (!book.layoutMode) {
      const r = (book.pageWidth || 520) / (book.pageHeight || 735);
      book.layoutMode = r > 1.15 ? 'single' : 'double';
    }
    els.workspaceSection.classList.remove('hidden');
    els.activeBookTitle.value = book.title;

    const src = book.sourceType || 'pdf';
    els.activeSourceBadge.className = 'mini-badge source-' + src;
    els.activeSourceBadge.textContent = src === 'word' ? 'WORD' : (src === 'pptx' ? 'PPTX' : 'PDF');
    els.activeSourceBadge.classList.remove('hidden');

    els.activePageCountBadge.textContent = book.pageCount + (src === 'pptx' ? ' slide' : ' trang');
    els.activeSizeBadge.textContent = formatBytes(book.sizeBytes) + ' · Offline HTML';
    els.pageTotalLabel.textContent = '/ ' + book.pageCount;
    els.pageJumpInput.max = String(book.pageCount);
    els.pageJumpInput.value = '1';

    applyViewportVibe(book.vibe || state.vibe);
    updatePreviewSoundUI();
    updateLayoutModeBtnUI(book);
    setZoom(1);
    updateShareAndQR();
    renderBookmarks();

    // Wait a frame so viewport has computed layout dimensions
    requestAnimationFrame(function () {
      mountFlipbook(book);
      els.workspaceSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function getCurrentPageNumber() {
    if (!state.currentBook) return 1;
    const fromInput = parseInt(els.pageJumpInput.value, 10);
    if (!isNaN(fromInput) && fromInput >= 1 && fromInput <= state.currentBook.pageCount) {
      return fromInput;
    }
    if (state.pageFlipInstance) {
      return (state.pageFlipInstance.getCurrentPageIndex() || 0) + 1;
    }
    return 1;
  }

  function jumpToPage(pageNum) {
    if (!state.pageFlipInstance || !state.currentBook) return;
    const target = Math.max(1, Math.min(state.currentBook.pageCount, parseInt(pageNum, 10) || 1));
    const targetIdx = target - 1;
    els.pageJumpInput.value = String(target);
    try {
      const curSpread = state.pageFlipInstance.getPageCollection().getCurrentSpreadIndex();
      const targetSpread = state.pageFlipInstance.getPageCollection().getSpreadIndexByPage(targetIdx);
      if (targetSpread !== null && targetSpread !== curSpread && state.pageFlipInstance.getState() === 'read') {
        state.pageFlipInstance.flip(targetIdx);
      } else {
        state.pageFlipInstance.turnToPage(targetIdx);
      }
    } catch (_) {
      state.pageFlipInstance.turnToPage(targetIdx);
    }
    renderBookmarks();
  }

  function renderBookmarks() {
    if (!state.currentBook) return;
    const list = Array.isArray(state.currentBook.bookmarks) ? state.currentBook.bookmarks : [];
    const curPage = getCurrentPageNumber();
    const isCurBookmarked = list.some(function (b) { return b.page === curPage; });

    els.bookmarkCountLabel.textContent = String(list.length);
    els.toggleBookmarkBtn.classList.toggle('btn-bookmark-active', isCurBookmarked);
    els.toggleBookmarkBtn.textContent = isCurBookmarked ? '🔖 Đã đánh dấu' : '🔖 Đánh dấu';
    els.bookmarksEmpty.classList.toggle('hidden', list.length > 0);
    els.bookmarksList.innerHTML = '';

    list.forEach(function (bm) {
      const chip = document.createElement('div');
      chip.className = 'bookmark-chip' + (bm.page === curPage ? ' is-current' : '');

      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'bookmark-jump-btn';
      jumpBtn.title = 'Nhảy sang trang ' + bm.page;

      const pageTag = document.createElement('span');
      pageTag.className = 'bookmark-page-tag';
      pageTag.textContent = 'Tr.' + bm.page;

      const labelSpan = document.createElement('span');
      labelSpan.textContent = bm.label || ('Trang ' + bm.page);

      jumpBtn.appendChild(pageTag);
      jumpBtn.appendChild(labelSpan);
      jumpBtn.addEventListener('click', function () {
        jumpToPage(bm.page);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'bookmark-del-btn';
      delBtn.textContent = '×';
      delBtn.title = 'Xóa dấu trang này';
      delBtn.setAttribute('aria-label', 'Xóa dấu trang ' + bm.page);
      delBtn.addEventListener('click', function () {
        removeBookmark(bm.page);
      });

      chip.appendChild(jumpBtn);
      chip.appendChild(delBtn);
      els.bookmarksList.appendChild(chip);
    });
  }

  async function saveOrUpdateBookmark(customLabel) {
    if (!state.currentBook) return;
    if (!Array.isArray(state.currentBook.bookmarks)) state.currentBook.bookmarks = [];
    const page = getCurrentPageNumber();
    const label = (customLabel || '').trim() || ('Trang ' + page);
    const existing = state.currentBook.bookmarks.find(function (b) { return b.page === page; });

    if (existing) {
      existing.label = label;
      showToast('🔖 Đã cập nhật dấu trang ' + page + '!');
    } else {
      state.currentBook.bookmarks.push({ page: page, label: label });
      state.currentBook.bookmarks.sort(function (a, b) { return a.page - b.page; });
      showToast('🔖 Đã đánh dấu trang ' + page + '!');
    }

    els.bookmarkLabelInput.value = '';
    renderBookmarks();
    await rebuildCurrentBookHtmlAndSync();
  }

  async function toggleCurrentPageBookmark() {
    if (!state.currentBook) return;
    if (!Array.isArray(state.currentBook.bookmarks)) state.currentBook.bookmarks = [];
    const page = getCurrentPageNumber();
    const exists = state.currentBook.bookmarks.some(function (b) { return b.page === page; });
    if (exists) {
      await removeBookmark(page);
    } else {
      await saveOrUpdateBookmark(els.bookmarkLabelInput.value);
    }
  }

  async function removeBookmark(pageNum) {
    if (!state.currentBook || !Array.isArray(state.currentBook.bookmarks)) return;
    state.currentBook.bookmarks = state.currentBook.bookmarks.filter(function (b) {
      return b.page !== pageNum;
    });
    renderBookmarks();
    showToast('Đã gỡ dấu trang ' + pageNum + '.');
    await rebuildCurrentBookHtmlAndSync();
  }

  function applyViewportVibe(vibe) {
    els.bookViewport.classList.remove('vibe-cream', 'vibe-dark', 'vibe-violet', 'vibe-matcha');
    els.bookViewport.classList.add('vibe-' + (vibe || 'cream'));
  }

  function mountFlipbook(book) {
    if (!book || !book.pages || book.pages.length === 0) return;

    if (state.pageFlipInstance) {
      try { state.pageFlipInstance.destroy(); } catch (_) {}
      state.pageFlipInstance = null;
    }

    els.flipbookMount.innerHTML = '';
    const host = document.createElement('div');
    els.flipbookMount.appendChild(host);

    const rect = els.bookViewport.getBoundingClientRect();
    const availW = Math.max(280, rect.width - 36);
    const availH = Math.max(320, rect.height - 28);
    const ratio = (book.pageWidth || 520) / (book.pageHeight || 735);
    const forceSingle = book.layoutMode === 'single';
    const isSingle = forceSingle || availW < 640 || book.pages.length === 1;

    let pageH = availH;
    let pageW = pageH * ratio;
    const maxSingleW = isSingle ? availW : availW / 2;
    if (pageW > maxSingleW) {
      pageW = maxSingleW;
      pageH = pageW / ratio;
    }

    pageW = Math.max(180, Math.floor(pageW));
    pageH = Math.max(200, Math.floor(pageH));

    const useHardCover = !isSingle && Boolean(book.showCover) && book.pages.length > 1;
    const pageNodes = book.pages.map(function (src, idx) {
      const div = document.createElement('div');
      div.className = 'flip-page';
      if (useHardCover && (idx === 0 || idx === book.pages.length - 1)) {
        div.dataset.density = 'hard';
      }
      const img = document.createElement('img');
      img.src = src;
      img.alt = 'Trang ' + (idx + 1);
      div.appendChild(img);
      return div;
    });

    const pf = new window.St.PageFlip(host, {
      width: pageW,
      height: pageH,
      size: 'fixed',
      minWidth: 180,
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

    pf.loadFromHTML(pageNodes);
    pf.on('flip', function (e) {
      els.pageJumpInput.value = String((e.data || 0) + 1);
      renderBookmarks();
      if (state.soundEnabled) {
        window.FlipZExporter.playFlipSound();
      }
    });

    state.pageFlipInstance = pf;
  }

  function getActiveBookUrl() {
    if (!state.currentBook) return '';
    const base = (state.selectedBaseUrl || location.origin).replace(/\/+$/, '');
    return base + (state.currentBook.bookPath || '/book/' + state.currentBook.id);
  }

  function updateShareAndQR() {
    if (!state.currentBook) return;
    const url = getActiveBookUrl();
    els.shareLinkInput.value = url;
    els.openBookLinkBtn.href = url;
    window.FlipZExporter.renderQRCodeToCanvas(els.qrCanvas, url, 420);

    if (state.serverOnline) {
      const isPublic = state.serverInfo && state.serverInfo.mode === 'public';
      const isLocalhost = url.indexOf('localhost') >= 0 || url.indexOf('127.0.0.1') >= 0;
      if (isPublic) {
        els.qrCaption.textContent = 'Quét bằng camera điện thoại để mở sách lật 3D (hỗ trợ lưu Offline)';
      } else {
        els.qrCaption.textContent = isLocalhost
          ? 'Link localhost (chỉ mở trên máy này — chọn IP Wi-Fi để điện thoại quét)'
          : 'Quét bằng điện thoại chung Wi-Fi (kể cả không có Internet)';
      }
    } else {
      els.qrCaption.textContent = 'Chạy Start-FlipZ.bat để bật link quét QR qua Wi-Fi nội bộ';
    }
  }

  async function rebuildCurrentBookHtmlAndSync() {
    if (!state.currentBook) return;
    const libSource = await loadPageFlipSource();
    state.currentBook.title = els.activeBookTitle.value.trim() || state.currentBook.title;
    state.currentBook.vibe = state.vibe;
    state.currentBook.showCover = state.showCover;
    state.currentBook.soundEnabled = state.soundEnabled;

    const html = window.FlipZExporter.buildStandaloneFlipbookHTML(state.currentBook, libSource);
    state.currentBook.html = html;
    state.currentBook.sizeBytes = new Blob([html]).size;
    els.activeSizeBadge.textContent = formatBytes(state.currentBook.sizeBytes) + ' · Offline HTML';

    await saveBookToIDB(state.currentBook);
    if (state.serverOnline) {
      try {
        await fetch('/api/books', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: state.currentBook.id,
            title: state.currentBook.title,
            pageCount: state.currentBook.pageCount,
            coverDataUrl: state.currentBook.coverDataUrl,
            html: state.currentBook.html
          })
        });
        await refreshLibrary();
      } catch (_) {}
    }
  }

  function downloadStandaloneHtml(book) {
    if (!book) return;
    const filename = slugify(book.title) + '-flipz-offline.html';
    if (book.html) {
      const blob = new Blob([book.html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
      showToast('⬇ Đã xuất file HTML độc lập (chạy 100% offline)!');
    } else if (book.downloadPath) {
      window.location.href = book.downloadPath;
      showToast('⬇ Đang tải file HTML độc lập...');
    }
  }

  function setZoom(next) {
    state.zoom = Math.max(0.75, Math.min(2.0, Math.round(next * 100) / 100));
    els.bookZoomLayer.style.transform = 'scale(' + state.zoom + ')';
    els.zoomResetBtn.textContent = Math.round(state.zoom * 100) + '%';
  }

  function updatePreviewSoundUI() {
    els.previewSoundBtn.textContent = state.soundEnabled ? '🔊' : '🔇';
  }

  // Library management (merges LAN server list + local IndexedDB)
  async function refreshLibrary() {
    const mergedMap = new Map();

    const localBooks = await listBooksFromIDB();
    localBooks.forEach(function (b) {
      mergedMap.set(b.id, b);
    });

    if (state.serverOnline) {
      try {
        const res = await fetch('/api/books', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          (data.books || []).forEach(function (sb) {
            const existing = mergedMap.get(sb.id) || {};
            mergedMap.set(sb.id, Object.assign({}, existing, sb));
          });
        }
      } catch (_) {}
    }

    const list = Array.from(mergedMap.values()).sort(function (a, b) {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

    state.books = list;
    renderLibrary();
  }

  function renderLibrary() {
    els.libraryCountBadge.textContent = state.books.length + ' cuốn';
    els.libraryGrid.innerHTML = '';
    els.libraryEmpty.classList.toggle('hidden', state.books.length > 0);

    state.books.forEach(function (book) {
      const card = document.createElement('article');
      card.className = 'book-card';

      const coverWrap = document.createElement('div');
      coverWrap.className = 'book-cover-wrap';
      if (book.coverDataUrl) {
        const img = document.createElement('img');
        img.src = book.coverDataUrl;
        img.alt = book.title;
        coverWrap.appendChild(img);
      } else {
        coverWrap.textContent = '📖';
      }

      const body = document.createElement('div');
      body.className = 'book-card-body';

      const title = document.createElement('h3');
      title.className = 'book-card-title';
      title.textContent = book.title || 'Untitled';
      title.title = book.title || '';

      const meta = document.createElement('div');
      meta.className = 'book-card-meta';
      const pSpan = document.createElement('span');
      pSpan.textContent = (book.pageCount || '?') + ' trang';
      const sSpan = document.createElement('span');
      sSpan.textContent = formatBytes(book.sizeBytes || 0);
      meta.appendChild(pSpan);
      meta.appendChild(sSpan);

      const actions = document.createElement('div');
      actions.className = 'book-card-actions';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn-primary';
      openBtn.textContent = 'Mở / QR';
      openBtn.addEventListener('click', function () {
        if (book.pages && book.pages.length > 0) {
          state.currentBook = book;
          openWorkspaceWithBook(book);
        } else if (book.bookPath) {
          window.open(book.bookPath, '_blank', 'noopener');
        }
      });

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'btn';
      dlBtn.textContent = 'HTML';
      dlBtn.title = 'Tải file HTML độc lập chạy offline';
      dlBtn.addEventListener('click', function () {
        downloadStandaloneHtml(book);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger btn-icon-sm';
      delBtn.textContent = '🗑';
      delBtn.title = 'Xóa sách';
      delBtn.addEventListener('click', async function () {
        await deleteBookFromIDB(book.id);
        if (state.serverOnline) {
          try { await fetch('/api/books/' + encodeURIComponent(book.id), { method: 'DELETE' }); } catch (_) {}
        }
        if (state.currentBook && state.currentBook.id === book.id) {
          state.currentBook = null;
          els.workspaceSection.classList.add('hidden');
        }
        await refreshLibrary();
        showToast('Đã xóa sách khỏi kệ.');
      });

      actions.appendChild(openBtn);
      actions.appendChild(dlBtn);
      actions.appendChild(delBtn);

      body.appendChild(title);
      body.appendChild(meta);
      body.appendChild(actions);

      card.appendChild(coverWrap);
      card.appendChild(body);
      els.libraryGrid.appendChild(card);
    });
  }

  // Event bindings
  function bindEvents() {
    els.themeToggleBtn.addEventListener('click', function () {
      const cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'dark' ? 'light' : 'dark');
    });

    els.serverStatusBtn.addEventListener('click', function () {
      els.infoDialog.showModal();
    });
    els.closeInfoDialogBtn.addEventListener('click', function () {
      els.infoDialog.close();
    });
    els.infoDialog.addEventListener('click', function (e) {
      if (e.target === els.infoDialog) els.infoDialog.close();
    });

    // Dropzone & File picker
    els.pickFileBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      els.pdfInput.click();
    });
    els.dropzone.addEventListener('click', function () {
      els.pdfInput.click();
    });
    els.dropzone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        els.pdfInput.click();
      }
    });
    els.pdfInput.addEventListener('change', function (e) {
      const f = e.target.files && e.target.files[0];
      if (f) processPdfFile(f);
    });

    ['dragenter', 'dragover'].forEach(function (evt) {
      els.dropzone.addEventListener(evt, function (e) {
        e.preventDefault();
        els.dropzone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'drop'].forEach(function (evt) {
      els.dropzone.addEventListener(evt, function (e) {
        e.preventDefault();
        els.dropzone.classList.remove('is-dragover');
      });
    });
    els.dropzone.addEventListener('drop', function (e) {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) processPdfFile(f);
    });

    // Quality pills
    document.querySelectorAll('[data-quality]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('[data-quality]').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.quality = btn.getAttribute('data-quality');
      });
    });

    // Layout preference pills
    document.querySelectorAll('[data-layout]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('[data-layout]').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.layoutPref = btn.getAttribute('data-layout');
        if (state.currentBook && state.layoutPref !== 'auto') {
          const cur = state.pageFlipInstance ? state.pageFlipInstance.getCurrentPageIndex() : 0;
          state.currentBook.layoutMode = state.layoutPref;
          updateLayoutModeBtnUI(state.currentBook);
          mountFlipbook(state.currentBook);
          if (state.pageFlipInstance && cur > 0) {
            try { state.pageFlipInstance.turnToPage(cur); } catch (_) {}
          }
          rebuildCurrentBookHtmlAndSync();
        }
      });
    });

    // Quick toggle 1-page / 2-page right in preview bar
    els.layoutModeBtn.addEventListener('click', function () {
      if (!state.currentBook) return;
      const cur = state.pageFlipInstance ? state.pageFlipInstance.getCurrentPageIndex() : 0;
      state.currentBook.layoutMode = state.currentBook.layoutMode === 'single' ? 'double' : 'single';
      updateLayoutModeBtnUI(state.currentBook);
      mountFlipbook(state.currentBook);
      if (state.pageFlipInstance && cur > 0) {
        try { state.pageFlipInstance.turnToPage(cur); } catch (_) {}
      }
      rebuildCurrentBookHtmlAndSync();
      showToast(state.currentBook.layoutMode === 'single' ? '📄 Đã chuyển sang chế độ 1 trang (Slide)' : '📖 Đã chuyển sang chế độ 2 trang (Sách mở)');
    });

    // Vibe swatches
    document.querySelectorAll('[data-vibe]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('[data-vibe]').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.vibe = btn.getAttribute('data-vibe');
        applyViewportVibe(state.vibe);
        if (state.currentBook) rebuildCurrentBookHtmlAndSync();
      });
    });

    // Toggles
    els.hardCoverToggle.addEventListener('change', function () {
      state.showCover = els.hardCoverToggle.checked;
      if (state.currentBook) {
        state.currentBook.showCover = state.showCover;
        mountFlipbook(state.currentBook);
        rebuildCurrentBookHtmlAndSync();
      }
    });

    els.soundOptionToggle.addEventListener('change', function () {
      state.soundEnabled = els.soundOptionToggle.checked;
      updatePreviewSoundUI();
      if (state.currentBook) rebuildCurrentBookHtmlAndSync();
    });

    els.previewSoundBtn.addEventListener('click', function () {
      state.soundEnabled = !state.soundEnabled;
      els.soundOptionToggle.checked = state.soundEnabled;
      updatePreviewSoundUI();
    });

    // Book title rename
    let titleTimer = null;
    els.activeBookTitle.addEventListener('input', function () {
      clearTimeout(titleTimer);
      titleTimer = setTimeout(function () {
        if (state.currentBook) rebuildCurrentBookHtmlAndSync();
      }, 600);
    });

    // Page controls
    els.prevPageBtn.addEventListener('click', function () {
      if (state.pageFlipInstance) state.pageFlipInstance.flipPrev();
    });
    els.nextPageBtn.addEventListener('click', function () {
      if (state.pageFlipInstance) state.pageFlipInstance.flipNext();
    });
    els.firstPageBtn.addEventListener('click', function () {
      if (state.pageFlipInstance) state.pageFlipInstance.turnToPage(0);
    });
    els.lastPageBtn.addEventListener('click', function () {
      if (state.pageFlipInstance && state.currentBook) {
        state.pageFlipInstance.turnToPage(state.currentBook.pageCount - 1);
      }
    });
    els.pageJumpInput.addEventListener('change', function () {
      jumpToPage(els.pageJumpInput.value);
    });

    // Bookmarks events
    els.toggleBookmarkBtn.addEventListener('click', function () {
      toggleCurrentPageBookmark();
    });
    els.addBookmarkNamedBtn.addEventListener('click', function () {
      saveOrUpdateBookmark(els.bookmarkLabelInput.value);
    });
    els.bookmarkLabelInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveOrUpdateBookmark(els.bookmarkLabelInput.value);
      }
    });

    // Zoom & Fullscreen
    els.zoomInBtn.addEventListener('click', function () { setZoom(state.zoom + 0.2); });
    els.zoomOutBtn.addEventListener('click', function () { setZoom(state.zoom - 0.2); });
    els.zoomResetBtn.addEventListener('click', function () { setZoom(1); });
    els.fullscreenBtn.addEventListener('click', function () {
      if (!document.fullscreenElement) {
        els.bookViewport.requestFullscreen && els.bookViewport.requestFullscreen();
      } else {
        document.exitFullscreen && document.exitFullscreen();
      }
    });

    // Keyboard shortcuts when viewing book
    window.addEventListener('keydown', function (e) {
      if (!state.pageFlipInstance) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') { e.preventDefault(); state.pageFlipInstance.flipNext(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); state.pageFlipInstance.flipPrev(); }
      else if (e.key === 'b' || e.key === 'B') { e.preventDefault(); toggleCurrentPageBookmark(); }
    });

    // Resize re-fit
    let resizeTimer = null;
    window.addEventListener('resize', function () {
      if (!state.currentBook || els.workspaceSection.classList.contains('hidden')) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        const cur = state.pageFlipInstance ? state.pageFlipInstance.getCurrentPageIndex() : 0;
        mountFlipbook(state.currentBook);
        if (state.pageFlipInstance && cur > 0) {
          try { state.pageFlipInstance.turnToPage(cur); } catch (_) {}
        }
      }, 240);
    });

    // Share & Export actions
    els.hostSelect.addEventListener('change', function () {
      state.selectedBaseUrl = els.hostSelect.value;
      updateShareAndQR();
    });

    els.copyLinkBtn.addEventListener('click', async function () {
      const url = els.shareLinkInput.value;
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        showToast('📋 Đã sao chép link sách!');
      } catch (_) {
        els.shareLinkInput.select();
        document.execCommand('copy');
        showToast('📋 Đã sao chép link sách!');
      }
    });

    els.downloadQrBtn.addEventListener('click', function () {
      if (!state.currentBook) return;
      const pngUrl = window.FlipZExporter.exportQRCardPNG(getActiveBookUrl(), state.currentBook.title);
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = slugify(state.currentBook.title) + '-qr.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      showToast('🖼 Đã tải ảnh thẻ mã QR (.png)!');
    });

    els.exportHtmlBtn.addEventListener('click', async function () {
      if (!state.currentBook) return;
      await rebuildCurrentBookHtmlAndSync();
      downloadStandaloneHtml(state.currentBook);
    });
  }

  // Bootstrap
  async function init() {
    initTheme();
    bindEvents();
    await Promise.all([checkServerStatus(), loadPageFlipSource()]);
    await refreshLibrary();
  }

  init();
})();
