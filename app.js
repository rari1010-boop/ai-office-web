/* AI 비서실 — 프런트엔드
 * 비밀값은 여기에 두지 않습니다. 세션 토큰은 sessionStorage에만 저장합니다.
 */
(function () {
  'use strict';

  var CFG = window.AI_OFFICE_CONFIG || {};
  var SESSION_KEY = 'ai_office_session';
  var EMAIL_KEY = 'ai_office_email';
  var TURNS_KEY = 'ai_office_meeting_turns';
  var MODE_KEY = 'ai_office_mode';
  var TARGET_KEY = 'ai_office_target';

  var LABELS = { pickle: '피클 AI (크리)', muse: '메타 뮤즈' };
  var SHORT = { pickle: '피클 AI', muse: '메타 뮤즈' };
  var AVATARS = { me: '🙋', pickle: '🥒', muse: '🎼' };
  var POLL_OFFICE_MS = 25000;
  var POLL_ROOM_MS = 28000;

  function safeGet(key) {
    try { return sessionStorage.getItem(key); } catch (_) { return null; }
  }
  function safeSet(key, val) {
    try { sessionStorage.setItem(key, val); } catch (_) {}
  }

  var state = {
    session: safeGet(SESSION_KEY) || '',
    email: safeGet(EMAIL_KEY) || '',
    tab: 'office',
    meetingMode: safeGet(MODE_KEY) === 'meeting',
    turns: Number(safeGet(TURNS_KEY) || 4) || 4,
    feed: [],
    officeAcked: {},
    tidyBackup: null,
    timers: {},
    sending: false,
    lastError: ''
  };

  function $(id) { return document.getElementById(id); }

  function baseUrl() { return String(CFG.RELAY_BASE_URL || '').replace(/\/+$/, ''); }
  function isConfigured() { return !!baseUrl() && !!CFG.GOOGLE_CLIENT_ID; }

  /* ---------------- API ---------------- */
  function api(path, options) {
    options = options || {};
    if (!baseUrl()) return Promise.reject(new Error('RELAY_BASE_URL이 설정되지 않았어요.'));
    var headers = {};
    if (options.body) headers['Content-Type'] = 'application/json';
    if (state.session) headers.Authorization = 'Bearer ' + state.session;
    return fetch(baseUrl() + path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store'
    }).then(function (response) {
      if (response.status === 401) {
        signOut('세션이 만료됐어요. 다시 로그인해 주세요.');
        throw new Error('unauthorized');
      }
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          var detail = data && data.detail ? data.detail : 'HTTP ' + response.status;
          throw new Error(typeof detail === 'string' ? detail : '요청을 처리하지 못했어요.');
        }
        return data;
      });
    });
  }

  /* ---------------- 로그인 ---------------- */
  function showLoginError(message) {
    var box = $('login-error');
    box.textContent = message || '';
    box.classList.toggle('hidden', !message);
  }

  function signOut(message) {
    state.session = '';
    state.email = '';
    state.feed = [];
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(EMAIL_KEY);
    stopTimers();
    $('app-screen').classList.add('hidden');
    $('login-screen').classList.remove('hidden');
    showLoginError(message || '');
    if (window.google && google.accounts && google.accounts.id) {
      try { google.accounts.id.disableAutoSelect(); } catch (error) { /* noop */ }
    }
  }

  function startLogin() {
    if (!isConfigured()) {
      $('setup-note').classList.remove('hidden');
      $('gsi-button').classList.add('hidden');
      return;
    }
    var tries = 0;
    var timer = setInterval(function () {
      tries += 1;
      if (window.google && google.accounts && google.accounts.id) {
        clearInterval(timer);
        google.accounts.id.initialize({
          client_id: CFG.GOOGLE_CLIENT_ID,
          callback: onCredential,
          auto_select: false,
          cancel_on_tap_outside: true
        });
        google.accounts.id.renderButton($('gsi-button'), {
          theme: 'filled_black',
          size: 'large',
          shape: 'pill',
          text: 'signin_with',
          locale: 'ko'
        });
      } else if (tries > 40) {
        clearInterval(timer);
        showLoginError('Google 로그인을 불러오지 못했어요. 새로고침해 주세요.');
      }
    }, 250);
  }

  function onCredential(response) {
    showLoginError('');
    api('/api/auth/google', { method: 'POST', body: { credential: response.credential } })
      .then(function (data) {
        state.session = data.session_token;
        state.email = data.email || '';
        sessionStorage.setItem(SESSION_KEY, state.session);
        sessionStorage.setItem(EMAIL_KEY, state.email);
        enterApp();
      })
      .catch(function (error) {
        showLoginError(error.message === 'unauthorized' ? '허용되지 않은 계정이에요.' : error.message);
      });
  }

  function enterApp() {
    $('login-screen').classList.add('hidden');
    $('app-screen').classList.remove('hidden');
    $('who').textContent = state.email || '';
    applyModeUi();
    switchTab(state.tab);
  }

  /* ---------------- 탭 ---------------- */
  function switchTab(tab) {
    state.tab = tab;
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (button) {
      button.classList.toggle('active', button.getAttribute('data-tab') === tab);
    });
    $('tab-office').classList.toggle('hidden', tab !== 'office');
    $('tab-room').classList.toggle('hidden', tab !== 'room');
    stopTimers();
    if (tab === 'office') {
      refreshOffice();
      state.timers.office = setInterval(refreshOffice, POLL_OFFICE_MS);
    } else {
      refreshFeed();
      state.timers.room = setInterval(refreshFeed, POLL_ROOM_MS);
    }
  }

  function stopTimers() {
    if (state.timers.office) clearInterval(state.timers.office);
    if (state.timers.room) clearInterval(state.timers.room);
    state.timers = {};
  }

  /* ---------------- 데이터 ---------------- */
  function refreshFeed() {
    return api('/api/agent-chat/feed?limit=100')
      .then(function (data) {
        state.feed = data.items || [];
        renderRoom();
      })
      .catch(function (error) {
        if (error.message !== 'unauthorized') $('room-status').textContent = error.message;
      });
  }

  function refreshOffice() {
    return api('/api/agent-chat/feed?limit=100')
      .then(function (data) {
        state.feed = data.items || [];
        renderOffice();
      })
      .catch(function (error) {
        if (error.message !== 'unauthorized') $('office-status').textContent = error.message;
      });
  }

  /* ---------------- 공통 렌더 도우미 ---------------- */
  function laneOf(item) {
    return item.source === 'pickle' ? 'pickle' : 'muse';
  }

  function timeOf(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    var hours = date.getHours();
    var minutes = date.getMinutes();
    return (hours < 10 ? '0' : '') + hours + ':' + (minutes < 10 ? '0' : '') + minutes;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  var HEADER_RE = /^\[자동 회의 (\d+)\/(\d+)\] 주제:\s*([^\n]*)/;

  function parseMeeting(message) {
    var match = HEADER_RE.exec(message || '');
    if (!match) return null;
    return {
      turn: Number(match[1]),
      max: Number(match[2]),
      topic: (match[3] || '').trim(),
      rest: (message || '').slice(match[0].length).trim()
    };
  }

  /* ---------------- 채팅방 렌더 ---------------- */
  function bubble(lane, name, text, badgeText, time) {
    var row = el('div', 'msg ai from-' + lane);
    row.appendChild(el('div', 'avatar ' + lane, AVATARS[lane]));

    var col = el('div', 'msg-col');
    var nameRow = el('div', 'name-row');
    nameRow.appendChild(el('span', '', name));
    if (badgeText) nameRow.appendChild(el('span', 'turn-badge', badgeText));
    if (time) nameRow.appendChild(el('span', 'time', time));
    col.appendChild(nameRow);
    col.appendChild(el('div', 'bubble', text));
    row.appendChild(col);
    return row;
  }

  function myBubble(text, badgeText, time) {
    var row = el('div', 'msg me');
    row.appendChild(el('div', 'avatar me', AVATARS.me));

    var col = el('div', 'msg-col');
    var nameRow = el('div', 'name-row');
    nameRow.appendChild(el('span', '', '나'));
    if (badgeText) nameRow.appendChild(el('span', 'turn-badge', badgeText));
    if (time) nameRow.appendChild(el('span', 'time', time));
    col.appendChild(nameRow);
    col.appendChild(el('div', 'bubble', text));
    row.appendChild(col);
    return row;
  }

  function typingBubble(lane) {
    var row = el('div', 'msg ai from-' + lane);
    row.appendChild(el('div', 'avatar ' + lane, AVATARS[lane]));
    var col = el('div', 'msg-col');
    var nameRow = el('div', 'name-row');
    nameRow.appendChild(el('span', '', SHORT[lane]));
    col.appendChild(nameRow);
    var box = el('div', 'bubble');
    var dots = el('span', 'typing');
    dots.appendChild(el('span'));
    dots.appendChild(el('span'));
    dots.appendChild(el('span'));
    box.appendChild(dots);
    col.appendChild(box);
    row.appendChild(col);
    return row;
  }

  function relayBadge(meeting, lane) {
    var wrap = el('details', 'relay');
    var summary = el('summary');
    summary.textContent = '🤝 회의 ' + meeting.turn + '/' + meeting.max + ' · ' + SHORT[lane] + '에게 전달 중';
    wrap.appendChild(summary);
    if (meeting.rest) wrap.appendChild(el('div', 'relay-quote', meeting.rest));
    return wrap;
  }

  function renderRoom() {
    var feed = $('room-feed');
    var items = state.feed;
    feed.innerHTML = '';

    if (!items.length) {
      feed.appendChild(el('p', 'empty', '아직 대화가 없어요. 아래에 첫 질문을 남겨 보세요.'));
      $('room-status').textContent = '';
      return;
    }

    var hidden = 0;
    var visible = items;
    if (state.tidyBackup) {
      hidden = items.length - state.tidyBackup.length;
      visible = items.slice(-state.tidyBackup.length);
    }

    if (state.tidyBackup) {
      feed.appendChild(el('div', 'tidy-note', '앞 ' + hidden + '개를 접어 뒀어요'));
    }

    visible.forEach(function (item) {
      var lane = laneOf(item);
      var meeting = parseMeeting(item.message);

      if (!meeting) {
        feed.appendChild(myBubble(item.message, '', timeOf(item.created_at)));
      } else if (meeting.turn <= 1) {
        feed.appendChild(myBubble(meeting.topic || '(주제 없음)', '회의 ' + meeting.turn + '/' + meeting.max, timeOf(item.created_at)));
      } else {
        feed.appendChild(relayBadge(meeting, lane));
      }

      if (item.status === 'done' && item.reply) {
        var badge = meeting ? '회의 ' + meeting.turn + '/' + meeting.max : '';
        feed.appendChild(bubble(lane, LABELS[lane], item.reply, badge, timeOf(item.replied_at)));
      } else if (item.status === 'pending') {
        feed.appendChild(typingBubble(lane));
      }
    });

    updateRoomStatus(items);
    var scrollBottom = function () {
      feed.scrollTop = feed.scrollHeight;
      if (feed.lastElementChild) {
        try { feed.lastElementChild.scrollIntoView({ block: 'end' }); } catch (e) {}
      }
      window.scrollTo(0, document.documentElement.scrollHeight || document.body.scrollHeight);
    };
    requestAnimationFrame(scrollBottom);
    setTimeout(scrollBottom, 80);
  }

  function updateRoomStatus(items) {
    var pending = items.filter(function (item) { return item.status === 'pending'; });
    if (!pending.length) {
      $('room-status').textContent = '';
      return;
    }
    var target = pending[pending.length - 1];
    var lane = laneOf(target);
    var extra = lane === 'pickle' ? ' · 피클 AI는 5분마다 확인해요' : '';
    $('room-status').textContent = '다음 답변을 기다려요' + extra;
  }

  /* ---------------- 비서실 지시 렌더 ---------------- */
  function renderOffice() {
    var list = $('office-list');
    var items = state.feed.filter(function (item) { return !item.meeting_id; });
    list.innerHTML = '';
    $('office-empty').classList.toggle('hidden', items.length > 0);

    var toAck = [];

    items.forEach(function (item) {
      var lane = laneOf(item);
      var card = el('li', 'office-item');

      var head = el('div', 'office-head');
      head.appendChild(el('span', 'target-chip ' + lane, LABELS[lane]));
      head.appendChild(el('span', 'office-time', timeOf(item.created_at)));
      card.appendChild(head);

      card.appendChild(el('p', 'office-question', item.message));

      if (item.status === 'done' && item.reply) {
        var answer = el('p', 'office-answer', item.reply);
        card.appendChild(answer);
      } else {
        card.appendChild(el('p', 'waiting', lane === 'pickle' ? '답변을 기다려요 (5분마다 확인)' : '답변을 기다려요'));
      }

      list.appendChild(card);
      if (!item.acked && !state.officeAcked[item.id]) toAck.push(item.id);
    });

    var panel = $('tab-office');
    panel.scrollTop = panel.scrollHeight;

    if (toAck.length) {
      api('/api/muse-chat/ack', { method: 'POST', body: { ids: toAck } })
        .then(function () {
          toAck.forEach(function (id) { state.officeAcked[id] = true; });
        })
        .catch(function () { /* 다음 폴링에서 다시 시도 */ });
    }
  }

  /* ---------------- 입력 모드 ---------------- */
  function applyModeUi() {
    var meeting = state.meetingMode;
    $('mode-single').classList.toggle('active', !meeting);
    $('mode-meeting').classList.toggle('active', meeting);
    $('turn-pills').classList.toggle('hidden', !meeting);

    Array.prototype.forEach.call(document.querySelectorAll('.pill'), function (pill) {
      pill.classList.toggle('active', Number(pill.getAttribute('data-turns')) === state.turns);
    });

    if (meeting) {
      $('mode-hint').textContent = '뮤즈가 먼저 답하고, 피클 AI와 ' + state.turns + '턴 동안 번갈아 이야기해요.';
      $('room-input').placeholder = '회의 주제를 적어 주세요 (예: 12월 마케팅 계획)';
    } else {
      $('mode-hint').textContent = '한 번 묻고 한 번 답해요.';
      $('room-input').placeholder = '뮤즈에게 한 번 물어보기';
    }
  }

  /* ---------------- 보내기 ---------------- */
  function sendRoom() {
    var input = $('room-input');
    var text = input.value.trim();
    if (!text || state.sending) return;

    var body = state.meetingMode
      ? { message: text, source: 'web', meeting_turns: state.turns }
      : { message: text, source: 'agent-room', meeting_turns: 1 };

    state.sending = true;
    $('room-send').disabled = true;
    api('/api/muse-chat/send', { method: 'POST', body: body })
      .then(function () {
        input.value = '';
        return refreshFeed();
      })
      .catch(function (error) {
        if (error.message !== 'unauthorized') $('room-status').textContent = error.message;
      })
      .then(function () {
        state.sending = false;
        $('room-send').disabled = false;
      });
  }

  function sendOffice() {
    var input = $('office-input');
    var text = input.value.trim();
    if (!text || state.sending) return;

    var target = $('office-target').value;
    var body = {
      message: text,
      source: target === 'pickle' ? 'pickle' : 'web',
      meeting_turns: 1
    };

    state.sending = true;
    $('office-send').disabled = true;
    api('/api/muse-chat/send', { method: 'POST', body: body })
      .then(function () {
        input.value = '';
        return refreshOffice();
      })
      .catch(function (error) {
        if (error.message !== 'unauthorized') $('office-status').textContent = error.message;
      })
      .then(function () {
        state.sending = false;
        $('office-send').disabled = false;
      });
  }

  /* ---------------- 이벤트 ---------------- */
  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (button) {
      button.addEventListener('click', function () { switchTab(button.getAttribute('data-tab')); });
    });

    $('logout').addEventListener('click', function () { signOut(''); });

    $('mode-single').addEventListener('click', function () {
      state.meetingMode = false;
      safeSet(MODE_KEY, 'single');
      applyModeUi();
    });

    $('mode-meeting').addEventListener('click', function () {
      state.meetingMode = true;
      safeSet(MODE_KEY, 'meeting');
      applyModeUi();
    });

    Array.prototype.forEach.call(document.querySelectorAll('.pill'), function (pill) {
      pill.addEventListener('click', function () {
        state.turns = Number(pill.getAttribute('data-turns')) || 4;
        safeSet(TURNS_KEY, String(state.turns));
        applyModeUi();
      });
    });

    $('room-send').addEventListener('click', sendRoom);
    $('office-send').addEventListener('click', sendOffice);

    [$('room-input'), $('office-input')].forEach(function (field) {
      field.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          if (field === $('room-input')) sendRoom(); else sendOffice();
        }
      });
    });

    $('office-target').value = sessionStorage.getItem(TARGET_KEY) || 'pickle';
    $('office-target').addEventListener('change', function () {
      sessionStorage.setItem(TARGET_KEY, $('office-target').value);
    });

    $('tidy').addEventListener('click', function () {
      if (state.tidyBackup) return;
      var keep = Math.min(6, state.feed.length);
      state.tidyBackup = state.feed.slice(-keep);
      $('tidy').classList.add('hidden');
      $('untidy').classList.remove('hidden');
      renderRoom();
    });

    $('untidy').addEventListener('click', function () {
      state.tidyBackup = null;
      $('tidy').classList.remove('hidden');
      $('untidy').classList.add('hidden');
      renderRoom();
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible' || !state.session) return;
      if (state.tab === 'room') refreshFeed(); else refreshOffice();
    });
  }

  /* ---------------- 시작 ---------------- */
  function boot() {
    bind();
    applyModeUi();
    if (!isConfigured()) {
      startLogin();
      return;
    }
    if (state.session) {
      $('login-screen').classList.add('hidden');
      $('app-screen').classList.remove('hidden');
      $('who').textContent = state.email || '';
      api('/api/agent-chat/feed?limit=5')
        .then(function () { enterApp(); })
        .catch(function () { signOut('세션이 만료됐어요. 다시 로그인해 주세요.'); });
    }
    startLogin();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
