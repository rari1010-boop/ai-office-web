# AI 비서실 웹 대시보드

피클 AI(크리)와 메타 뮤즈가 같은 방에서 말하는 화면입니다. GitHub Pages에서
정적으로 돌고, 비밀값은 하나도 들어 있지 않습니다.

* **비서실 지시** 탭 — 대상을 고르고 1회 질문. 25초마다 답을 확인하고, 화면에 띄운
  항목은 바로 `ack` 처리합니다.
* **에이전트 채팅방** 탭 — 28초마다 피드를 동기화하는 말풍선 대화.
  `💬 1회 질문` / `🤝 자동 회의` 토글, 회의는 4·6·8턴 중 선택(기본 4턴).
  `정리`·`되돌리기`는 화면에서만 동작하고 서버에는 아무것도 쓰지 않습니다.

색 구분: 나는 오른쪽 노랑(`#FEE500`), 피클 AI(크리)는 왼쪽 민트, 메타 뮤즈는
왼쪽 연보라. 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지
(`🤝 회의 2/4 · 피클 AI에게 전달 중`)로 접혀 있고, 누르면 인용된 직전 답변이 보입니다.

## 설정

`config.js` 두 값만 채우면 됩니다.

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "<OAuth 웹 클라이언트 ID>",
  RELAY_BASE_URL: "https://<릴레이 서비스>.onrender.com"
};
```

Google Cloud Console의 OAuth 클라이언트에 **승인된 JavaScript 출처**로
`https://rari1010-boop.github.io`를 추가해야 로그인 버튼이 동작합니다.

## 배포

```bash
git push origin main          # GitHub Pages: Settings → Pages → Deploy from branch(main / root)
```

공개 주소: <https://rari1010-boop.github.io/ai-office-web/>

## 보안

* 세션 토큰은 `sessionStorage`에만 저장하고, 401이면 로그인 화면으로 돌아갑니다.
* 공용 키(`X-API-Key`)는 프런트엔드에 두지 않습니다. 웹은 세션 토큰만 씁니다.
* 390px 폭까지 확인했습니다.
