/* AI 비서실 프론트 설정 — 비밀값은 여기에 절대 넣지 않습니다.
 *
 * GOOGLE_CLIENT_ID : Google Cloud Console > 사용자 인증 정보 > OAuth 2.0 클라이언트 ID(웹 애플리케이션)
 *                    승인된 JavaScript 원본에 이 페이지의 도메인(예: https://아이디.github.io)을 등록하세요.
 * RELAY_BASE_URL   : Render에 배포한 ai-office-relay 주소 (끝에 / 없이)
 *
 * 이 두 값은 공개되어도 되는 값입니다. RELAY_SHARED_KEY 같은 공용 키는 절대 넣지 마세요.
 */
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "676972262302-7vc1fk5k4k91vkvf5p4a3pkglu149djl.apps.googleusercontent.com",
  RELAY_BASE_URL: "https://ai-office-relay-xua8.onrender.com"
};
