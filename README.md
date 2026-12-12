# AI Office 웹 — 비서실 지시 · 에이전트 채팅방

GitHub Pages에 그대로 올리는 **정적 프론트엔드**입니다(빌드 없음, npm 없음).
Google 로그인 게이트를 지나면 두 탭이 나옵니다.

- **비서실 지시**: 대상(메타 뮤즈/피클AI)을 고르고 1회 질문 → 25초마다 새 답변 확인, 화면에 띄우면 즉시 ack
- **에이전트 채팅방**: 28초마다 피드 동기화, 말풍선 대화, `정리`·`되돌리기`는 이 화면에서만

## 파일

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면 골격(로그인 게이트 + 탭 2개) |
| `styles.css` | 모바일 390px 우선 스타일 |
| `app.js` | 로그인·폴링·렌더링·전송 로직 |
| `config.js` | **사람이 채우는 값 2개**(`GOOGLE_CLIENT_ID`, `RELAY_BASE_URL`) |
| `dev/preview.html`, `dev/preview.js` | 가짜 데이터로 화면을 확인하는 미리보기(배포해도 비밀값 없음) |
| `dev/mobile-check.html` | 390px 확인용 iframe 래퍼 |

## 채워야 할 값

```js
// config.js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "1234567890-abc.apps.googleusercontent.com",
  RELAY_BASE_URL: "https://ai-office-relay.onrender.com"
};
```

- `GOOGLE_CLIENT_ID`는 릴레이 서버의 `GOOGLE_CLIENT_ID`와 **같은 값**이어야 합니다.
- Google Cloud Console의 **승인된 JavaScript 원본**에 이 페이지 도메인(`https://아이디.github.io`)을 등록해야 로그인 버튼이 동작합니다.
- **`RELAY_SHARED_KEY` 같은 비밀값은 절대 여기에 넣지 않습니다.** 프론트엔드는 세션 토큰만 씁니다.

## GitHub Pages 배포

1. 이 폴더를 **Public** 저장소로 push 합니다. (Private 저장소는 Pages 유료 플랜)
2. 저장소 → **Settings → Pages → Build and deployment → Source: Deploy from a branch → `main` / `root`** 저장.
3. `https://<아이디>.github.io/<저장소>/` 로 열립니다. (`config.js`의 오리진과 정확히 일치해야 합니다.)
4. 로그인 후 `ALLOWED_EMAILS`에 들어 있는 계정만 통과합니다.

## 동작 규칙

- **세션**: `POST /api/auth/google` → 받은 토큰을 `sessionStorage`에만 저장. 만료(24시간)되거나 API가 **401**을 돌려주면 세션을 지우고 로그인 화면으로 돌아갑니다.
- **3인 구분**
  - 나: 오른쪽 노랑(`#FEE500`)
  - 피클AI: 왼쪽 민트, 아바타 `피`
  - 메타 뮤즈: 왼쪽 연보라, 아바타 `뮤`
  - 1턴 머리말 `[자동 회의 n/m] 주제:`는 떼고 주제만 보여 줍니다.
  - 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지(`🤝 회의 2/4 · 피클AI에게 전달 중`)로 접어 보여 줍니다(펼치기 없음).
- **입력창 위 토글**: `💬 1회 질문` / `🤝 자동 회의`. 회의를 켜면 `4턴` / `6턴` / `8턴` 알약(기본 4턴)이 뜨고 고른 값이 `meeting_turns`로 전송됩니다. 선택은 `sessionStorage`에 저장되고 안내 문구·placeholder가 턴 수에 맞게 바뀝니다.
- **메시지마다** `회의 n/N` 배지, 상태 줄에는 `다음 답변을 기다려요 · 회의 n/N`.
- **정리 / 되돌리기**: 완료된 메시지를 화면에서 접어 두고(서버 데이터는 그대로), 마지막 정리를 한 단계 되돌립니다. 채팅방 탭에서만 노출됩니다.
- **에러**: 429는 "잠시 뒤 다시", 422는 "입력 값 확인", 네트워크 실패는 연결 안내 토스트.

## 로컬에서 보기

```bash
cd ai-office-web
python3 -m http.server 8766
# http://127.0.0.1:8766/dev/preview.html            (비서실 지시 탭)
# http://127.0.0.1:8766/dev/preview.html?tab=chat   (채팅방 탭)
# http://127.0.0.1:8766/dev/preview.html?screen=login
```

미리보기는 `window.__AIO_PREVIEW__`로 통신을 가짜로 바꿔 끼웁니다. 실제 서버에 붙이려면 `config.js`를 채우고 `index.html`을 여세요
(`127.0.0.1`은 릴레이의 `ALLOWED_ORIGINS`에 넣어야 CORS가 통과합니다).

## 390px 확인

Chromium을 390×844 뷰포트로 띄워 렌더링했습니다.

- `document.documentElement.scrollWidth == 390` → **가로 스크롤 없음**
- 화면 밖으로 넘친 요소 **0개**(모든 요소의 `right ≤ 390`)
- 앱 셸 높이가 `100dvh`에 맞고, 대화 목록만 스크롤(`chatListScrolls: true`), 입력창·상태 줄은 하단 고정
- 확인 화면: 로그인 게이트 / 비서실 지시 / 에이전트 채팅방(자동 회의 4/4 진행 중)
