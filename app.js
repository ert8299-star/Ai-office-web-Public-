/* AI 비서실 웹 — 정적 프론트엔드(빌드 없음)
 * config.js 의 GOOGLE_CLIENT_ID · RELAY_BASE_URL 만 사용합니다.
 * 세션 토큰은 sessionStorage 에만 보관하고, 401 이 오면 로그인 화면으로 돌아갑니다.
 */
(function () {
  'use strict';

  const CFG = window.AI_OFFICE_CONFIG || {};
  const PREVIEW = window.__AIO_PREVIEW__ || null;

  const KEY = {
    session: 'aio.session',
    mode: 'aio.mode',
    turns: 'aio.turns',
    mine: 'aio.mine',
    archived: 'aio.archived',
    undo: 'aio.undo',
    target: 'aio.target'
  };

  const POLL_OFFICE_MS = 25000; // 비서실 지시 탭
  const POLL_CHAT_MS = 28000;   // 에이전트 채팅방 탭
  const MINE_MAX = 300;
  const ARCHIVED_MAX = 500;
  const HEADER_RE = /^\s*\[자동 회의\s*\d+\s*\/\s*\d+\]\s*/;

  const ME = { kind: 'me', name: '나', initial: '나' };
  const PICKLE = { kind: 'pickle', name: '피클AI', initial: '피' };
  const MUSE = { kind: 'muse', name: '메타 뮤즈', initial: '뮤' };

  const state = {
    token: null,
    email: null,
    tab: 'office',
    target: 'web',
    mode: 'single',
    turns: 4,
    items: [],
    byId: new Map(),
    renderedIds: new Set(),
    mine: new Set(),
    archived: new Set(),
    undoStack: [],
    ackSent: new Set(),
    pollTimer: null,
    feedBusy: false,
    sending: false
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  // ─────────────────────────────────────────── 작은 도우미
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  class ApiError extends Error {
    constructor(status, code, message) {
      super(message || code || '요청을 처리하지 못했어요.');
      this.status = status;
      this.code = code;
    }
  }

  function readJson(key, fallback) {
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed === null ? fallback : parsed;
    } catch (error) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* 저장 실패는 무시 (사생활 보호 모드 등) */
    }
  }

  function formatTime(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  }

  function speakerOf(source) {
    return source === 'pickle' ? PICKLE : MUSE;
  }

  function stripMeetingHeader(text) {
    const value = String(text || '');
    if (!HEADER_RE.test(value)) return value.trim();
    const rest = value.replace(HEADER_RE, '');
    const firstLine = rest.split('\n')[0].trim();
    return firstLine || value.trim();
  }

  function meetingOf(item) {
    if (!item || !item.meeting_id) return null;
    return {
      index: Number(item.turn_index) || 1,
      max: Number(item.max_turns) || 1
    };
  }

  function emptyState(emoji, text) {
    const node = el('div', 'empty-state');
    node.appendChild(el('span', 'empty-emoji', emoji));
    node.appendChild(document.createTextNode(text));
    return node;
  }

  function isNearBottom(node) {
    if (!node) return true;
    return node.scrollHeight - node.scrollTop - node.clientHeight < 140;
  }

  function scrollToBottom(node, force) {
    if (!node) return;
    if (force || isNearBottom(node)) node.scrollTop = node.scrollHeight;
  }

  // ─────────────────────────────────────────── API
  function baseUrl() {
    return String(CFG.RELAY_BASE_URL || '').trim().replace(/\/+$/, '');
  }

  function messageForStatus(status, payload) {
    if (status === 429) return '요청이 너무 잦아요. 잠시 뒤 다시 시도해 주세요.';
    if (status === 422) return '입력 값을 확인해 주세요.';
    if (status === 403) return '허용되지 않은 계정이에요.';
    if (status === 0) return '릴레이에 연결하지 못했어요.';
    return (payload && (payload.detail || payload.error)) || '요청을 처리하지 못했어요.';
  }

  async function request(path, options = {}) {
    const headers = { Accept: 'application/json' };
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    let body;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      body = JSON.stringify(options.body);
    }
    const doFetch = PREVIEW && typeof PREVIEW.fetch === 'function' ? PREVIEW.fetch : window.fetch.bind(window);
    let response;
    try {
      response = await doFetch(baseUrl() + path, { method: options.method || 'GET', headers, body });
    } catch (error) {
      throw new ApiError(0, 'network_error', '릴레이에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
    }
    let payload = {};
    try {
      payload = await response.json();
    } catch (error) {
      payload = {};
    }
    if (response.status === 401) {
      if (!options.raw401) handleUnauthorized();
      throw new ApiError(401, (payload && payload.error) || 'unauthorized', '세션이 만료됐어요. 다시 로그인해 주세요.');
    }
    if (!response.ok) {
      throw new ApiError(response.status, (payload && payload.error) || 'request_failed', messageForStatus(response.status, payload));
    }
    return payload || {};
  }

  // ─────────────────────────────────────────── 세션
  function readSession() {
    const session = readJson(KEY.session, null);
    if (!session || !session.token) return null;
    if (session.expires_at && session.expires_at * 1000 <= Date.now()) {
      sessionStorage.removeItem(KEY.session);
      return null;
    }
    return session;
  }

  function writeSession(session) {
    sessionStorage.setItem(KEY.session, JSON.stringify(session));
  }

  function clearSession() {
    sessionStorage.removeItem(KEY.session);
  }

  function handleUnauthorized() {
    if (!state.token) return;
    logout('세션이 만료됐어요. 다시 로그인해 주세요.');
  }

  // ─────────────────────────────────────────── 로그인 화면
  function showLogin() {
    $('#appScreen').hidden = true;
    $('#loginScreen').hidden = false;
    initGoogleLogin();
  }

  let googleReady = null;
  function loadGoogleScript() {
    if (googleReady) return googleReady;
    googleReady = new Promise((resolve, reject) => {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        resolve();
        return;
      }
      const existing = document.querySelector('script[data-gsi="1"]');
      if (existing) {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () => reject(new Error('gsi_load_failed')));
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client?hl=ko';
      script.async = true;
      script.defer = true;
      script.dataset.gsi = '1';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('gsi_load_failed'));
      document.head.appendChild(script);
      window.setTimeout(() => {
        if (!(window.google && window.google.accounts && window.google.accounts.id)) reject(new Error('gsi_timeout'));
      }, 8000);
    });
    return googleReady;
  }

  function isLocalHost() {
    const host = location.hostname;
    return location.protocol === 'file:' || host === '' || host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  }

  async function initGoogleLogin() {
    const hint = $('#loginHint');
    if (PREVIEW) {
      if (PREVIEW.showLogin) {
        const slot = $('#googleButton');
        slot.replaceChildren(el('button', 'google-mock', 'G   Google 계정으로 로그인'));
        hint.textContent = '허용된 Google 계정만 들어올 수 있어요.';
      }
      return; // 미리보기 모드에서는 실제 GIS를 불러오지 않습니다.
    }
    const clientId = String(CFG.GOOGLE_CLIENT_ID || '').trim();
    if (isLocalHost()) $('#devLoginToggle').hidden = false;

    if (!clientId) {
      hint.textContent = 'config.js 의 GOOGLE_CLIENT_ID 가 비어 있어요. 값을 채운 뒤 새로고침해 주세요.';
      hint.classList.add('is-warn');
      return;
    }
    try {
      await loadGoogleScript();
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: onGoogleCredential,
        auto_select: false,
        ux_mode: 'popup'
      });
      const slot = $('#googleButton');
      slot.replaceChildren();
      window.google.accounts.id.renderButton(slot, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'pill',
        logo_alignment: 'left',
        locale: 'ko',
        width: 280
      });
      hint.textContent = '허용된 Google 계정만 들어올 수 있어요.';
      hint.classList.remove('is-warn');
    } catch (error) {
      hint.textContent = 'Google 로그인을 불러오지 못했어요. 새로고침하거나 잠시 뒤 다시 시도해 주세요.';
      hint.classList.add('is-warn');
    }
  }

  async function onGoogleCredential(response) {
    if (!response || !response.credential) return;
    await loginWithCredential(response.credential);
  }

  async function loginWithCredential(credential) {
    const hint = $('#loginHint');
    try {
      const data = await request('/api/auth/google', { method: 'POST', body: { credential }, raw401: true });
      const session = { token: data.session_token, email: data.email, expires_at: data.expires_at };
      writeSession(session);
      state.token = session.token;
      state.email = session.email;
      hint.classList.remove('is-warn');
      await enterApp();
    } catch (error) {
      hint.textContent = error.message || '로그인하지 못했어요.';
      hint.classList.add('is-warn');
    }
  }

  function logout(message) {
    clearSession();
    state.token = null;
    state.email = null;
    state.items = [];
    state.byId = new Map();
    state.renderedIds = new Set();
    state.archived = new Set();
    state.undoStack = [];
    state.ackSent = new Set();
    window.clearTimeout(state.pollTimer);
    state.pollTimer = null;
    sessionStorage.removeItem(KEY.undo);
    $('#chatList').replaceChildren();
    $('#officeList').replaceChildren();
    $('#chatStatus').hidden = true;
    $('#appScreen').hidden = true;
    $('#loginScreen').hidden = false;
    initGoogleLogin();
    if (message) {
      const hint = $('#loginHint');
      hint.textContent = message;
      hint.classList.add('is-warn');
    }
  }

  // ─────────────────────────────────────────── 앱 진입 · 탭
  async function enterApp() {
    $('#loginScreen').hidden = true;
    $('#appScreen').hidden = false;
    $('#userEmail').textContent = state.email || '';
    restorePrefs();
    setTab(state.tab, { silent: true });
    await refreshFeed();
    schedulePoll();
  }

  function restorePrefs() {
    const mode = sessionStorage.getItem(KEY.mode);
    const turns = Number(sessionStorage.getItem(KEY.turns));
    const target = sessionStorage.getItem(KEY.target);
    state.mine = new Set(readJson(KEY.mine, []));
    state.archived = new Set(readJson(KEY.archived, []));
    const undo = readJson(KEY.undo, null);
    state.undoStack = Array.isArray(undo) ? [new Set(undo)] : [];
    state.target = target === 'pickle' ? 'pickle' : 'web';
    setMode(mode === 'meeting' ? 'meeting' : 'single', { persist: false });
    setTurns([4, 6, 8].indexOf(turns) >= 0 ? turns : 4, { persist: false });
    applyTargetChips();
  }

  function setTab(tab, options = {}) {
    state.tab = tab === 'chat' ? 'chat' : 'office';
    $$('.tab').forEach((button) => {
      const active = button.dataset.tab === state.tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    });
    const office = $('#panel-office');
    const chat = $('#panel-chat');
    office.hidden = state.tab !== 'office';
    office.classList.toggle('is-active', state.tab === 'office');
    chat.hidden = state.tab !== 'chat';
    chat.classList.toggle('is-active', state.tab === 'chat');
    render();
    if (state.tab === 'chat') scrollToBottom($('#chatList'), true);
    if (!options.silent && state.token) {
      refreshFeed();
      schedulePoll();
    }
  }

  function schedulePoll() {
    window.clearTimeout(state.pollTimer);
    if (!state.token) return;
    const delay = state.tab === 'chat' ? POLL_CHAT_MS : POLL_OFFICE_MS;
    state.pollTimer = window.setTimeout(async () => {
      if (!document.hidden) await refreshFeed();
      schedulePoll();
    }, delay);
  }

  async function refreshFeed() {
    if (!state.token || state.feedBusy) return;
    state.feedBusy = true;
    try {
      const data = await request('/api/agent-chat/feed?limit=200');
      state.items = Array.isArray(data.items) ? data.items : [];
      render();
      await ackRendered();
    } catch (error) {
      if (error.status !== 401 && error.status !== 0) console.warn('[ai-office] feed', error.message);
    } finally {
      state.feedBusy = false;
    }
  }

  async function ackRendered() {
    if (!state.token || !state.renderedIds.size) return;
    const ids = Array.from(state.renderedIds).filter((id) => {
      const item = state.byId.get(id);
      return item && item.acked === false && !state.ackSent.has(id);
    });
    if (!ids.length) return;
    ids.forEach((id) => state.ackSent.add(id));
    try {
      await request('/api/muse-chat/ack', { method: 'POST', body: { ids } });
      ids.forEach((id) => {
        const item = state.byId.get(id);
        if (item) item.acked = true;
      });
    } catch (error) {
      ids.forEach((id) => state.ackSent.delete(id));
    }
  }

  // ─────────────────────────────────────────── 렌더링
  function render() {
    state.byId = new Map(state.items.map((item) => [item.id, item]));
    state.renderedIds = new Set();
    if (state.tab === 'chat') renderChat();
    else renderOffice();
    updateArchivedUi();
  }

  function bubbleNode(author, text, item, meeting) {
    const row = el('div', 'msg-row ' + (author.kind === 'me' ? 'msg-row--me' : 'msg-row--other'));
    if (author.kind !== 'me') {
      row.appendChild(el('div', 'msg-avatar msg-avatar--' + author.kind, author.initial));
    }
    const body = el('div', 'msg-body');
    const meta = el('div', 'msg-meta');
    meta.appendChild(el('span', null, author.name));
    if (meeting) meta.appendChild(el('span', 'meeting-badge', '회의 ' + meeting.index + '/' + meeting.max));
    const time = formatTime(item.created_at);
    if (time) meta.appendChild(el('span', 'msg-time', time));
    body.appendChild(meta);
    body.appendChild(el('div', 'bubble bubble--' + author.kind, text));
    row.appendChild(body);
    return row;
  }

  function relayBadge(item, meeting) {
    const target = speakerOf(item.source);
    const statusText = item.status === 'pending' ? target.name + '에게 전달 중' : target.name + ' 답변 도착';
    return el('div', 'relay-badge', '🤝 회의 ' + meeting.index + '/' + meeting.max + ' · ' + statusText);
  }

  function chatNodes(item) {
    const nodes = [];
    const meeting = meetingOf(item);
    const mine = state.mine.has(item.id);
    const isRelay = meeting && meeting.index >= 2;

    if (isRelay) {
      nodes.push(relayBadge(item, meeting));
    } else {
      const author = mine ? ME : speakerOf(item.source);
      const text = meeting ? stripMeetingHeader(item.message) || item.topic || '' : item.message;
      nodes.push(bubbleNode(author, text, item, meeting));
    }

    if (item.reply) {
      const responder = speakerOf(item.source);
      const replyItem = { created_at: item.replied_at || item.created_at };
      nodes.push(bubbleNode(responder, item.reply, replyItem, meeting));
    }
    return nodes;
  }

  function renderChat() {
    const list = $('#chatList');
    const stick = isNearBottom(list);
    const visible = state.items.filter((item) => !state.archived.has(item.id));
    list.replaceChildren();
    if (!visible.length) {
      list.appendChild(emptyState('🕊️', '아직 대화가 없어요.\n아래에서 1회 질문을 보내거나 자동 회의를 켜 보세요.'));
    }
    visible.forEach((item) => {
      chatNodes(item).forEach((node) => list.appendChild(node));
      state.renderedIds.add(item.id);
    });
    renderStatus(visible);
    if (stick) scrollToBottom(list, true);
  }

  function renderStatus(visibleItems) {
    const status = $('#chatStatus');
    const pending = (visibleItems || state.items).filter((item) => item.status === 'pending');
    if (!pending.length) {
      status.hidden = true;
      return;
    }
    const last = pending[pending.length - 1];
    const meeting = meetingOf(last);
    $('#chatStatusText').textContent = meeting
      ? '다음 답변을 기다려요 · 회의 ' + meeting.index + '/' + meeting.max
      : speakerOf(last.source).name + '의 답변을 기다려요';
    status.hidden = false;
  }

  function officeCard(item) {
    const card = el('div', 'office-card');
    const top = el('div', 'office-card-top');
    const to = el('span', 'office-to');
    to.appendChild(el('span', 'dot dot--' + (item.source === 'pickle' ? 'pickle' : 'muse')));
    to.appendChild(document.createTextNode(item.source === 'pickle' ? '피클AI에게' : '메타 뮤즈에게'));
    top.appendChild(to);
    const time = formatTime(item.created_at);
    if (time) top.appendChild(el('span', 'office-time', time));
    card.appendChild(top);
    card.appendChild(el('p', 'office-msg', stripMeetingHeader(item.message)));

    const done = item.status === 'done';
    card.appendChild(el('span', 'status-pill' + (done ? ' status-pill--done' : ''), done ? '✓ 답변 완료' : '· 답변 대기'));
    if (item.reply) card.appendChild(el('p', 'office-reply', item.reply));
    return card;
  }

  function renderOffice() {
    const list = $('#officeList');
    const mine = state.items
      .filter((item) => state.mine.has(item.id))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    list.replaceChildren();
    if (!mine.length) {
      list.appendChild(emptyState('📮', '아직 보낸 지시가 없어요.\n아래에 지시를 적으면 여기에 쌓여요.'));
      return;
    }
    mine.forEach((item) => {
      list.appendChild(officeCard(item));
      state.renderedIds.add(item.id);
    });
    list.scrollTop = 0;
  }

  function updateArchivedUi() {
    const hiddenCount = state.items.filter((item) => state.archived.has(item.id)).length;
    $('#archivedChip').hidden = hiddenCount === 0;
    $('#archivedCount').textContent = String(hiddenCount);
    $('#undoBtn').disabled = state.undoStack.length === 0;
    $('#tidyBtn').disabled = !state.items.some((item) => item.status === 'done' && !state.archived.has(item.id));
  }

  // ─────────────────────────────────────────── 정리 · 되돌리기 (채팅방 전용)
  function persistArchive() {
    const ids = state.items.filter((item) => state.archived.has(item.id)).map((item) => item.id);
    writeJson(KEY.archived, ids.slice(-ARCHIVED_MAX));
    const top = state.undoStack[state.undoStack.length - 1];
    if (top) writeJson(KEY.undo, Array.from(top).slice(-ARCHIVED_MAX));
    else sessionStorage.removeItem(KEY.undo);
  }

  function tidy() {
    const candidates = state.items.filter((item) => item.status === 'done' && !state.archived.has(item.id));
    if (!candidates.length) {
      toast('정리할 완료 메시지가 없어요.');
      return;
    }
    state.undoStack.push(new Set(state.archived));
    if (state.undoStack.length > 10) state.undoStack.shift();
    candidates.forEach((item) => state.archived.add(item.id));
    persistArchive();
    render();
    toast(candidates.length + '건을 정리했어요. 되돌리기로 복구할 수 있어요.');
  }

  function undo() {
    const previous = state.undoStack.pop();
    if (!previous) {
      toast('되돌릴 정리가 없어요.');
      return;
    }
    state.archived = previous;
    persistArchive();
    render();
    toast('정리를 되돌렸어요.');
  }

  // ─────────────────────────────────────────── 전송
  function persistMine() {
    const ids = Array.from(state.mine).slice(-MINE_MAX);
    writeJson(KEY.mine, ids);
    state.mine = new Set(ids);
  }

  function applyTargetChips() {
    $$('.target').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.target === state.target);
      button.setAttribute('aria-pressed', String(button.dataset.target === state.target));
    });
  }

  function setTarget(target) {
    state.target = target === 'pickle' ? 'pickle' : 'web';
    sessionStorage.setItem(KEY.target, state.target);
    applyTargetChips();
  }

  function setMode(mode, options = {}) {
    state.mode = mode === 'meeting' ? 'meeting' : 'single';
    $$('.mode').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.mode === state.mode);
      button.setAttribute('aria-pressed', String(button.dataset.mode === state.mode));
    });
    const meeting = state.mode === 'meeting';
    $('#turnRow').hidden = !meeting;
    $('#chatGuide').hidden = !meeting;
    $('#chatInput').placeholder = meeting ? state.turns + '턴 회의 주제를 적어 주세요' : '지시할 내용을 적어 주세요';
    updateGuide();
    if (options.persist !== false) sessionStorage.setItem(KEY.mode, state.mode);
  }

  function updateGuide() {
    const guide = $('#chatGuide');
    if (state.mode !== 'meeting') {
      guide.textContent = '';
      return;
    }
    guide.textContent =
      '메타 뮤즈가 먼저 답하고 피클AI와 번갈아 ' + state.turns + '번 답해요.';
  }

  function setTurns(turns, options = {}) {
    state.turns = [4, 6, 8].indexOf(Number(turns)) >= 0 ? Number(turns) : 4;
    $$('.turn-pill').forEach((button) => {
      button.classList.toggle('is-active', Number(button.dataset.turns) === state.turns);
      button.setAttribute('aria-pressed', String(Number(button.dataset.turns) === state.turns));
    });
    if (state.mode === 'meeting') {
      $('#chatInput').placeholder = state.turns + '턴 회의 주제를 적어 주세요';
      updateGuide();
    }
    if (options.persist !== false) sessionStorage.setItem(KEY.turns, String(state.turns));
  }

  function autoGrow(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
  }

  function setSending(busy) {
    state.sending = busy;
    $('#chatSend').disabled = busy;
    $('#officeSend').disabled = busy;
  }

  async function sendFrom(where) {
    const input = where === 'chat' ? $('#chatInput') : $('#officeInput');
    const text = input.value.trim();
    if (!text) {
      input.focus();
      return;
    }
    if (state.sending) return;

    const payload = { message: text };
    if (where === 'chat') {
      payload.source = 'web';
      payload.meeting_turns = state.mode === 'meeting' ? state.turns : 1;
    } else {
      payload.source = state.target;
      payload.meeting_turns = 1;
    }

    setSending(true);
    try {
      const data = await request('/api/muse-chat/send', { method: 'POST', body: payload });
      const item = data && data.item;
      if (item && item.id) {
        state.mine.add(item.id);
        persistMine();
      }
      input.value = '';
      autoGrow(input);
      await refreshFeed();
      if (where === 'chat') scrollToBottom($('#chatList'), true);
      else toast(state.target === 'pickle' ? '피클AI에게 보냈어요.' : '메타 뮤즈에게 보냈어요.');
    } catch (error) {
      if (error.status !== 401) toast(error.message);
    } finally {
      setSending(false);
      input.focus();
    }
  }

  // ─────────────────────────────────────────── 토스트
  let toastTimer = null;
  function toast(message) {
    const node = $('#toast');
    node.textContent = message;
    node.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      node.hidden = true;
    }, 3600);
  }

  // ─────────────────────────────────────────── 이벤트
  function wireEvents() {
    $$('.tab').forEach((button) => {
      button.addEventListener('click', () => setTab(button.dataset.tab));
    });

    $$('.target').forEach((button) => {
      button.addEventListener('click', () => setTarget(button.dataset.target));
    });

    $$('.mode').forEach((button) => {
      button.addEventListener('click', () => setMode(button.dataset.mode));
    });

    $$('.turn-pill').forEach((button) => {
      button.addEventListener('click', () => setTurns(button.dataset.turns));
    });

    $('#officeForm').addEventListener('submit', (event) => {
      event.preventDefault();
      sendFrom('office');
    });
    $('#chatForm').addEventListener('submit', (event) => {
      event.preventDefault();
      sendFrom('chat');
    });

    ['#officeInput', '#chatInput'].forEach((selector) => {
      const input = $(selector);
      input.addEventListener('input', () => autoGrow(input));
      input.addEventListener('keydown', (event) => {
        const coarse = window.matchMedia('(pointer: coarse)').matches;
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !coarse) {
          event.preventDefault();
          input.form.requestSubmit();
        }
      });
    });

    $('#tidyBtn').addEventListener('click', tidy);
    $('#undoBtn').addEventListener('click', undo);
    $('#logoutBtn').addEventListener('click', () => logout('로그아웃했어요.'));

    $('#devLoginToggle').addEventListener('click', () => {
      const form = $('#devLoginForm');
      form.hidden = !form.hidden;
      if (!form.hidden) $('#devToken').focus();
    });
    $('#devLoginForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const token = $('#devToken').value.trim();
      if (!token) return;
      await loginWithCredential(token);
      $('#devToken').value = '';
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.token) {
        refreshFeed();
        schedulePoll();
      }
    });
  }

  // ─────────────────────────────────────────── 시작
  function bootstrap() {
    wireEvents();
    const session = PREVIEW && PREVIEW.session ? PREVIEW.session : readSession();
    if (session && session.token) {
      state.token = session.token;
      state.email = session.email || '';
      enterApp();
    } else {
      showLogin();
    }
  }

  window.__AIO__ = { state, render, refreshFeed, setTab, tidy, undo, setMode, setTurns, sendFrom };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootstrap);
  else bootstrap();
})();
