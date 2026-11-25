# 뒷삭 레이더 (SNS Unfollower Radar)

SNS에서 **비맞팔 · 새로 뒷삭(언팔로우)한 계정 · 상대만 팔로우한 계정**을 찾아주는
크롬 확장프로그램(MV3)과, 애드센스 수익화용 **동반 웹 리포트 페이지** 세트입니다.

지원 플랫폼: **Threads · Instagram · X(Twitter) · Facebook**

> 모든 비교는 사용자의 브라우저 안에서만 실행됩니다. 계정 목록·결과를 서버로 보내지 않습니다.
> Meta · Google · X와 무관한 독립 도구입니다.

---

## 1. 폴더 구성

```
sns-unfollower-radar/
├─ extension/                     ← 크롬 확장프로그램 (Manifest V3, 빌드 불필요)
│  ├─ manifest.json
│  ├─ background.js               서비스 워커: 스캔 오케스트레이션 · 스냅샷 · 결과 저장
│  ├─ popup.html / popup.css / popup.js
│  ├─ options/                    설정(리포트 도메인, 요청 지연)
│  ├─ content/
│  │  ├─ bridge.js                ISOLATED world ↔ 확장프로그램 메시지 릴레이
│  │  ├─ collector.js             MAIN world 수집 러너 (API → DOM 폴백)
│  │  └─ dom.js                   DOM 스크롤 폴백 수집기 (공용)
│  ├─ platforms/
│  │  ├─ threads.js               friendships API + 모달 DOM 수집
│  │  ├─ instagram.js             friendships API + 모달 DOM 수집
│  │  ├─ x.js                     목록 페이지 DOM 수집
│  │  └─ facebook.js              목록 페이지 DOM 수집 (베스트 에포트)
│  ├─ lib/                        lz.js · compare.js · csv.js · util.js
│  └─ icons/
├─ web-report/                    ← 동반 웹 리포트 (순수 HTML/CSS/JS, 빌드 불필요)
│  ├─ index.html · styles.css · app.js
│  ├─ lib/                        lz.js · compare.js · csv.js · zip.js · parsers.js
│  ├─ privacy.html · 404.html
│  ├─ robots.txt · sitemap.xml · ads.txt
│  └─ favicon.svg · og-image.png
├─ ADSENSE_SETUP.md               애드센스 교체 위치·심사 체크리스트
├─ STORE_LISTING.md               크롬 웹스토어 제출 문구·권한 사유 초안
├─ PRIVACY.md                     개인정보처리방침(초안)
└─ tools/                         개발용 검사 스크립트(배포에는 불필요)
```

배포용 압축 파일은 `downloads/`에 생성되어 있습니다.

- `downloads/sns-unfollower-radar-extension.zip` → 크롬에 그대로 로드
- `downloads/sns-unfollower-radar-web.zip` → 웹 호스팅에 그대로 업로드

---

## 2. 크롬 확장프로그램 설치

### 2-1. 로컬에서 바로 쓰기 (개발자 모드)

1. `chrome://extensions` 접속 → 우측 상단 **개발자 모드** 켜기
2. **압축해제된 확장 프로그램을 로드** 클릭 → `extension/` 폴더 선택
3. Threads/Instagram/X/Facebook에 로그인한 탭에서 확장 아이콘 클릭
4. 플랫폼과 계정 핸들이 자동 인식되면 **스캔 시작**

### 2-2. Chrome 웹스토어 제출

1. `extension/` 폴더를 ZIP으로 압축 (루트에 `manifest.json`이 오도록)
2. [Chrome Web Store 개발자 콘솔](https://chrome.google.com/webstore/devconsole) → 새 항목
3. 심사용 설명에 아래를 명시하면 통과에 도움이 됩니다.
   - 단일 목적: 사용자 본인의 팔로워/팔로잉 목록 비교
   - 원격 코드 없음, 외부 서버 전송 없음, 계정 인증 정보 수집 없음
   - `storage / scripting / tabs` 권한 사용 이유
4. 개인정보처리방침 URL에는 `PRIVACY.md`를 웹에 올린 주소를 넣으세요.

> `scripting` + `host_permissions` 조합은 “로그인된 페이지에서 본인 목록을 읽기” 위해 필요합니다.
> 심사에서 문제가 되면 `activeTab`만 남기고 사용자가 팝업을 열 때 주입하는 현재 방식이 가장 안전합니다(이미 그렇게 동작).

---

## 3. 동작 방식

```
[팝업] 스캔 시작
   → [서비스 워커] 대상 탭을 프로필/목록 페이지로 이동
   → [MAIN world] platforms/<platform>.js 실행
        ├─ 1순위: API (로그인 쿠키 사용, 800~1500ms 랜덤 지연 + 재시도)
        └─ 2순위: DOM 폴백 — 목록 모달/페이지를 끝까지 스크롤하며 계정 수집
   → [ISOLATED bridge] window.postMessage → chrome.runtime
   → [서비스 워커] 결과 누적 · 스냅샷 비교 · chrome.storage.local 저장
   → [팝업] 카드 3개 + 검색 + CSV + “웹 리포트에서 크게 보기”
```

### 결과 3종

| 구분 | 의미 | 계산 |
|---|---|---|
| **비맞팔** | 내가 팔로우하는데 상대는 나를 팔로우하지 않음 | `following − followers` |
| **새로 뒷삭** | 직전 스캔 대비 팔로워에서 사라진 계정 | `prev.followers − followers` |
| **상대만 팔로우** | 나를 팔로우하는데 내가 팔로우하지 않음 | `followers − following` |

- 스냅샷은 `chrome.storage.local`의 `snap:<platform>:<handle>` 키에 저장됩니다.
- **부분 수집(중단·오류·불완전 응답)일 때는 스냅샷을 덮어쓰지 않습니다.** 잘못된 “뒷삭”이 찍히는 것을 막기 위해서입니다.
- 설정의 “저장된 스냅샷 모두 삭제”로 초기화할 수 있습니다.

### 안전 장치

- 요청·스크롤 사이 **랜덤 지연(기본 800~1500ms)**, 설정에서 조절 가능
- 429(레이트리밑) 응답 시 4~7초 대기 후 재시도, 최대 2회
- **중단 버튼** — 수집 즉시 정지, 이미 모은 부분만 결과로 표시
- **2분 무응답 워치독** — 페이지가 멈추면 자동 종료
- 목록이 비정상으로 적으면 오류를 띄우고 스냅샷을 갱신하지 않음
- **부분 수집이면 뒷삭 비교를 하지 않음** — 오류·중단·미완료 수집에서는 “빠진 계정”이 수집 누락인지 실제 뒷삭인지 구분할 수 없기 때문
- **급감 확인** — 직전 대비 팔로워가 한 번에 10명 이상이면서 10% 이상 줄면 “확인 필요”로 표시하고 스냅샷을 유지. 다시 스캔해 비슷한 수가 나오면 그때 확정
- **목록 끝 판정** — 스크롤해도 변화가 없는 상태가 8초 이상 이어져야 끝으로 보고, 라운드 상한에서 멈추면 미완료로 처리
- 팔로워와 팔로잉이 똑같은 목록으로 수집되면(목록 전환 실패) 미완료로 처리
- Instagram·Threads는 로그인된 계정과 입력한 핸들이 다르면 스캔을 중단 (확인 요청이 실패하면 그대로 진행)

---

## 4. 웹 리포트 (`web-report/`)

빌드 도구 없이 그대로 올리는 정적 사이트입니다.

### 4-1. 배포

- **GitHub Pages**: 저장소에 `web-report/` 내용을 올리고 Pages 활성화
- **Cloudflare Pages / Netlify / Vercel**: 루트 디렉터리를 `web-report`로 지정 (빌드 명령 없음)
- **자체 도메인**: 예) `www.wildeconforce.com/unfollower-report` 에 업로드
- 올린 뒤 확장프로그램 **설정 → 리포트 도메인 URL**을 같은 주소로 바꾸면 “크게 보기”가 연결됩니다.
- `index.html`·`privacy.html`·`404.html`의 스크립트·스타일 경로는 현재 배포 위치에 맞춰 **`/unfollower-report/`로 시작하는 절대 경로**입니다. 다른 경로에 올리려면 이 접두어를 함께 바꿔야 합니다(파일을 더블클릭해 여는 방식으로는 동작하지 않습니다).

### 4-2. 기능

| 기능 | 설명 |
|---|---|
| `#report=` 수신 | 확장프로그램이 압축(LZ-string, URI-safe)해 붙인 데이터를 즉시 해석하고, 렌더 후 주소창에서 지움 |
| 파일 드래그&드롭 | Meta(Instagram·Facebook)·X의 “내 정보 다운로드” **ZIP 그대로** 지원 |
| ZIP 내부 파싱 | 중앙 디렉터리만 읽고 필요한 `followers*.json`, `following*.json`, `follower.js` 등만 추출. 32MB 이상은 파일 전체를 메모리에 올리지 않고 필요한 구간만 읽음 (4GB 초과 ZIP64는 미지원) |
| 스냅샷 비교 | 브라우저 `localStorage`에 직전 분석을 저장 → 다음 분석에서 “새로 뒷삭” 계산 |
| 검색·정렬·페이지 | 50/100/200개 단위, 핸들·이름 정렬 |
| CSV | 4개 그룹 전체를 Excel 호환(UTF-8 BOM) CSV로 내려받기 |
| 데모 | “데모 데이터로 체험하기” — 실제 계정 없이 전체 UI 체험(심사에도 유리) |

### 4-3. 파일 형식 호환

- **Instagram / Facebook / Threads(Meta 계정 센터)**: `followers_and_following/followers_1.json`, `following.json`, `profile_information/profile_information.json`
- **X**: `data/follower.js`, `data/following.js`, `data/account.js`
  - X 아카이브에는 화면 이름이 없고 **계정 ID**만 들어 있습니다. 이 경우 `ID 123456789` 형태로 표시되고 링크는 `x.com/i/user/…`로 연결됩니다. 집합 비교는 ID 기준이라 정확합니다.
- **이 도구의 확장프로그램 JSON**: `{v:1, p, me, at, fr:[[handle,name]], fo:[[…]]}`

### 4-4. 애드센스

`web-report/app.js` 맨 위 `ADS_CONFIG` **한 곳만** 고치면 됩니다.

```js
const ADS_CONFIG = {
  client: 'ca-pub-XXXXXXXXXXXXXXXX',
  slots: { top: '…', infeed: '…', side: '…' }
};
```

자세한 절차와 심사 체크리스트는 `ADSENSE_SETUP.md`를 보세요.
값을 채우기 전에는 점선 “광고 영역” 미리보기 박스가 표시됩니다(실서비스에서는 값만 채우면 실제 광고로 교체).

### 4-5. 쿠팡파트너스 배너

`web-report/app.js` 맨 위 `COUPANG_CONFIG` 한 곳에서 제어합니다. 배너 카드는 **결과 영역 하단**과 **우측 사이드바** 두 곳에 표시됩니다.

- `linkUrl` — 파트너스 짧은 링크(`https://link.coupang.com/a/…`)로 교체 (현재 `YOUR_PARTNERS_ID` 자리표시자)
- `iframeUrl` — 다이나믹 배너 주소를 넣으면 반응형 iframe으로, 비우면 추천 카드로 표시
- `disclosureText` — 쿠팡파트너스 필수 대가성 문구. 카드에 항상 노출되며 지우지 마세요.
- `enabled: false` 로 두면 두 위치 모두 숨김
- 주소가 플레이스홀더이거나 `https:`가 아니면 **카드가 방문자에게 노출되지 않습니다**. 레이아웃 확인은 `…/unfollower-report/?coupang=preview` 로 하세요.

---

## 5. 개발·검증 도구 (`tools/`)

이 환경에는 Node.js가 없어 `node --check` 대신 **esprima 파서 + quickjs 엔진**으로 모든 JS를 검사합니다.

```bash
# 준비 (시스템 파이썬에서 설치가 실패하면 가상환경을 쓰세요)
python3 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt

# 전체 검사 + 테스트 (204개 항목)
.venv/bin/python tools/run_tests.py

# 구문만 빠르게 검사 (node --check 대체)
python3 tools/check_js.py extension/*.js extension/lib/*.js extension/platforms/*.js \
  extension/content/*.js web-report/app.js web-report/lib/*.js
```

`tools/run_tests.py`가 확인하는 것:

1. **구문 검사** — esprima 파서 + quickjs 엔진 컴파일 (20개 파일)
2. **단위 테스트** — LZ 압축 왕복(참조 구현 lz-string과 상호운용 확인), 비교/스냅샷 diff, CSV 이스케이프
3. **ZIP end-to-end** — 실제 ZIP 바이트를 만들어 중앙 디렉터리 파싱·무압축/압축 해제·파서 연결까지 검증
4. **웹 리포트 app.js** — `index.html`의 실제 id/class로 만든 DOM에서 데모·탭·검색·페이지네이션·CSV·`#report=` 수신·파일 드롭 실행
5. **팝업** — `chrome.*` 모의 객체로 자동 감지·결과 렌더·스캔/중단 메시지·CSV·리포트 링크 생성
6. **통합** — 팝업이 만든 `#report=` 링크를 웹 리포트가 같은 수치로 렌더하는지 확인
7. **서비스 워커** — 스캔 오케스트레이션(정상/뒷삭 비교/오류/중단)을 메시지 시뮬레이션으로 검증
8. **정적 검사** — HTML 태그 균형, id 참조, manifest·아이콘·CSS 무결성
9. **해시·오류 처리** — 깨진/빈/대용량(5,000계정) `#report=` 링크, XSS 입력, CSV 수식 삽입, 스냅샷 계정 범위

### 5-1. 실제 브라우저 검증 (선택)

`tools/run_tests.py` 는 DOM 셰임 위에서 로직을 돌립니다. 실제 레이아웃(가로 넘침·스티키 헤더·탭 타깃 크기)까지 보려면 Chromium + Playwright 로 1440×900 / 390×844 / 360×640 / 430×932 뷰포트를 렌더해 확인합니다(이 저장소에는 포함되지 않는 일회성 점검 스크립트).

### 5-2. 브라우저 E2E (`tools/e2e/`)

Node.js + Playwright + Chromium 이 있는 환경에서 실행합니다.

```bash
node tools/e2e/extension.e2e.js   # 확장을 실제 Chromium 에 로드해 스캔 (약 5분)
node tools/e2e/web.e2e.js         # 웹 리포트를 배포 경로 그대로 띄워 검증
```

- `extension.e2e.js` — x.com·threads.com 을 목(mock) 페이지로 바꿔 실제 서비스 워커·주입 스크립트로 스캔합니다. 로딩이 잠깐 멈췄다 재개되는 경우, 완전히 멈추는 경우(급감 확인), 실제로 줄어든 경우(2회차 확정), 부분 수집, Threads 팔로워/팔로잉 탭 전환을 검증합니다.
- `web.e2e.js` — `#report=` 링크 렌더와 주소창 정리, 악성 링크, 5,000계정 링크, Instagram ZIP(threads 폴더 포함·HTML 형식·구간 읽기)을 검증합니다.
- 목 페이지는 실제 SNS 화면 구조를 단순화한 것입니다. 실제 사이트에서의 동작은 로그인된 브라우저에서 따로 확인해야 합니다.

`tools/`는 배포 ZIP에 포함하지 않아도 됩니다.

---

## 6. 실제 한계 (꼭 읽어 주세요)

플랫폼은 로그인 상태·지역·실험 그룹에 따라 DOM과 API가 수시로 바뀝니다. 이 도구는 그 변화를 **전제로** 설계했습니다.

1. **API는 보조 수단입니다.** Threads/Instagram의 `friendships` 엔드포인트는 응답 형식이 자주 바뀌고, 계정 상태에 따라 401/429를 돌려줍니다. 그래서 실패하면 자동으로 **DOM 스크롤 폴백**으로 넘어갑니다.
2. **DOM 폴백은 화면에 그려진 만큼만** 읽습니다. 지연 로딩이 매우 느리거나 “더 보기”를 눌러야 하는 UI(특히 Facebook)는 일부만 수집될 수 있습니다. 이때는 부분 수집으로 표시되고 스냅샷이 갱신되지 않습니다.
3. **X는 API를 쓰지 않습니다.** 웹 GraphQL의 `queryId`·베어러 토큰이 자주 바뀌어 유지비가 큽니다. 대신 팔로워/팔로잉 목록 페이지를 스크롤합니다(가상 스크롤이라 끝까지 스크롤해야 전체가 잡힙니다).
4. **Facebook은 베스트 에포트**입니다. 팔로워 목록이 비공개면 수집되지 않습니다(정상 동작).
5. **Threads는 모달 UI**를 엽니다. 프로필 페이지에서 실행해야 하며, 언어 설정에 따라 “팔로워/팔로잉” 텍스트 매칭이 달라질 수 있습니다.
6. **스냅샷은 기기별**입니다. 확장프로그램은 `chrome.storage.local`, 웹은 `localStorage`라 서로 공유되지 않습니다.
7. **URL 공유 링크에는 데이터가 들어 있습니다.** 결과를 링크로 보내면 상대가 팔로워 목록을 볼 수 있으니 주의 안내가 필요합니다(페이지에 명시됨).
8. **플랫폼 약관**을 존중하세요. 과도한 자동 요청은 계정 제한으로 이어질 수 있어 기본 지연을 넉넉히 두었습니다.

### 유지보수 체크리스트 (깨졌을 때)

| 증상 | 확인할 파일 |
|---|---|
| “목록을 열지 못했습니다” (Threads/IG) | `platforms/*.js`의 `prepare()` 텍스트/셀렉터 |
| API 응답 오류 | `platforms/*.js`의 `apiCollect()` 헤더·응답 키 |
| 계정이 절반만 수집됨 | `content/dom.js`의 `scrollToEnd`(settleRounds·delay) |
| 핸들 자동 인식 실패 | `popup.js`의 `parseHandle()` — 팝업에서 직접 입력해도 됩니다 |

---

## 7. 라이선스·고지

- 코드: 자유롭게 수정·배포 가능 (별도 라이선스 파일을 원하면 MIT로 지정하세요).
- “Threads”, “Instagram”, “Facebook”, “X”는 각 사의 상표이며, 이 도구는 각 사와 제휴 관계가 없습니다.
