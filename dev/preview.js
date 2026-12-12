/* 미리보기용 가짜 데이터 · 가짜 통신 (배포 화면에서는 로드되지 않습니다)
 * 390px 레이아웃 검증과 시연을 위한 파일이며 비밀값은 없습니다.
 */
(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const showLogin = params.get('screen') === 'login';
  const now = Date.now();
  const iso = (secondsAgo) => new Date(now - secondsAgo * 1000).toISOString();

  const meetingId = 'preview-meeting-1';

  const items = [
    {
      id: 'q1',
      message: '이번 주 금요일 도량 예약 오픈 준비 체크리스트 만들어 줘',
      source: 'web',
      status: 'done',
      reply: '예약 오픈 전날까지 확인할 것: ① 도량 예약 페이지 로그인 상태 ② 결제 카드 한도 ③ 오픈 시각 10:00 알람. 오픈 5분 전에 함께 대기할게요.',
      created_at: iso(5400),
      replied_at: iso(5350),
      acked: true,
      meeting_id: null,
      topic: null,
      turn_index: null,
      max_turns: null,
      turns_left: null
    },
    {
      id: 'meet1',
      message: '[자동 회의 1/4] 1월 주말 도량 예약 오픈 준비',
      source: 'agent-room',
      status: 'done',
      reply: '1월 주말 예약은 12/15 10:00에 열립니다. 오픈 3분 전 로그인, 인원 2명, 18:00 슬롯을 1순위로 준비하는 게 좋겠어요.',
      created_at: iso(3600),
      replied_at: iso(3480),
      acked: true,
      meeting_id: meetingId,
      topic: '1월 주말 도량 예약 오픈 준비',
      turn_index: 1,
      max_turns: 4,
      turns_left: 3
    },
    {
      id: 'meet2',
      message: '[자동 회의 2/4] 1월 주말 도량 예약 오픈 준비\n\n메타 뮤즈의 직전 답변:\n"1월 주말 예약은 12/15 10:00에 열립니다..."\n\n피클AI, 이어서 답해 주세요. (남은 턴 2)',
      source: 'pickle',
      status: 'done',
      reply: '실행 관점에서는 오픈 전날 미리 로그인해 두고, 카드 정보를 저장해 두는 게 안전합니다. 오픈 시각에 알림을 걸어 둘게요.',
      created_at: iso(3420),
      replied_at: iso(3300),
      acked: true,
      meeting_id: meetingId,
      topic: '1월 주말 도량 예약 오픈 준비',
      turn_index: 2,
      max_turns: 4,
      turns_left: 2
    },
    {
      id: 'meet3',
      message: '[자동 회의 3/4] 1월 주말 도량 예약 오픈 준비\n\n피클AI의 직전 답변:\n"실행 관점에서는..."\n\n메타 뮤즈, 이어서 답해 주세요. (남은 턴 1)',
      source: 'agent-room',
      status: 'done',
      reply: '예약이 열리면 2인·18:00을 먼저 잡고, 실패하면 19:00으로 넘어가는 순서를 정해 두겠습니다.',
      created_at: iso(3240),
      replied_at: iso(3120),
      acked: false,
      meeting_id: meetingId,
      topic: '1월 주말 도량 예약 오픈 준비',
      turn_index: 3,
      max_turns: 4,
      turns_left: 1
    },
    {
      id: 'meet4',
      message: '[자동 회의 4/4] 1월 주말 도량 예약 오픈 준비\n\n메타 뮤즈의 직전 답변:\n"예약이 열리면 2인·18:00을..."\n\n피클AI, 이어서 답해 주세요. (남은 턴 0)',
      source: 'pickle',
      status: 'pending',
      reply: null,
      created_at: iso(3060),
      replied_at: null,
      acked: false,
      meeting_id: meetingId,
      topic: '1월 주말 도량 예약 오픈 준비',
      turn_index: 4,
      max_turns: 4,
      turns_left: 0
    }
  ];

  const mine = ['q1', 'meet1'];
  try {
    sessionStorage.setItem('aio.mine', JSON.stringify(mine));
    if (params.get('tab') === 'chat') {
      sessionStorage.setItem('aio.mode', 'meeting');
      sessionStorage.setItem('aio.turns', '4');
    } else {
      sessionStorage.setItem('aio.mode', 'single');
    }
  } catch (error) {
    /* ignore */
  }

  function json(status, body) {
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status: status,
      json: function () { return Promise.resolve(body); }
    });
  }

  function makeItem(payload) {
    const turns = Number(payload.meeting_turns) || 1;
    return {
      id: 'preview-' + String(Date.now()),
      message: payload.message,
      source: turns >= 2 ? 'agent-room' : (payload.source || 'web'),
      status: 'pending',
      reply: null,
      created_at: new Date().toISOString(),
      replied_at: null,
      acked: false,
      meeting_id: turns >= 2 ? 'preview-meeting-' + Date.now() : null,
      topic: turns >= 2 ? payload.message.split('\n')[0] : null,
      turn_index: turns >= 2 ? 1 : null,
      max_turns: turns >= 2 ? turns : null,
      turns_left: turns >= 2 ? turns - 1 : null
    };
  }

  const store = { items: items.slice() };
  const calls = [];
  const failMode = params.get('fail');

  function mockFetch(url, init) {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    const method = (init && init.method) || 'GET';
    let parsed = null;
    try {
      parsed = init && init.body ? JSON.parse(init.body) : null;
    } catch (error) {
      parsed = null;
    }
    calls.push({ path: path, method: method, body: parsed });
    if (failMode === '401') {
      return json(401, { ok: false, error: 'session_expired' });
    }
    if (path === '/api/agent-chat/feed') return json(200, { ok: true, items: store.items.slice(), count: store.items.length });
    if (path === '/api/muse-chat/ack') {
      const body = init && init.body ? JSON.parse(init.body) : { ids: [] };
      return json(200, { ok: true, acked: (body.ids || []).length, items: [] });
    }
    if (path === '/api/muse-chat/send' && method === 'POST') {
      const body = init && init.body ? JSON.parse(init.body) : {};
      const item = makeItem(body);
      store.items.push(item);
      return json(201, { ok: true, item: item, meeting: null });
    }
    if (path === '/api/auth/google') {
      return json(200, { ok: true, session_token: 'preview-token', email: 'ert8299@gmail.com', expires_at: Math.floor(Date.now() / 1000) + 86400 });
    }
    return json(404, { ok: false, error: 'not_found' });
  }

  window.__AIO_PREVIEW__ = {
    showLogin: showLogin,
    calls: calls,
    session: showLogin ? null : { token: 'preview-token', email: 'ert8299@gmail.com', expires_at: Math.floor(Date.now() / 1000) + 86400 },
    fetch: mockFetch
  };
})();
