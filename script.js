/* ==========================================================================
   NOTGPT · script.js  (v1.0.0)
   Works with the supplied index.html and style.css. No build step.
   Libraries (loaded by index.html): marked, DOMPurify. Supabase loads only
   when SUPABASE_URL and SUPABASE_ANON_KEY below are filled in.
   ========================================================================== */
(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     1. Configuration
     ------------------------------------------------------------------------ */
  const body = document.body;
  const CONFIG = Object.freeze({
    version: '1.0.0',
    apiBase: (body.dataset.apiBase || 'https://notgpt-ind-api.premkashyap7678.workers.dev').replace(/\/+$/, ''),
    chatPath: body.dataset.apiChatPath || '/api/chat',
    timeoutMs: 60000,
    limits: { messages: 20, perMessage: 5000, total: 12000 }, // must match the Worker
    maxConversations: 200,
    maxMessagesPerConversation: 300,
    maxAttachments: 5,
    maxFileBytes: 10 * 1024 * 1024,
    fileExtensions: ['txt', 'md', 'csv', 'json', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'doc', 'docx'],
    // Real accounts: fill in your PUBLIC Supabase values (never the service-role key).
    supabase: {
      url: '',      // e.g. https://abcd1234.supabase.co
      anonKey: '',  // the public "anon" key
      table: 'conversations',
      library: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js'
    }
  });

  const KEYS = {
    conv: 'notgpt.v1.conversations',
    lib: 'notgpt.v1.library',
    set: 'notgpt.v1.settings',
    active: 'notgpt.v1.activeId',
    del: 'notgpt.v1.syncDeletes'
  };

  const DEFAULT_SETTINGS = {
    theme: 'dark', language: 'auto', enterToSend: true, sound: false, animations: true,
    fontSize: 'medium', compact: false, timestamps: true, streaming: true, autoScroll: true,
    sidebarCollapsed: false, sync: false
  };
  const LANGUAGES = { en: 'English', hi: 'Hindi', es: 'Spanish', fr: 'French', de: 'German' };

  /* ------------------------------------------------------------------------
     2. Helpers
     ------------------------------------------------------------------------ */
  const E = new Proxy({}, { get: (_, id) => (typeof id === 'string' ? document.getElementById(id) : undefined) }); // E.someId -> element or null
  const on = (el, type, fn, opts) => { if (el) el.addEventListener(type, fn, opts); };
  const cloneTpl = id => { const t = document.getElementById(id); return t ? t.content.firstElementChild.cloneNode(true) : null; };
  const uid = () => (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
  const isUuid = s => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = (v, max, fallback = '') => (typeof v === 'string' ? v.slice(0, max) : fallback);
  const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  const fmtTime = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const fmtDate = ts => new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtStamp = ts => (sameDay(ts, Date.now()) ? fmtTime(ts) : fmtDate(ts) + ', ' + fmtTime(ts));
  const fmtBytes = n => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isTouch = () => window.matchMedia('(pointer: coarse)').matches;
  const isDesktop = () => window.matchMedia('(min-width: 900px)').matches;

  function toast(msg, type = 'info', ms = 3600) {
    const region = E.toastRegion;
    if (!region) return;
    while (region.children.length >= 3) region.firstElementChild.remove();
    const t = document.createElement('div');
    t.className = 'toast' + (type === 'success' ? ' toast--success' : type === 'error' ? ' toast--error' : '');
    t.textContent = msg;
    region.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch (_) { /* fall through to legacy path */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
      document.body.appendChild(ta);
      ta.select(); ta.setSelectionRange(0, ta.value.length);
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) { return false; }
  }
  async function copyWithToast(text, label) {
    const ok = await copyText(text);
    toast(ok ? label + ' copied' : 'Could not copy. Select the text and copy it manually.', ok ? 'success' : 'error');
    return ok;
  }

  /* ------------------------------------------------------------------------
     3. Safe storage (guest mode)
     ------------------------------------------------------------------------ */
  const Store = (() => {
    let usable = true; const mem = {}; let warned = false;
    try { localStorage.setItem('__notgpt', '1'); localStorage.removeItem('__notgpt'); } catch (_) { usable = false; }
    const api = {
      persistent: usable,
      get(k) { try { return usable ? localStorage.getItem(k) : (k in mem ? mem[k] : null); } catch (_) { return null; } },
      set(k, v) { try { if (usable) localStorage.setItem(k, v); else mem[k] = v; return true; } catch (_) { return false; } },
      remove(k) { try { if (usable) localStorage.removeItem(k); else delete mem[k]; } catch (_) { /* ignore */ } },
      readJSON(k, fallback) {
        const raw = api.get(k);
        if (raw == null) return fallback;
        try { return JSON.parse(raw); } catch (_) { api.set(k + '.corrupt', raw); return fallback; } // keep the damaged copy
      },
      writeJSON(k, v) {
        const ok = api.set(k, JSON.stringify(v));
        if (!ok && !warned) {
          warned = true;
          toast(usable ? 'Storage is full, so recent changes are not saved. Export a backup and delete old chats.' : 'This browser blocks storage. Chats will be lost when you close the page.', 'error', 6000);
        }
        return ok;
      }
    };
    return api;
  })();

  /* ------------------------------------------------------------------------
     4. State and validation
     ------------------------------------------------------------------------ */
  const state = {
    conversations: [], library: [], settings: { ...DEFAULT_SETTINGS },
    activeId: null, draft: null, view: 'chat',
    attachments: [], user: null, conn: 'checking', connCheckedAt: 0
  };
  const pending = new Map(); // conversationId -> { requestId, controller, mode, timedOut }
  let typingEl = null;

  function sanitizeSettings(raw) {
    const s = { ...DEFAULT_SETTINGS };
    if (!isObj(raw)) return s;
    for (const k of Object.keys(DEFAULT_SETTINGS)) if (typeof raw[k] === typeof DEFAULT_SETTINGS[k]) s[k] = raw[k];
    if (!['dark', 'light', 'system'].includes(s.theme)) s.theme = 'dark';
    if (!['small', 'medium', 'large'].includes(s.fontSize)) s.fontSize = 'medium';
    if (s.language !== 'auto' && !LANGUAGES[s.language]) s.language = 'auto';
    return s;
  }

  function sanitizeConv(raw, { regenerateId = false } = {}) {
    if (!isObj(raw) || !Array.isArray(raw.messages)) return null;
    const now = Date.now();
    const messages = [];
    for (const m of raw.messages.slice(-CONFIG.maxMessagesPerConversation)) {
      if (!isObj(m) || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string') continue;
      const msg = { id: str(m.id, 64) || uid(), role: m.role, content: m.content.slice(0, 100000), ts: num(m.ts, now) };
      if (m.error === true) msg.error = true;
      if (typeof m.model === 'string' && m.model) msg.model = m.model.slice(0, 80);
      if (Array.isArray(m.files)) msg.files = m.files.filter(f => isObj(f) && typeof f.name === 'string').slice(0, 10).map(f => ({ name: f.name.slice(0, 120), size: num(f.size, 0) }));
      messages.push(msg);
    }
    const createdAt = num(raw.createdAt, now);
    return {
      id: regenerateId || !str(raw.id, 64) ? uid() : str(raw.id, 64),
      title: str(raw.title, 200).trim() || 'New chat',
      titleLocked: raw.titleLocked === true,
      createdAt, updatedAt: num(raw.updatedAt, createdAt), messages
    };
  }

  function sanitizeLibItem(raw) {
    if (!isObj(raw) || !['response', 'conversation', 'file'].includes(raw.type)) return null;
    return {
      id: str(raw.id, 64) || uid(), type: raw.type, title: str(raw.title, 200) || 'Untitled',
      content: str(raw.content, 100000), convId: str(raw.convId, 64), msgId: str(raw.msgId, 64),
      size: num(raw.size, 0), savedAt: num(raw.savedAt, Date.now())
    };
  }

  const getConv = id => state.conversations.find(c => c.id === id) || (state.draft && state.draft.id === id ? state.draft : null);
  const getActive = () => getConv(state.activeId);
  const makeConv = () => { const t = Date.now(); return { id: uid(), title: 'New chat', titleLocked: false, createdAt: t, updatedAt: t, messages: [] }; };

  const saveConvs = () => { Store.writeJSON(KEYS.conv, state.conversations); Cloud.schedule(); };
  const saveLibrary = () => Store.writeJSON(KEYS.lib, state.library);
  const saveSettings = () => Store.writeJSON(KEYS.set, state.settings);

  function makeTitle(text) {
    const t = text.replace(/```[\s\S]*?```/g, ' code ').replace(/[#>*_`~[\]]/g, '').replace(/\s+/g, ' ').trim();
    if (!t) return 'New chat';
    return t.length > 48 ? t.slice(0, 47).trimEnd() + '…' : t;
  }

  /* ------------------------------------------------------------------------
     5. Settings and theme
     ------------------------------------------------------------------------ */
  const effectiveTheme = () => (state.settings.theme === 'system' ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : state.settings.theme);

  function applySettings() {
    const s = state.settings, root = document.documentElement;
    root.dataset.theme = s.theme;
    root.dataset.animations = s.animations ? 'on' : 'off';
    root.dataset.fontSize = s.fontSize;
    root.dataset.compact = String(s.compact);
    root.dataset.timestamps = String(s.timestamps);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', effectiveTheme() === 'light' ? '#ffffff' : '#17181b');
    const light = effectiveTheme() === 'light';
    if (E.themeToggleIcon) E.themeToggleIcon.className = light ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
    if (E.themeToggleBtn) E.themeToggleBtn.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
    const radio = { dark: E.themeDark, light: E.themeLight, system: E.themeSystem }[s.theme];
    if (radio) radio.checked = true;
    if (E.prefLanguage) E.prefLanguage.value = s.language;
    if (E.prefFontSize) E.prefFontSize.value = s.fontSize;
    const toggles = { prefEnterToSend: 'enterToSend', prefSound: 'sound', prefAnimations: 'animations', prefCompact: 'compact', prefTimestamps: 'timestamps', prefStreaming: 'streaming', prefAutoScroll: 'autoScroll' };
    for (const id in toggles) if (E[id]) E[id].checked = !!s[toggles[id]];
    if (E.composerHintKeys) E.composerHintKeys.textContent = s.enterToSend ? 'Enter to send, Shift + Enter for a new line' : 'Ctrl + Enter to send, Enter for a new line';
  }

  function updateSetting(key, value, quiet) {
    state.settings[key] = value;
    saveSettings();
    applySettings();
    if (!quiet) toast('Settings saved', 'success', 1600);
  }

  /* ------------------------------------------------------------------------
     6. Views, sidebar, dialogs, menus
     ------------------------------------------------------------------------ */
  function setView(view) {
    state.view = view;
    const map = { chat: E.viewChat, explore: E.viewExplore, library: E.viewLibrary };
    for (const k in map) if (map[k]) map[k].hidden = k !== view;
    [['chat', E.navChat], ['explore', E.navExplore], ['library', E.navLibrary]].forEach(([k, btn]) => {
      if (!btn) return;
      btn.classList.toggle('is-active', k === view);
      if (k === view) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    });
    const wrap = E.chatMenuBtn && E.chatMenuBtn.closest('.menu-wrap');
    if (wrap) wrap.hidden = view !== 'chat';
    closeMenus();
    updateTopTitle();
    if (view === 'explore') renderExplore();
    if (view === 'library') renderLibrary();
    if (view === 'chat') scrollToBottom(false);
  }

  function updateTopTitle() {
    if (!E.currentChatTitle) return;
    const conv = getActive();
    E.currentChatTitle.textContent = state.view === 'explore' ? 'Explore' : state.view === 'library' ? 'Library' : (conv ? conv.title : 'New chat');
  }

  // Sidebar: desktop collapses via .app.is-sidebar-collapsed, mobile opens a drawer via .sidebar.is-open
  function sidebarIsOpen() { return isDesktop() ? !(E.app && E.app.classList.contains('is-sidebar-collapsed')) : !!(E.sidebar && E.sidebar.classList.contains('is-open')); }
  function syncSidebarAria() { if (E.sidebarToggle) E.sidebarToggle.setAttribute('aria-expanded', String(sidebarIsOpen())); }
  function openSidebar() {
    if (isDesktop()) {
      E.app && E.app.classList.remove('is-sidebar-collapsed');
      state.settings.sidebarCollapsed = false; saveSettings();
    } else {
      E.sidebar && E.sidebar.classList.add('is-open');
      if (E.sidebarOverlay) E.sidebarOverlay.hidden = false;
      if (E.main && 'inert' in E.main) E.main.inert = true;
      const first = E.newChatBtn; first && first.focus({ preventScroll: true });
    }
    syncSidebarAria();
  }
  function closeSidebar({ restoreFocus = true } = {}) {
    if (isDesktop()) {
      E.app && E.app.classList.add('is-sidebar-collapsed');
      state.settings.sidebarCollapsed = true; saveSettings();
    } else {
      E.sidebar && E.sidebar.classList.remove('is-open');
      if (E.sidebarOverlay) E.sidebarOverlay.hidden = true;
      if (E.main && 'inert' in E.main) E.main.inert = false;
      if (restoreFocus && E.sidebarToggle) E.sidebarToggle.focus({ preventScroll: true });
    }
    syncSidebarAria();
  }
  const closeSidebarIfMobile = () => { if (!isDesktop() && sidebarIsOpen()) closeSidebar({ restoreFocus: false }); };
  function normalizeSidebarForViewport() {
    if (isDesktop()) {
      E.sidebar && E.sidebar.classList.remove('is-open');
      if (E.sidebarOverlay) E.sidebarOverlay.hidden = true;
      if (E.main && 'inert' in E.main) E.main.inert = false;
      E.app && E.app.classList.toggle('is-sidebar-collapsed', !!state.settings.sidebarCollapsed);
    } else {
      E.app && E.app.classList.remove('is-sidebar-collapsed');
    }
    syncSidebarAria();
  }

  // Dialogs
  function openDialog(d) {
    if (!d) return;
    closeMenus();
    d._opener = document.activeElement;
    if (typeof d.showModal === 'function') { if (!d.open) d.showModal(); } else d.setAttribute('open', '');
  }
  function closeDialog(d) {
    if (!d) return;
    if (typeof d.close === 'function') { if (d.open) d.close(); } else d.removeAttribute('open');
  }
  const anyDialogOpen = () => !!document.querySelector('dialog[open]');

  function confirmAction({ title, text, okLabel = 'Delete', danger = true }) {
    return new Promise(resolve => {
      const d = E.confirmDialog;
      if (!d) { resolve(window.confirm(text || title)); return; }
      E.confirmTitle.textContent = title;
      E.confirmText.textContent = text || '';
      E.confirmOkBtn.textContent = okLabel;
      E.confirmOkBtn.className = 'btn ' + (danger ? 'btn--danger' : 'btn--primary');
      E.confirmIcon.hidden = !danger;
      let result = false;
      const onSubmit = () => { result = true; };
      const onClose = () => { E.confirmForm.removeEventListener('submit', onSubmit); d.removeEventListener('close', onClose); resolve(result); };
      E.confirmForm.addEventListener('submit', onSubmit);
      d.addEventListener('close', onClose);
      openDialog(d);
      E.confirmCancelBtn.focus();
    });
  }

  function promptRename(current) {
    return new Promise(resolve => {
      const d = E.renameDialog;
      if (!d) { resolve(window.prompt('Rename chat', current)); return; }
      E.renameInput.value = current; E.renameError.hidden = true;
      let result = null;
      const onSubmit = e => {
        const v = E.renameInput.value.replace(/\s+/g, ' ').trim();
        if (!v) { e.preventDefault(); E.renameError.hidden = false; E.renameInput.focus(); return; }
        result = v.slice(0, 80);
      };
      const onClose = () => { E.renameForm.removeEventListener('submit', onSubmit); d.removeEventListener('close', onClose); resolve(result); };
      E.renameForm.addEventListener('submit', onSubmit);
      d.addEventListener('close', onClose);
      openDialog(d);
      E.renameInput.focus(); E.renameInput.select();
    });
  }

  // Menus
  function placeMenu(menu) {
    menu.classList.remove('menu--up');
    let r = menu.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 8) {
      menu.classList.add('menu--up');
      r = menu.getBoundingClientRect();
      if (r.top < 8) menu.classList.remove('menu--up');
    }
  }
  function closeMenus() {
    document.querySelectorAll('.menu:not([hidden])').forEach(m => { m.hidden = true; });
    document.querySelectorAll('[aria-haspopup="menu"][aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
  }
  function toggleMenu(btn, menu) {
    if (!btn || !menu) return;
    const willOpen = menu.hidden;
    closeMenus();
    if (willOpen) { menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); placeMenu(menu); }
  }

  /* ------------------------------------------------------------------------
     7. API client
     ------------------------------------------------------------------------ */
  class ApiError extends Error { constructor(kind, message) { super(message); this.kind = kind; } }

  function buildPayload(messages) {
    const L = CONFIG.limits;
    let list = messages.filter(m => !m.error && (m.role === 'user' || m.role === 'assistant') && m.content.trim())
      .map(m => ({ role: m.role, content: m.content.trim().slice(0, L.perMessage) }));
    if (!list.length || list[list.length - 1].role !== 'user') return null;
    const lang = LANGUAGES[state.settings.language];
    if (lang) {
      const note = '\n\n(Please reply in ' + lang + '.)';
      const last = list[list.length - 1];
      last.content = last.content.slice(0, L.perMessage - note.length) + note;
    }
    list = list.slice(-L.messages);
    const total = () => list.reduce((n, m) => n + m.content.length, 0);
    while (list.length > 1 && total() > L.total) list.shift();
    while (list.length > 1 && list[0].role !== 'user') list.shift();
    return list;
  }

  async function callChat(messages, signal) {
    let res;
    try {
      res = await fetch(CONFIG.apiBase + CONFIG.chatPath, {
        method: 'POST', cache: 'no-store', signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ messages })
      });
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      throw new ApiError('network', "Can't reach NOTGPT. Check your connection and try again.");
    }
    let text = '';
    try { text = await res.text(); } catch (e) { if (e && e.name === 'AbortError') throw e; }
    let data = null, badJson = false;
    try { data = text ? JSON.parse(text) : null; } catch (_) { badJson = true; }
    if (!res.ok) {
      const detail = data && typeof data.error === 'string' ? data.error : data && typeof data.message === 'string' ? data.message : '';
      if (res.status === 429) throw new ApiError('http', 'Too many requests. Wait a moment and try again.');
      if (res.status === 413) throw new ApiError('http', 'That conversation is too long for NOTGPT. Start a new chat.');
      if (res.status >= 500) throw new ApiError('http', "NOTGPT's server had a problem. Try again shortly.");
      throw new ApiError('http', detail ? 'NOTGPT could not accept this request: ' + detail.slice(0, 160) : 'NOTGPT could not accept this request (error ' + res.status + ').');
    }
    if (badJson || !isObj(data)) throw new ApiError('invalid', 'NOTGPT replied in an unexpected format. Try again.');
    if (typeof data.reply !== 'string') throw new ApiError('invalid', 'The reply was missing from the response. Try again.');
    const reply = data.reply.trim();
    if (!reply) throw new ApiError('empty', 'NOTGPT returned an empty reply. Try again.');
    return { reply, model: typeof data.model === 'string' ? data.model.slice(0, 80) : '' };
  }

  /* Connection indicator: a no-cors probe only tells us the Worker is reachable. */
  function setConn(kind, label) {
    state.conn = kind; state.connCheckedAt = Date.now();
    const el = E.connectionStatus;
    if (el) { el.classList.remove('status--checking', 'status--online', 'status--offline'); el.classList.add('status--' + kind); }
    if (E.connectionStatusText) E.connectionStatusText.textContent = label || { checking: 'Connecting', online: 'Online', offline: 'Offline' }[kind];
  }
  async function probeConnection() {
    if (!navigator.onLine) { setConn('offline'); return; }
    setConn('checking');
    const c = new AbortController(), t = setTimeout(() => c.abort(), 8000);
    try { await fetch(CONFIG.apiBase + '/', { method: 'GET', mode: 'no-cors', cache: 'no-store', signal: c.signal }); setConn('online'); }
    catch (_) { setConn('offline', navigator.onLine ? 'Unreachable' : 'Offline'); }
    finally { clearTimeout(t); }
  }

  /* ------------------------------------------------------------------------
     8. Markdown rendering (marked + DOMPurify, with a text-only fallback)
     ------------------------------------------------------------------------ */
  let purifyReady = false;
  function setupPurify() {
    if (purifyReady || !window.DOMPurify) return;
    purifyReady = true;
    DOMPurify.addHook('afterSanitizeAttributes', node => {
      if (node.tagName === 'A') { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer nofollow'); }
    });
  }

  function buildCodeBlock(lang, code) {
    const fig = cloneTpl('tplCodeBlock');
    fig.querySelector('.code-block__lang').textContent = lang || 'text';
    fig.querySelector('.code-block__code').textContent = code.replace(/\n$/, '');
    return fig;
  }

  function renderMarkdown(target, text) {
    if (!target) return;
    if (window.marked && window.DOMPurify) {
      setupPurify();
      let html;
      try { html = marked.parse(text, { gfm: true, breaks: false, async: false }); } catch (_) { html = null; }
      if (html !== null) {
        const clean = DOMPurify.sanitize(html, {
          USE_PROFILES: { html: true },
          FORBID_TAGS: ['style', 'img', 'picture', 'source', 'form', 'input', 'button', 'textarea', 'select', 'option', 'iframe', 'object', 'embed', 'audio', 'video', 'link', 'meta', 'base'],
          FORBID_ATTR: ['style', 'srcset'],
          ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i
        });
        const tpl = document.createElement('template');
        tpl.innerHTML = clean; // sanitized above; never raw user or AI HTML
        tpl.content.querySelectorAll('pre').forEach(pre => {
          const code = pre.querySelector('code');
          const m = code && /language-([\w#+.-]+)/.exec(code.className || '');
          pre.replaceWith(buildCodeBlock(m ? m[1] : '', (code || pre).textContent));
        });
        target.replaceChildren(tpl.content);
        return;
      }
    }
    renderPlain(target, text);
  }

  // Fallback when the libraries could not load: text nodes only, fenced code supported
  function renderPlain(target, text) {
    const frag = document.createDocumentFragment();
    const parts = text.split(/```/);
    parts.forEach((part, i) => {
      if (i % 2 === 1) {
        const nl = part.indexOf('\n');
        const lang = nl > -1 ? part.slice(0, nl).trim() : '';
        frag.appendChild(buildCodeBlock(/^[\w#+.-]+$/.test(lang) ? lang : '', nl > -1 ? part.slice(nl + 1) : part));
      } else {
        part.split(/\n{2,}/).forEach(p => { if (p.trim()) { const el = document.createElement('p'); el.textContent = p.trim(); frag.appendChild(el); } });
      }
    });
    target.replaceChildren(frag);
  }

  /* ------------------------------------------------------------------------
     9. Chat rendering
     ------------------------------------------------------------------------ */
  const nearBottom = () => { const s = E.chatScroll; return !s || s.scrollHeight - s.scrollTop - s.clientHeight < 160; };
  function scrollToBottom(smooth) {
    const s = E.chatScroll; if (!s) return;
    s.scrollTo({ top: s.scrollHeight, behavior: smooth && state.settings.animations && !reducedMotion() ? 'smooth' : 'auto' });
  }

  function buildMessageEl(m) {
    let node;
    if (m.error) {
      node = cloneTpl('tplErrorMessage');
      node.querySelector('.message__error-text').textContent = m.content;
    } else if (m.role === 'user') {
      node = cloneTpl('tplUserMessage');
      node.querySelector('.message__content').textContent = m.content;
      const ul = node.querySelector('.message__files');
      if (ul && m.files && m.files.length) {
        m.files.forEach(f => { const li = document.createElement('li'); li.textContent = f.name + ' (' + fmtBytes(f.size) + ')'; li.title = 'Kept on this device. Not sent to NOTGPT.'; ul.appendChild(li); });
        ul.hidden = false;
      }
    } else {
      node = cloneTpl('tplAiMessage');
      renderMarkdown(node.querySelector('.message__content'), m.content);
    }
    node.dataset.id = m.id;
    const time = node.querySelector('.message__time');
    if (time) { time.textContent = fmtStamp(m.ts); time.dateTime = new Date(m.ts).toISOString(); }
    return node;
  }

  function refreshMessageButtons() {
    const conv = getActive(); if (!conv || !E.messageList) return;
    const last = conv.messages[conv.messages.length - 1];
    E.messageList.querySelectorAll('.message').forEach(el => {
      const isLast = last && el.dataset.id === last.id;
      const regen = el.querySelector('.message__regenerate'); if (regen) regen.hidden = !(isLast && !last.error && last.role === 'assistant');
      const retry = el.querySelector('.message__retry'); if (retry) retry.hidden = !(isLast && last.error);
    });
  }

  function showTyping() {
    hideTyping();
    if (!E.messageList) return;
    typingEl = cloneTpl('tplTyping');
    E.messageList.appendChild(typingEl);
    if (E.welcomeScreen) E.welcomeScreen.hidden = true;
    E.messageList.hidden = false;
    scrollToBottom(true);
  }
  function hideTyping() { if (typingEl) typingEl.remove(); typingEl = null; }

  function renderChat() {
    const conv = getActive();
    const has = !!(conv && conv.messages.length);
    if (E.welcomeScreen) E.welcomeScreen.hidden = has;
    if (E.messageList) {
      E.messageList.hidden = !has;
      E.messageList.replaceChildren();
      typingEl = null;
      if (has) {
        const frag = document.createDocumentFragment();
        conv.messages.forEach(m => frag.appendChild(buildMessageEl(m)));
        E.messageList.appendChild(frag);
      }
    }
    refreshMessageButtons();
    if (conv && pending.has(conv.id)) showTyping();
    updateTopTitle();
    updateComposer();
    scrollToBottom(false);
  }

  function appendMessage(m, { stream = false } = {}) {
    if (!E.messageList) return;
    hideTyping();
    E.welcomeScreen && (E.welcomeScreen.hidden = true);
    E.messageList.hidden = false;
    const node = buildMessageEl(m);
    E.messageList.appendChild(node);
    refreshMessageButtons();
    if (stream) streamInto(node.querySelector('.message__content'), m.content);
    scrollToBottom(true);
  }

  function streamInto(target, text) {
    const animate = state.settings.streaming && state.settings.animations && !reducedMotion() && target;
    if (!animate) return;
    const total = text.length, duration = Math.min(2600, Math.max(500, total * 5)), start = performance.now();
    let last = 0;
    renderMarkdown(target, '');
    const step = now => {
      if (!target.isConnected) return; // user switched chats; the full reply is already stored
      const p = Math.min(1, (now - start) / duration);
      if (p >= 1) { renderMarkdown(target, text); if (state.settings.autoScroll && nearBottom()) scrollToBottom(false); return; }
      if (now - last > 70) {
        last = now;
        renderMarkdown(target, text.slice(0, Math.floor(total * p)));
        if (state.settings.autoScroll && nearBottom()) scrollToBottom(false);
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function playTone() {
    if (!state.settings.sound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return;
      const ctx = new Ctx(), o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = 660; g.gain.value = 0.05;
      o.connect(g); g.connect(ctx.destination); o.start();
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18); o.stop(ctx.currentTime + 0.2);
      o.onended = () => ctx.close();
    } catch (_) { /* sound is optional */ }
  }

  /* ------------------------------------------------------------------------
     10. Sending, retrying, regenerating (isolated per conversation)
     ------------------------------------------------------------------------ */
  function errorText(err) {
    if (err instanceof ApiError) return err.message;
    return 'Something went wrong while contacting NOTGPT. Try again.';
  }

  async function requestReply(convId, mode, targetId) {
    const conv = getConv(convId);
    if (!conv || pending.has(convId)) return;
    let source = conv.messages;
    if (mode === 'regen') {
      const idx = conv.messages.findIndex(m => m.id === targetId);
      if (idx < 1) return;
      source = conv.messages.slice(0, idx);
    }
    const payload = buildPayload(source);
    if (!payload) { toast('There is no message to send.', 'error'); return; }

    const controller = new AbortController();
    const job = { requestId: uid(), controller, mode, timedOut: false };
    pending.set(convId, job);
    const timer = setTimeout(() => { job.timedOut = true; controller.abort(); }, CONFIG.timeoutMs);
    updateComposer();
    if (state.activeId === convId && state.view === 'chat') showTyping();

    let result = null, failure = null, ignored = false;
    try {
      result = await callChat(payload, controller.signal);
      setConn('online');
    } catch (err) {
      if (err && err.name === 'AbortError') {
        if (job.timedOut) failure = 'NOTGPT took too long to reply. Try again.'; else ignored = true;
      } else {
        failure = errorText(err);
        if (err instanceof ApiError && err.kind === 'network') setConn('offline', navigator.onLine ? 'Unreachable' : 'Offline');
      }
    } finally {
      clearTimeout(timer);
      if (pending.get(convId) === job) pending.delete(convId);
    }

    const live = getConv(convId);
    const isActive = state.activeId === convId;
    if (isActive) hideTyping();
    updateComposer();
    if (ignored || !live) { if (isActive && live) renderChat(); return; }

    if (failure) {
      if (mode === 'regen') {
        toast(failure + ' Your previous response was kept.', 'error', 5000);
      } else {
        const em = { id: uid(), role: 'assistant', content: failure, ts: Date.now(), error: true };
        addMessage(live, em);
        if (isActive && state.view === 'chat') appendMessage(em);
      }
      return;
    }

    if (mode === 'regen') {
      const m = live.messages.find(x => x.id === targetId);
      if (!m) return;
      m.content = result.reply; m.ts = Date.now(); m.model = result.model || m.model;
      live.updatedAt = Date.now();
      saveConvs(); renderHistory();
      if (isActive && state.view === 'chat') { renderChat(); const el = E.messageList && E.messageList.querySelector('[data-id="' + targetId + '"] .message__content'); if (el) streamInto(el, m.content); }
    } else {
      const am = { id: uid(), role: 'assistant', content: result.reply, ts: Date.now(), model: result.model };
      addMessage(live, am);
      if (isActive && state.view === 'chat') appendMessage(am, { stream: true });
      else toast('NOTGPT replied in "' + live.title + '".', 'info', 3000);
    }
    playTone();
  }

  function addMessage(conv, msg) {
    if (state.draft && state.draft.id === conv.id) {
      state.conversations.unshift(conv); state.draft = null;
      if (state.conversations.length > CONFIG.maxConversations) {
        const drop = state.conversations.filter(c => c.id !== conv.id && !pending.has(c.id)).slice(-1)[0];
        if (drop) { state.conversations = state.conversations.filter(c => c !== drop); toast('Oldest chat "' + drop.title + '" was removed (limit ' + CONFIG.maxConversations + ' chats).', 'info', 5000); }
      }
    }
    conv.messages.push(msg);
    if (conv.messages.length > CONFIG.maxMessagesPerConversation) conv.messages.splice(0, conv.messages.length - CONFIG.maxMessagesPerConversation);
    conv.updatedAt = msg.ts;
    if (msg.role === 'user' && !msg.error && !conv.titleLocked && conv.messages.filter(m => m.role === 'user').length === 1) conv.title = makeTitle(msg.content);
    state.conversations.sort((a, b) => b.updatedAt - a.updatedAt);
    Store.set(KEYS.active, conv.id);
    saveConvs(); renderHistory(); updateTopTitle();
  }

  function sendMessage(rawText) {
    const text = String(rawText == null ? '' : rawText).replace(/\r\n?/g, '\n').trim();
    if (!text) return false;
    if (text.length > CONFIG.limits.perMessage) { toast('Messages can be up to ' + CONFIG.limits.perMessage + ' characters.', 'error'); return false; }
    const conv = getActive() || (state.draft = makeConv(), state.activeId = state.draft.id, state.draft);
    if (pending.has(conv.id)) return false;
    if (!navigator.onLine) { setConn('offline'); toast("You're offline. Your message was not sent.", 'error'); return false; }

    const files = state.attachments.map(a => ({ name: a.name, size: a.size }));
    const um = { id: uid(), role: 'user', content: text, ts: Date.now() };
    if (files.length) um.files = files;
    addMessage(conv, um);
    if (state.view !== 'chat') setView('chat');
    appendMessage(um);
    if (files.length) {
      files.forEach(f => state.library.unshift({ id: uid(), type: 'file', title: f.name, content: '', convId: conv.id, msgId: um.id, size: f.size, savedAt: Date.now() }));
      saveLibrary(); state.attachments = []; renderAttachments();
    }
    if (E.messageInput) { E.messageInput.value = ''; autoResize(); }
    updateComposer();
    requestReply(conv.id, 'send');
    return true;
  }

  /* ------------------------------------------------------------------------
     11. Composer and attachments
     ------------------------------------------------------------------------ */
  function autoResize() {
    const t = E.messageInput; if (!t) return;
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, 200) + 'px';
  }

  function updateComposer() {
    const conv = getActive(), busy = !!(conv && pending.has(conv.id));
    const text = E.messageInput ? E.messageInput.value : '';
    if (E.sendBtn) { E.sendBtn.disabled = busy || !text.trim(); E.sendBtn.setAttribute('aria-label', busy ? 'Waiting for reply' : 'Send message'); }
    if (E.sendIcon) E.sendIcon.hidden = busy;
    if (E.sendSpinner) E.sendSpinner.hidden = !busy;
    if (E.composerForm) E.composerForm.setAttribute('aria-busy', String(busy));
    if (E.charCounter) {
      const n = text.length, max = CONFIG.limits.perMessage;
      E.charCounter.textContent = n > max * 0.7 ? n + ' / ' + max : '';
    }
  }

  function renderAttachments() {
    const list = E.attachmentList; if (!list) return;
    list.replaceChildren();
    state.attachments.forEach(a => {
      const li = cloneTpl('tplAttachment'); li.dataset.id = a.id;
      li.querySelector('.attachment__name').textContent = a.name;
      li.querySelector('.attachment__size').textContent = fmtBytes(a.size);
      list.appendChild(li);
    });
    list.hidden = !state.attachments.length;
  }

  function addFiles(fileList) {
    const rejected = []; let added = 0;
    Array.from(fileList || []).forEach(f => {
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      if (state.attachments.length >= CONFIG.maxAttachments) { rejected.push(f.name + ': limit of ' + CONFIG.maxAttachments + ' files'); return; }
      if (!CONFIG.fileExtensions.includes(ext) || f.name.indexOf('.') < 0) { rejected.push(f.name + ': unsupported type'); return; }
      if (f.size === 0) { rejected.push(f.name + ': file is empty'); return; }
      if (f.size > CONFIG.maxFileBytes) { rejected.push(f.name + ': larger than ' + fmtBytes(CONFIG.maxFileBytes)); return; }
      if (state.attachments.some(a => a.name === f.name && a.size === f.size)) { rejected.push(f.name + ': already attached'); return; }
      state.attachments.push({ id: uid(), name: f.name.slice(0, 120), size: f.size }); added++;
    });
    renderAttachments();
    if (rejected.length) toast('Not attached: ' + rejected.slice(0, 2).join('; ') + (rejected.length > 2 ? ' and ' + (rejected.length - 2) + ' more' : ''), 'error', 5500);
    if (added) toast('Attached. NOTGPT cannot read files yet, so only your text is sent.', 'info', 5000);
    if (E.fileInput) E.fileInput.value = '';
  }

  /* ------------------------------------------------------------------------
     12. Conversations: new, open, rename, clear, delete, history list
     ------------------------------------------------------------------------ */
  function newChat() {
    const cur = getActive();
    if (!(cur && !cur.messages.length)) { state.draft = makeConv(); state.activeId = state.draft.id; }
    Store.set(KEYS.active, state.activeId);
    state.attachments = []; renderAttachments();
    if (E.messageInput) { E.messageInput.value = ''; autoResize(); }
    setView('chat'); renderChat(); renderHistory(); closeSidebarIfMobile();
    if (!isTouch() && E.messageInput) E.messageInput.focus();
  }

  function openConversation(id, msgId) {
    const conv = getConv(id); if (!conv) return false;
    state.activeId = id; Store.set(KEYS.active, id);
    setView('chat'); renderChat(); renderHistory(); closeSidebarIfMobile();
    if (msgId && E.messageList) {
      const el = E.messageList.querySelector('[data-id="' + CSS.escape(msgId) + '"]');
      if (el) el.scrollIntoView({ block: 'center' });
    }
    return true;
  }

  async function renameConversation(id) {
    const conv = state.conversations.find(c => c.id === id);
    if (!conv) { toast('Send a message first, then you can rename this chat.', 'info'); return; }
    const name = await promptRename(conv.title);
    if (!name) return;
    conv.title = name; conv.titleLocked = true; conv.updatedAt = Date.now();
    state.conversations.sort((a, b) => b.updatedAt - a.updatedAt);
    saveConvs(); renderHistory(); updateTopTitle();
    toast('Chat renamed', 'success');
  }

  function abortPending(id) { const j = pending.get(id); if (j) { j.controller.abort(); pending.delete(id); } }

  async function clearConversation(id) {
    const conv = state.conversations.find(c => c.id === id);
    if (!conv || !conv.messages.length) { toast('This conversation is already empty.', 'info'); return; }
    if (!await confirmAction({ title: 'Clear this conversation?', text: 'All messages in "' + conv.title + '" will be removed. The chat stays in your history.', okLabel: 'Clear' })) return;
    abortPending(id);
    conv.messages = []; conv.updatedAt = Date.now();
    saveConvs(); renderHistory(); if (state.activeId === id) renderChat();
    toast('Conversation cleared', 'success');
  }

  async function deleteConversation(id) {
    const conv = state.conversations.find(c => c.id === id);
    if (!conv) { newChat(); return; }
    if (!await confirmAction({ title: 'Delete this chat?', text: '"' + conv.title + '" will be deleted permanently. This cannot be undone.' })) return;
    abortPending(id);
    state.conversations = state.conversations.filter(c => c.id !== id);
    Cloud.queueDelete([id]);
    saveConvs();
    if (state.activeId === id) { state.draft = makeConv(); state.activeId = state.draft.id; Store.set(KEYS.active, state.activeId); renderChat(); }
    renderHistory();
    toast('Chat deleted', 'success');
  }

  function renderHistory() {
    const list = E.chatHistoryList; if (!list) return;
    const q = (E.historySearch ? E.historySearch.value : '').trim().toLowerCase();
    const items = q ? state.conversations.filter(c => c.title.toLowerCase().includes(q) || c.messages.some(m => m.content.toLowerCase().includes(q))) : state.conversations;
    const frag = document.createDocumentFragment();
    items.forEach(c => {
      const li = cloneTpl('tplHistoryItem'); li.dataset.id = c.id;
      const t = li.querySelector('.history-item__title'); t.textContent = c.title;
      li.querySelector('.history-item__open').title = c.title;
      if (c.id === state.activeId) { li.classList.add('is-active'); li.querySelector('.history-item__open').setAttribute('aria-current', 'true'); }
      frag.appendChild(li);
    });
    list.replaceChildren(frag);
    if (E.historyEmpty) {
      E.historyEmpty.hidden = items.length > 0;
      E.historyEmpty.textContent = q ? 'No chats match your search.' : 'Your conversations will appear here.';
    }
  }

  /* ------------------------------------------------------------------------
     13. Explore (prompt templates)
     ------------------------------------------------------------------------ */
  const explore = { category: 'all', query: '' };
  function renderExplore() {
    const items = E.exploreGrid ? E.exploreGrid.querySelectorAll('.explore-item') : [];
    const q = explore.query.trim().toLowerCase();
    let shown = 0;
    items.forEach(li => {
      const hay = (li.textContent + ' ' + (li.dataset.keywords || '')).toLowerCase();
      const ok = (explore.category === 'all' || li.dataset.category === explore.category) && (!q || hay.includes(q));
      li.hidden = !ok; if (ok) shown++;
    });
    if (E.exploreGrid) E.exploreGrid.hidden = shown === 0;
    if (E.exploreEmpty) E.exploreEmpty.hidden = shown !== 0;
    if (E.exploreCount) E.exploreCount.textContent = shown ? shown + (shown === 1 ? ' template' : ' templates') : '';
    document.querySelectorAll('#exploreCategories .chip').forEach(ch => {
      const on_ = ch.dataset.category === explore.category;
      ch.classList.toggle('is-active', on_); ch.setAttribute('aria-pressed', String(on_));
    });
  }

  function startPrompt(prompt) {
    if (!prompt) return;
    newChat();
    if (!sendMessage(prompt) && E.messageInput) { E.messageInput.value = prompt; autoResize(); updateComposer(); } // keep the prompt if sending failed
  }

  /* ------------------------------------------------------------------------
     14. Library
     ------------------------------------------------------------------------ */
  const library = { filter: 'all', query: '' };

  function saveToLibrary(item) {
    const dupe = state.library.find(x => x.type === item.type && ((item.msgId && x.msgId === item.msgId && x.convId === item.convId) || (item.type === 'conversation' && x.convId === item.convId)));
    if (dupe) { toast('Already in your Library', 'info'); return false; }
    state.library.unshift({ id: uid(), savedAt: Date.now(), size: 0, content: '', convId: '', msgId: '', ...item });
    saveLibrary(); toast('Saved to Library', 'success');
    if (state.view === 'library') renderLibrary();
    return true;
  }

  function renderLibrary() {
    const list = E.libraryList; if (!list) return;
    const q = library.query.trim().toLowerCase();
    const items = state.library.filter(x => (library.filter === 'all' || x.type === library.filter) && (!q || (x.title + ' ' + x.content).toLowerCase().includes(q)));
    const icons = { response: 'fa-regular fa-comment-dots', conversation: 'fa-regular fa-message', file: 'fa-regular fa-file' };
    const labels = { response: 'Response', conversation: 'Conversation', file: 'File' };
    const frag = document.createDocumentFragment();
    items.forEach(x => {
      const li = cloneTpl('tplLibraryItem'); li.dataset.id = x.id; li.dataset.type = x.type;
      li.querySelector('.library-item__icon i').className = icons[x.type];
      li.querySelector('.library-item__title').textContent = x.title;
      const prev = li.querySelector('.library-item__preview');
      prev.textContent = x.type === 'file' ? fmtBytes(x.size) + ' · kept on this device, not sent to NOTGPT' : x.content.replace(/\s+/g, ' ').slice(0, 200);
      li.querySelector('.library-item__type').textContent = labels[x.type];
      li.querySelector('.library-item__date').textContent = 'Saved ' + fmtDate(x.savedAt);
      const open = li.querySelector('.library-item__open');
      if (x.type === 'file') open.hidden = true;
      else open.textContent = getConv(x.convId) ? 'Open chat' : 'Copy text';
      frag.appendChild(li);
    });
    list.replaceChildren(frag);
    list.hidden = !items.length;
    const none = !state.library.length;
    if (E.libraryEmpty) E.libraryEmpty.hidden = items.length > 0;
    if (E.libraryEmptyTitle) E.libraryEmptyTitle.textContent = none ? 'Your library is empty' : 'No matching items';
    if (E.libraryEmptyText) E.libraryEmptyText.textContent = none ? 'Save a response from any chat, or attach a file to a message, and it will show up here.' : 'Try a different search or filter.';
    if (E.libraryStartChatBtn) E.libraryStartChatBtn.hidden = !none;
    document.querySelectorAll('#libraryTabs .tab').forEach(t => {
      const a = t.dataset.filter === library.filter; t.classList.toggle('is-active', a); t.setAttribute('aria-pressed', String(a));
    });
  }

  /* ------------------------------------------------------------------------
     15. Export, import, clear, reset
     ------------------------------------------------------------------------ */
  function exportBackup() {
    const data = { app: 'NOTGPT', version: CONFIG.version, exportedAt: new Date().toISOString(), conversations: state.conversations, library: state.library, settings: state.settings };
    try {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'notgpt-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Backup exported', 'success');
    } catch (_) { toast('Could not create the backup file in this browser.', 'error'); }
  }

  async function importBackup(file) {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { toast('That file is too large to be a NOTGPT backup.', 'error'); return; }
    let data;
    try { data = JSON.parse(await file.text()); } catch (_) { toast('Import failed: the file is not valid JSON.', 'error'); return; }
    if (!isObj(data) || data.app !== 'NOTGPT' || !Array.isArray(data.conversations)) { toast('Import failed: this is not a NOTGPT backup.', 'error'); return; }
    const incoming = data.conversations.map(c => sanitizeConv(c, { regenerateId: !isUuid(c && c.id) })).filter(Boolean);
    const libIn = (Array.isArray(data.library) ? data.library : []).map(sanitizeLibItem).filter(Boolean);
    if (!incoming.length && !libIn.length) { toast('Import failed: no valid conversations found.', 'error'); return; }
    if (state.conversations.length && !await confirmAction({ title: 'Import this backup?', text: 'Adds ' + incoming.length + ' conversation(s) and ' + libIn.length + ' Library item(s). Your existing chats are kept.', okLabel: 'Import', danger: false })) return;
    let added = 0, skipped = 0;
    incoming.forEach(c => {
      const local = state.conversations.find(x => x.id === c.id);
      if (local) {
        if (local.updatedAt === c.updatedAt && local.messages.length === c.messages.length) { skipped++; return; }
        c.id = uid(); c.title = (c.title + ' (imported)').slice(0, 200);
      }
      state.conversations.push(c); added++;
    });
    libIn.forEach(x => { if (state.library.some(y => y.id === x.id)) { skipped++; } else state.library.push(x); });
    state.conversations.sort((a, b) => b.updatedAt - a.updatedAt);
    saveConvs(); saveLibrary(); renderHistory(); renderLibrary();
    toast('Backup imported: ' + added + ' added' + (skipped ? ', ' + skipped + ' skipped' : ''), 'success');
  }

  async function clearAllConversations() {
    if (!await confirmAction({ title: 'Clear all conversations?', text: 'Every chat on this device will be deleted. Export a backup first if you may need them.', okLabel: 'Clear chats' })) return;
    state.conversations.forEach(c => abortPending(c.id));
    Cloud.queueDelete(state.conversations.map(c => c.id));
    state.conversations = []; state.draft = makeConv(); state.activeId = state.draft.id;
    saveConvs(); Store.set(KEYS.active, state.activeId);
    renderHistory(); renderChat();
    toast('All conversations cleared', 'success');
  }

  async function clearLibrary() {
    if (!await confirmAction({ title: 'Clear your Library?', text: 'All saved responses, conversations and file entries will be removed. Your chats are not affected.', okLabel: 'Clear Library' })) return;
    state.library = []; saveLibrary(); renderLibrary(); toast('Library cleared', 'success');
  }

  async function clearLocalData() {
    if (!await confirmAction({ title: 'Clear all local data?', text: 'Removes chats, Library items and settings from this browser. You will stay signed in if you are. This cannot be undone.', okLabel: 'Clear data' })) return;
    state.conversations.forEach(c => abortPending(c.id));
    Object.values(KEYS).forEach(k => { Store.remove(k); Store.remove(k + '.corrupt'); });
    state.conversations = []; state.library = []; state.settings = { ...DEFAULT_SETTINGS }; state.attachments = [];
    state.draft = makeConv(); state.activeId = state.draft.id;
    applySettings(); normalizeSidebarForViewport(); renderAttachments(); renderHistory(); renderChat(); renderLibrary();
    toast('Local data cleared', 'success');
  }

  async function resetPreferences() {
    if (!await confirmAction({ title: 'Reset preferences?', text: 'Theme, language and display options return to their defaults.', okLabel: 'Reset', danger: false })) return;
    const keep = state.settings.sync;
    state.settings = { ...DEFAULT_SETTINGS, sync: keep };
    saveSettings(); applySettings(); normalizeSidebarForViewport(); toast('Preferences reset', 'success');
  }

  /* ------------------------------------------------------------------------
     16. Authentication adapter (Supabase). Nothing is simulated.
     ------------------------------------------------------------------------ */
  const Auth = {
    configured: !!(CONFIG.supabase.url && CONFIG.supabase.anonKey),
    client: null, user: null, listeners: [],
    async init() {
      if (!this.configured) return;
      try {
        await new Promise((resolve, reject) => {
          if (window.supabase) { resolve(); return; }
          const s = document.createElement('script');
          s.src = CONFIG.supabase.library; s.onload = resolve; s.onerror = () => reject(new Error('Could not load the sign-in library.'));
          document.head.appendChild(s);
        });
        this.client = window.supabase.createClient(CONFIG.supabase.url, CONFIG.supabase.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
        const { data } = await this.client.auth.getSession();
        this.setUser(data && data.session ? data.session.user : null);
        this.client.auth.onAuthStateChange((event, session) => {
          this.setUser(session ? session.user : null);
          if (event === 'PASSWORD_RECOVERY') toast('Reset link confirmed, but this version has no "new password" screen yet. See the setup notes.', 'info', 7000);
        });
      } catch (err) {
        this.configured = false;
        toast(err.message || 'Accounts could not start. Guest mode still works.', 'error', 5000);
      }
    },
    setUser(user) { this.user = user || null; this.listeners.forEach(fn => fn(this.user)); },
    onAuthStateChange(fn) { this.listeners.push(fn); },
    getCurrentUser() { return this.user; },
    need() { if (!this.client) throw new Error('Accounts are not configured yet.'); return this.client; },
    async signUp(email, password) {
      const { data, error } = await this.need().auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) throw error;
      return { needsConfirmation: !(data && data.session) };
    },
    async signIn(email, password) { const { error } = await this.need().auth.signInWithPassword({ email, password }); if (error) throw error; },
    async signOut() { const { error } = await this.need().auth.signOut(); if (error) throw error; },
    async resetPassword(email) { const { error } = await this.need().auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }); if (error) throw error; }
  };

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const AUTH_FORMS = ['signInForm', 'signUpForm', 'forgotForm'];

  function showAuthPanel(name) {
    const map = { signin: E.signInForm, signup: E.signUpForm, forgot: E.forgotForm };
    for (const k in map) if (map[k]) map[k].hidden = k !== name;
    if (E.authTabs) E.authTabs.hidden = name === 'forgot';
    [[E.authTabSignIn, 'signin'], [E.authTabSignUp, 'signup']].forEach(([b, k]) => {
      if (!b) return;
      b.classList.toggle('is-active', k === name); b.setAttribute('aria-selected', String(k === name)); b.tabIndex = k === name ? 0 : -1;
    });
    clearAuthMessages();
  }

  function clearAuthMessages() {
    AUTH_FORMS.forEach(id => {
      const f = E[id]; if (!f) return;
      f.querySelectorAll('.field__error, .form-message').forEach(p => { p.hidden = true; p.textContent = ''; p.classList.remove('form-message--error', 'form-message--success'); });
      f.querySelectorAll('.field__input').forEach(i => i.removeAttribute('aria-invalid'));
    });
  }
  function fieldError(inputId, message) {
    const input = E[inputId], err = E[inputId + 'Error'];
    if (input) input.setAttribute('aria-invalid', 'true');
    if (err) { err.textContent = message; err.hidden = false; }
  }
  function formMessage(id, message, kind) {
    const el = E[id]; if (!el) return;
    el.textContent = message; el.hidden = !message;
    el.classList.toggle('form-message--error', kind === 'error'); el.classList.toggle('form-message--success', kind === 'success');
  }
  function setBusy(prefix, busy, idleText, busyText) {
    const btn = E[prefix + 'Submit'], sp = E[prefix + 'Spinner'], lb = E[prefix + 'Label'];
    if (btn) btn.disabled = busy || !Auth.configured;
    if (sp) sp.hidden = !busy;
    if (lb) lb.textContent = busy ? busyText : idleText;
  }

  function renderAccount() {
    const u = state.user = Auth.user, configured = Auth.configured;
    const email = u ? u.email || '' : '';
    const name = u ? (email.split('@')[0] || 'Account') : 'Guest';
    const initial = name.charAt(0).toUpperCase() || 'G';
    body.dataset.authProvider = configured ? 'supabase' : 'none';
    if (E.authNotice) E.authNotice.hidden = configured;
    if (E.accountSignedOut) E.accountSignedOut.hidden = !!u;
    if (E.accountSignedIn) E.accountSignedIn.hidden = !u;
    if (E.guestPanel) E.guestPanel.hidden = !!u;
    if (E.accountName) E.accountName.textContent = name;
    if (E.accountEmail) E.accountEmail.textContent = u ? email : 'Not signed in';
    if (E.accountAvatar) E.accountAvatar.textContent = initial;
    if (E.accountStatusBadge) { E.accountStatusBadge.textContent = u ? 'Signed in' : 'Guest mode'; E.accountStatusBadge.className = 'badge ' + (u ? 'badge--signed-in' : 'badge--guest'); }
    if (E.profileName) E.profileName.textContent = name;
    if (E.profileAvatar) E.profileAvatar.textContent = initial;
    if (E.profilePlan) E.profilePlan.textContent = 'My Account · ' + (u ? 'Signed in' : 'Guest mode');
    AUTH_FORMS.forEach(id => { const f = E[id]; if (f) f.querySelectorAll('input, button.field__toggle, button[type="submit"]').forEach(c => { c.disabled = !configured; }); });
    if (E.forgotPasswordBtn) E.forgotPasswordBtn.disabled = !configured;
    if (E.syncToggle) E.syncToggle.checked = !!(u && state.settings.sync);
  }

  async function handleSignIn(e) {
    e.preventDefault(); clearAuthMessages();
    const email = E.signInEmail.value.trim(), pw = E.signInPassword.value;
    let bad = false;
    if (!EMAIL_RE.test(email)) { fieldError('signInEmail', 'Enter a valid email address.'); bad = true; }
    if (!pw) { fieldError('signInPassword', 'Enter your password.'); bad = true; }
    if (bad) return;
    setBusy('signIn', true, 'Sign in', 'Signing in…');
    try { await Auth.signIn(email, pw); E.signInPassword.value = ''; toast('Signed in', 'success'); closeDialog(E.accountModal); }
    catch (err) { formMessage('signInMessage', (err && err.message) || 'Sign in failed. Try again.', 'error'); }
    finally { setBusy('signIn', false, 'Sign in', 'Signing in…'); }
  }

  async function handleSignUp(e) {
    e.preventDefault(); clearAuthMessages();
    const email = E.signUpEmail.value.trim(), pw = E.signUpPassword.value, pw2 = E.signUpConfirm.value;
    let bad = false;
    if (!EMAIL_RE.test(email)) { fieldError('signUpEmail', 'Enter a valid email address.'); bad = true; }
    if (pw.length < 8) { fieldError('signUpPassword', 'Use at least 8 characters.'); bad = true; }
    if (pw2 !== pw) { fieldError('signUpConfirm', 'Passwords do not match.'); bad = true; }
    if (bad) return;
    setBusy('signUp', true, 'Create account', 'Creating account…');
    try {
      const r = await Auth.signUp(email, pw);
      E.signUpPassword.value = ''; E.signUpConfirm.value = '';
      if (r.needsConfirmation) formMessage('signUpMessage', 'Check your email and open the confirmation link to finish creating your account.', 'success');
      else { toast('Account created', 'success'); closeDialog(E.accountModal); }
    } catch (err) { formMessage('signUpMessage', (err && err.message) || 'Sign up failed. Try again.', 'error'); }
    finally { setBusy('signUp', false, 'Create account', 'Creating account…'); }
  }

  async function handleForgot(e) {
    e.preventDefault(); clearAuthMessages();
    const email = E.forgotEmail.value.trim();
    if (!EMAIL_RE.test(email)) { fieldError('forgotEmail', 'Enter a valid email address.'); return; }
    setBusy('forgot', true, 'Send reset link', 'Sending…');
    try { await Auth.resetPassword(email); formMessage('forgotMessage', 'If an account exists for that email, a reset link is on its way.', 'success'); }
    catch (err) { formMessage('forgotMessage', (err && err.message) || 'Could not send the reset link.', 'error'); }
    finally { setBusy('forgot', false, 'Send reset link', 'Sending…'); }
  }

  async function handleSignOut() {
    try { await Auth.signOut(); updateSetting('sync', false, true); toast('Signed out. Chats saved on this device were kept.', 'success', 5000); closeDialog(E.accountModal); }
    catch (err) { toast((err && err.message) || 'Sign out failed.', 'error'); }
  }

  /* ------------------------------------------------------------------------
     17. Cloud sync (needs Supabase table + RLS; see setup notes)
     ------------------------------------------------------------------------ */
  const Cloud = {
    timer: null, busy: false, warned: false,
    enabled() { return !!(state.settings.sync && Auth.user && Auth.client); },
    schedule() { if (!this.enabled()) return; clearTimeout(this.timer); this.timer = setTimeout(() => this.run(), 3000); },
    queueDelete(ids) {
      if (!state.settings.sync) return;
      const q = Store.readJSON(KEYS.del, []); const set = new Set(Array.isArray(q) ? q : []);
      ids.filter(isUuid).forEach(i => set.add(i));
      Store.writeJSON(KEYS.del, Array.from(set));
    },
    status(text, kind) { if (!E.syncStatus) return; E.syncStatus.textContent = text; E.syncStatus.hidden = !text; E.syncStatus.className = 'form-message' + (kind ? ' form-message--' + kind : ''); },
    async run() {
      if (!this.enabled() || this.busy) return;
      this.busy = true; this.status('Syncing…');
      const c = Auth.client, T = CONFIG.supabase.table, userId = Auth.user.id;
      try {
        const q = Store.readJSON(KEYS.del, []);
        const dels = (Array.isArray(q) ? q : []).filter(isUuid);
        if (dels.length) { const { error } = await c.from(T).delete().in('id', dels); if (error) throw error; Store.writeJSON(KEYS.del, []); }
        const { data, error } = await c.from(T).select('id,title,messages,created_at,updated_at').order('updated_at', { ascending: false }).limit(500);
        if (error) throw error;
        const remote = new Map();
        (data || []).forEach(r => {
          const conv = sanitizeConv({ id: r.id, title: r.title, messages: r.messages, createdAt: Date.parse(r.created_at), updatedAt: Date.parse(r.updated_at) });
          if (!conv) return;
          remote.set(conv.id, conv.updatedAt);
          const local = state.conversations.find(x => x.id === conv.id);
          if (!local) state.conversations.push(conv);
          else if (conv.updatedAt > local.updatedAt && !pending.has(local.id)) Object.assign(local, conv);
        });
        const rows = state.conversations.filter(x => isUuid(x.id) && x.messages.length && (!remote.has(x.id) || x.updatedAt > remote.get(x.id)))
          .map(x => ({ id: x.id, user_id: userId, title: x.title, messages: x.messages, created_at: new Date(x.createdAt).toISOString(), updated_at: new Date(x.updatedAt).toISOString() }));
        for (let i = 0; i < rows.length; i += 50) { const { error: e2 } = await c.from(T).upsert(rows.slice(i, i + 50), { onConflict: 'id' }); if (e2) throw e2; }
        state.conversations.sort((a, b) => b.updatedAt - a.updatedAt);
        Store.writeJSON(KEYS.conv, state.conversations);
        renderHistory(); if (!state.conversations.some(x => x.id === state.activeId) && !state.draft) newChat();
        this.warned = false; this.status('Synced at ' + fmtTime(Date.now()), 'success');
      } catch (err) {
        this.status('Sync failed. Your chats are still saved on this device. ' + (err && err.message ? '(' + String(err.message).slice(0, 120) + ')' : ''), 'error');
        if (!this.warned) { this.warned = true; toast('Sync failed. Chats are safe on this device.', 'error', 5000); }
      } finally { this.busy = false; }
    }
  };

  /* ------------------------------------------------------------------------
     18. Event binding
     ------------------------------------------------------------------------ */
  function bindEvents() {
    // Sidebar
    on(E.sidebarToggle, 'click', openSidebar);
    on(E.sidebarCloseBtn, 'click', () => closeSidebar());
    on(E.sidebarOverlay, 'click', () => closeSidebar());
    on(E.newChatBtn, 'click', newChat);
    on(E.brandLink, 'click', e => { e.preventDefault(); newChat(); });
    [[E.navChat, 'chat'], [E.navExplore, 'explore'], [E.navLibrary, 'library']].forEach(([btn, v]) => on(btn, 'click', () => { setView(v); closeSidebarIfMobile(); }));
    on(E.settingsBtn, 'click', () => { closeSidebarIfMobile(); openDialog(E.settingsModal); });
    on(E.accountBtn, 'click', () => { closeSidebarIfMobile(); renderAccount(); openDialog(E.accountModal); });
    on(E.historySearch, 'input', debounce(renderHistory, 120));
    const mq = window.matchMedia('(min-width: 900px)');
    (mq.addEventListener ? mq.addEventListener.bind(mq, 'change') : mq.addListener.bind(mq))(normalizeSidebarForViewport);

    // History list (delegated)
    on(E.chatHistoryList, 'click', e => {
      const btn = e.target.closest('button'); if (!btn) return;
      const item = btn.closest('.history-item'); const id = item && item.dataset.id; if (!id) return;
      if (btn.classList.contains('history-item__open')) openConversation(id);
      else if (btn.classList.contains('history-item__menu-btn')) toggleMenu(btn, item.querySelector('.history-item__menu'));
      else if (btn.classList.contains('history-item__rename')) { closeMenus(); renameConversation(id); }
      else if (btn.classList.contains('history-item__delete')) { closeMenus(); deleteConversation(id); }
    });

    // Topbar
    on(E.themeToggleBtn, 'click', () => updateSetting('theme', effectiveTheme() === 'light' ? 'dark' : 'light', true));
    on(E.aboutBtn, 'click', () => openDialog(E.aboutModal));
    on(E.chatMenuBtn, 'click', () => toggleMenu(E.chatMenuBtn, E.chatMenu));
    on(E.menuRenameBtn, 'click', () => { closeMenus(); renameConversation(state.activeId); });
    on(E.menuClearBtn, 'click', () => { closeMenus(); clearConversation(state.activeId); });
    on(E.menuDeleteBtn, 'click', () => { closeMenus(); deleteConversation(state.activeId); });
    on(E.menuSaveChatBtn, 'click', () => {
      closeMenus();
      const c = state.conversations.find(x => x.id === state.activeId);
      if (!c || !c.messages.length) { toast('Send a message first, then you can save this chat.', 'info'); return; }
      const last = c.messages.filter(m => !m.error).slice(-1)[0];
      saveToLibrary({ type: 'conversation', title: c.title, content: last ? last.content : '', convId: c.id });
    });

    // Composer
    on(E.composerForm, 'submit', e => { e.preventDefault(); if (E.messageInput) sendMessage(E.messageInput.value); });
    on(E.messageInput, 'input', () => { autoResize(); updateComposer(); });
    on(E.messageInput, 'keydown', e => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      const wantsSend = state.settings.enterToSend ? (!e.shiftKey && !isTouch()) : (e.ctrlKey || e.metaKey);
      if (wantsSend) { e.preventDefault(); sendMessage(E.messageInput.value); }
    });
    on(E.attachBtn, 'click', () => E.fileInput && E.fileInput.click());
    on(E.fileInput, 'change', () => addFiles(E.fileInput.files));
    on(E.attachmentList, 'click', e => {
      const b = e.target.closest('.attachment__remove'); if (!b) return;
      const id = b.closest('.attachment').dataset.id;
      state.attachments = state.attachments.filter(a => a.id !== id); renderAttachments();
    });
    on(E.chatScroll, 'scroll', (() => { let ticking = false; return () => { if (ticking) return; ticking = true; requestAnimationFrame(() => { ticking = false; if (E.scrollToBottomBtn) E.scrollToBottomBtn.hidden = nearBottom(); }); }; })(), { passive: true });
    on(E.scrollToBottomBtn, 'click', () => scrollToBottom(true));
    if (window.visualViewport) on(window.visualViewport, 'resize', () => { if (document.activeElement === E.messageInput) scrollToBottom(false); });

    // Suggestions and Explore
    on(E.suggestionGrid, 'click', e => { const b = e.target.closest('.suggestion'); if (b) startPrompt(b.dataset.prompt); });
    on(E.exploreGrid, 'click', e => { const b = e.target.closest('.card'); if (b) startPrompt(b.dataset.prompt); });
    on(E.exploreSearch, 'input', debounce(() => { explore.query = E.exploreSearch.value; renderExplore(); }, 100));
    on(E.exploreCategories, 'click', e => { const b = e.target.closest('.chip'); if (b) { explore.category = b.dataset.category; renderExplore(); } });
    on(E.exploreResetBtn, 'click', () => { explore.query = ''; explore.category = 'all'; if (E.exploreSearch) E.exploreSearch.value = ''; renderExplore(); });

    // Library
    on(E.librarySearch, 'input', debounce(() => { library.query = E.librarySearch.value; renderLibrary(); }, 100));
    on(E.libraryTabs, 'click', e => { const b = e.target.closest('.tab'); if (b) { library.filter = b.dataset.filter; renderLibrary(); } });
    on(E.libraryStartChatBtn, 'click', newChat);
    on(E.libraryList, 'click', async e => {
      const btn = e.target.closest('button'); if (!btn) return;
      const li = btn.closest('.library-item'); const item = state.library.find(x => x.id === li.dataset.id); if (!item) return;
      if (btn.classList.contains('library-item__remove')) { state.library = state.library.filter(x => x !== item); saveLibrary(); renderLibrary(); toast('Removed from Library', 'success'); }
      else if (btn.classList.contains('library-item__open')) { if (!openConversation(item.convId, item.msgId)) copyWithToast(item.content, 'Text'); }
    });

    // Messages (delegated)
    on(E.messageList, 'click', async e => {
      const btn = e.target.closest('button'); if (!btn) return;
      if (btn.classList.contains('code-block__copy')) {
        const code = btn.closest('.code-block').querySelector('.code-block__code');
        if (await copyText(code ? code.textContent : '')) {
          const lb = btn.querySelector('.code-block__copy-label'); if (lb) { lb.textContent = 'Copied'; setTimeout(() => { lb.textContent = 'Copy code'; }, 1500); }
        } else toast('Could not copy the code.', 'error');
        return;
      }
      const el = btn.closest('.message'); const conv = getActive();
      const msg = conv && el ? conv.messages.find(m => m.id === el.dataset.id) : null;
      if (!msg) return;
      if (btn.classList.contains('message__copy')) copyWithToast(msg.role === 'user' ? msg.content : (el.querySelector('.message__content').innerText || msg.content), msg.role === 'user' ? 'Message' : 'Response');
      else if (btn.classList.contains('message__regenerate')) { if (!pending.has(conv.id)) requestReply(conv.id, 'regen', msg.id); }
      else if (btn.classList.contains('message__retry')) {
        if (pending.has(conv.id)) return;
        conv.messages = conv.messages.filter(m => m.id !== msg.id); conv.updatedAt = Date.now(); saveConvs();
        el.remove(); requestReply(conv.id, 'retry');
      }
      else if (btn.classList.contains('message__menu-btn')) toggleMenu(btn, btn.parentElement.querySelector('.message__menu'));
      else if (btn.classList.contains('message__copy-markdown')) { closeMenus(); copyWithToast(msg.content, 'Markdown'); }
      else if (btn.classList.contains('message__save')) {
        closeMenus();
        const i = conv.messages.indexOf(msg), prevUser = conv.messages.slice(0, i).reverse().find(m => m.role === 'user');
        saveToLibrary({ type: 'response', title: makeTitle(prevUser ? prevUser.content : msg.content), content: msg.content, convId: conv.id, msgId: msg.id });
      }
      else if (btn.classList.contains('message__delete')) {
        closeMenus();
        if (!await confirmAction({ title: 'Delete this message?', text: 'This removes the response from the conversation.' })) return;
        conv.messages = conv.messages.filter(m => m.id !== msg.id); conv.updatedAt = Date.now(); saveConvs(); renderHistory(); renderChat();
      }
    });

    // Dialog chrome
    document.querySelectorAll('dialog.modal').forEach(d => {
      let downOnBackdrop = false;
      on(d, 'pointerdown', e => { downOnBackdrop = e.target === d; });
      on(d, 'click', e => { if (e.target === d && downOnBackdrop) closeDialog(d); });
      on(d, 'close', () => { const o = d._opener; if (o && o.isConnected && typeof o.focus === 'function') o.focus({ preventScroll: true }); });
    });
    on(E.aboutCloseBtn, 'click', () => closeDialog(E.aboutModal));
    on(E.aboutDoneBtn, 'click', () => closeDialog(E.aboutModal));
    on(E.settingsCloseBtn, 'click', () => closeDialog(E.settingsModal));
    on(E.settingsDoneBtn, 'click', () => closeDialog(E.settingsModal));
    on(E.accountCloseBtn, 'click', () => closeDialog(E.accountModal));
    on(E.renameCancelBtn, 'click', () => closeDialog(E.renameDialog));
    on(E.confirmCancelBtn, 'click', () => closeDialog(E.confirmDialog));
    on(E.settingsAboutBtn, 'click', () => openDialog(E.aboutModal));

    // Settings controls
    [[E.themeDark, 'dark'], [E.themeLight, 'light'], [E.themeSystem, 'system']].forEach(([r, v]) => on(r, 'change', () => { if (r.checked) updateSetting('theme', v); }));
    on(E.prefLanguage, 'change', () => updateSetting('language', E.prefLanguage.value));
    on(E.prefFontSize, 'change', () => updateSetting('fontSize', E.prefFontSize.value));
    Object.entries({ prefEnterToSend: 'enterToSend', prefSound: 'sound', prefAnimations: 'animations', prefCompact: 'compact', prefTimestamps: 'timestamps', prefStreaming: 'streaming', prefAutoScroll: 'autoScroll' })
      .forEach(([id, key]) => on(E[id], 'change', () => updateSetting(key, E[id].checked)));
    on(E.exportBtn, 'click', exportBackup);
    on(E.importBtn, 'click', () => E.importInput && E.importInput.click());
    on(E.importInput, 'change', () => { importBackup(E.importInput.files[0]); E.importInput.value = ''; });
    on(E.clearHistoryBtn, 'click', clearAllConversations);
    on(E.clearLibraryBtn, 'click', clearLibrary);
    on(E.resetPrefsBtn, 'click', resetPreferences);
    on(E.clearLocalDataBtn, 'click', clearLocalData);
    window.matchMedia('(prefers-color-scheme: light)').addEventListener && window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (state.settings.theme === 'system') applySettings(); });

    // Account
    on(E.authTabSignIn, 'click', () => showAuthPanel('signin'));
    on(E.authTabSignUp, 'click', () => showAuthPanel('signup'));
    on(E.forgotPasswordBtn, 'click', () => showAuthPanel('forgot'));
    on(E.forgotBackBtn, 'click', () => showAuthPanel('signin'));
    on(E.continueGuestBtn, 'click', () => closeDialog(E.accountModal));
    on(E.signInForm, 'submit', handleSignIn);
    on(E.signUpForm, 'submit', handleSignUp);
    on(E.forgotForm, 'submit', handleForgot);
    on(E.signOutBtn, 'click', handleSignOut);
    document.querySelectorAll('.field__toggle').forEach(b => on(b, 'click', () => {
      const input = b.parentElement.querySelector('input'); if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      b.setAttribute('aria-pressed', String(show)); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      const i = b.querySelector('i'); if (i) i.className = show ? 'fa-regular fa-eye-slash' : 'fa-regular fa-eye';
    }));
    on(E.syncToggle, 'change', async () => {
      if (!Auth.user) { E.syncToggle.checked = false; return; }
      if (E.syncToggle.checked) {
        const ok = await confirmAction({ title: 'Sync chats to your account?', text: 'The ' + state.conversations.length + ' chat(s) on this device will be uploaded to your account. Turn this off any time to stop syncing.', okLabel: 'Start syncing', danger: false });
        if (!ok) { E.syncToggle.checked = false; return; }
        updateSetting('sync', true, true); Cloud.run();
      } else { updateSetting('sync', false, true); Cloud.status('Sync is off. Chats stay on this device.'); }
    });
    Auth.onAuthStateChange(() => { renderAccount(); if (Auth.user && state.settings.sync) Cloud.run(); });

    // Global: menus, keyboard, network
    document.addEventListener('click', e => { if (!e.target.closest('.menu-wrap')) closeMenus(); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        const open = document.querySelector('.menu:not([hidden])');
        if (open) { const b = open.parentElement.querySelector('[aria-haspopup="menu"]'); closeMenus(); if (b) b.focus(); e.preventDefault(); return; }
        if (!anyDialogOpen() && !isDesktop() && sidebarIsOpen()) { closeSidebar(); e.preventDefault(); }
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault(); if (anyDialogOpen()) return;
        if (state.view === 'explore' && E.exploreSearch) { E.exploreSearch.focus(); return; }
        if (state.view === 'library' && E.librarySearch) { E.librarySearch.focus(); return; }
        if (!sidebarIsOpen()) openSidebar();
        if (E.historySearch) E.historySearch.focus();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault(); if (!anyDialogOpen()) newChat();
      }
    });
    window.addEventListener('online', () => { toast('Back online', 'success', 2200); probeConnection(); });
    window.addEventListener('offline', () => { setConn('offline'); toast("You're offline.", 'error', 3000); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (Date.now() - state.connCheckedAt > 60000) probeConnection(); Cloud.schedule(); } });
    window.addEventListener('storage', e => {
      if (e.key === KEYS.conv || e.key === KEYS.lib) { if (pending.size) return; loadData(); renderHistory(); if (state.view === 'library') renderLibrary(); if (state.view === 'chat') renderChat(); }
    });
  }

  /* ------------------------------------------------------------------------
     19. Boot
     ------------------------------------------------------------------------ */
  function loadData() {
    state.settings = sanitizeSettings(Store.readJSON(KEYS.set, null));
    const convs = Store.readJSON(KEYS.conv, []);
    state.conversations = (Array.isArray(convs) ? convs : []).map(c => sanitizeConv(c)).filter(Boolean).sort((a, b) => b.updatedAt - a.updatedAt);
    const libs = Store.readJSON(KEYS.lib, []);
    state.library = (Array.isArray(libs) ? libs : []).map(sanitizeLibItem).filter(Boolean);
    const wanted = Store.get(KEYS.active), cur = state.activeId;
    if (cur && (state.conversations.some(c => c.id === cur) || (state.draft && state.draft.id === cur))) { /* keep the open chat */ }
    else if (wanted && state.conversations.some(c => c.id === wanted)) { state.activeId = wanted; state.draft = null; }
    else { state.draft = makeConv(); state.activeId = state.draft.id; }
  }

  function init() {
    loadData();
    if (E.messageInput) E.messageInput.maxLength = CONFIG.limits.perMessage;
    ['aboutVersion', 'settingsVersion'].forEach(id => { if (E[id]) E[id].textContent = CONFIG.version; });
    applySettings();
    bindEvents();
    normalizeSidebarForViewport();
    setView('chat');
    renderHistory(); renderChat(); renderAttachments(); renderAccount(); renderExplore(); renderLibrary();
    Auth.init().then(() => { renderAccount(); if (Auth.user && state.settings.sync) Cloud.run(); });
    probeConnection();
    if (!Store.persistent) toast('This browser blocks storage. Chats will not be saved after you close the page.', 'error', 6000);
    if (!(window.marked && window.DOMPurify)) console.warn('NOTGPT: Markdown libraries did not load. Replies render as plain text.');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
