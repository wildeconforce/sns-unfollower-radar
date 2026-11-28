# 애드센스 설정 가이드 — 뒷삭 레이더 웹 리포트

이 문서는 `web-report/`를 실제 수익화 페이지로 바꾸는 절차입니다.
**코드에서 고칠 곳은 `web-report/app.js`의 `ADS_CONFIG`(애드센스)와 `COUPANG_CONFIG`(쿠팡파트너스) 두 곳뿐입니다.**

---

## 1. 준비물

1. Google 계정 + **AdSense 계정** (승인 전에도 신청 가능)
2. 웹 리포트를 올릴 **도메인** (예: `www.wildeconforce.com`)
   - AdSense는 `github.io`, `pages.dev` 같은 공유 하위 도메인도 심사는 가능하지만,
     **소유 도메인**이 승인·수익 면에서 안정적입니다.
3. 사이트에 들어갈 **콘텐츠**(이 저장소의 `index.html`에 이미 포함: 소개·사용법·FAQ·개인정보)

---

## 2. 교체 위치 (한눈에)

`web-report/app.js` 최상단:

```js
const ADS_CONFIG = {
  client: 'ca-pub-XXXXXXXXXXXXXXXX',      // ← ① 게시자 ID
  slots: {
    top: 'YOUR_SLOT_ID_TOP',              // ← ② 상단 반응형 배너
    infeed: 'YOUR_SLOT_ID_INFEED',        // ← ③ 결과 중간 인피드
    side: 'YOUR_SLOT_ID_SIDE'             // ← ④ 우측(PC)/하단(모바일)
  }
};
```

- ① 은 AdSense **계정 정보 → 게시자 ID** (`ca-pub-`로 시작)
- ②~④ 는 **광고 → 광고 단위별** 에서 만든 슬롯 ID (숫자 10자리)
- 값이 `YOUR_…` / `XXXX` 그대로면 실제 광고 스크립트를 **로드하지 않고**
  점선 미리보기 박스를 표시합니다(레이아웃 확인용). 값을 채우면 자동으로 실제 광고로 전환됩니다.

### HTML에 직접 넣고 싶을 때

`web-report/index.html`의 각 `<ins class="adsbygoogle">`에도 같은 값이 들어 있습니다.
`app.js`가 자동으로 채우므로 **HTML은 비워두어도 됩니다.** (직접 넣어도 무방)

```html
<ins class="adsbygoogle"
     data-ad-client="ca-pub-XXXXXXXXXXXXXXXX"
     data-ad-slot="1234567890"
     data-ad-format="auto"
     data-full-width-responsive="true"></ins>
```

---

## 2-1. 쿠팡파트너스 배너 설정 (3줄)

`web-report/app.js`의 `COUPANG_CONFIG` 값 세 개만 바꾸면 끝입니다.

1. **`linkUrl`** — 쿠팡파트너스 대시보드 → 링크 생성기에서 만든 짧은 링크(`https://link.coupang.com/a/…`)로 교체 (버튼 주소)
2. **`iframeUrl`** — 대시보드 → **다이나믹 배너**의 `https://ads-partners.coupang.com/widgets.html?…` 주소를 넣으면 카드 안에 iframe 배너가 뜨고, 비워 두면 추천 카드만 표시
3. **`title` · `subtitle` · `ctaText`** — 노출할 상품 묶음에 맞게 수정 (`enabled: false` 면 결과 하단·우측 사이드 두 위치 모두 숨김)

> `disclosureText`(“쿠팡 파트너스 활동의 일환으로…” 대가성 문구)는 **필수 표기**라 지우지 마세요. 배너 카드는 결과 영역 하단과 우측 사이드바 두 곳에 표시됩니다.
>
> **주소를 아직 넣지 않았을 때(플레이스홀더 그대로)는 카드가 방문자에게 보이지 않습니다.** 빈 링크·죽은 링크·개발자용 안내 문구가 노출되지 않도록 한 장치입니다.
> 레이아웃만 미리 확인하려면 리포트 주소 뒤에 **`?coupang=preview`** 를 붙여 여세요 (예: `…/unfollower-report/?coupang=preview`). 이때만 자리 표시 카드가 보입니다.
> `linkUrl`·`iframeUrl` 은 **https 주소만** 동작합니다 (`javascript:`·`http:`·상대 경로는 무시).

---

## 3. 배치된 광고 위치

| 위치 | data-slot | 형식 | 노출 |
|---|---|---|---|
| 헤더 아래 | `top` | 반응형(auto) | 모든 기기 |
| 결과 카드 아래 | `infeed` | 인피드(fluid, in-article) | 모든 기기 |
| 우측 사이드바 | `side` | 반응형(auto) | PC는 우측 고정, 모바일은 목록 아래로 이동 |
| 결과 하단 · 우측 사이드바 | — (쿠팡파트너스) | 카드 + iframe | https 파트너스 주소가 있을 때(플레이스홀더면 숨김, `enabled:false`면 숨김) |

> 광고가 3개라 정책상 여유가 있습니다. 페이지당 광고 수는 3~4개 이하를 권장하며,
> 결과가 표시되기 전(히어로 영역)에는 광고를 넣지 않았습니다. **빈 콘텐츠 옆 광고는 정책 위반**이기 때문입니다.

---

## 4. ads.txt

`web-report/ads.txt` 파일을 열어 `pub-0000000000000000`을 본인 게시자 ID로 바꾸세요.

```
google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0
```

AdSense 콘솔의 **사이트 → ads.txt** 안내와 동일한 형식입니다.
(승인 전에는 “찾을 수 없음” 상태가 정상이며, 승인 후 반영까지 수일 걸릴 수 있습니다.)

---

## 5. 심사 통과 체크리스트

AdSense는 “**콘텐츠가 충분하고, 정책 페이지가 있고, 탐색이 쉬운 사이트**”를 승인합니다. 이 페이지는 아래를 기본 제공합니다.

- [x] 고유 콘텐츠: 도구 소개, 사용법 3단계, FAQ 6문항, 안전 안내 (약 1,500자 이상)
- [x] 개인정보처리방침 섹션 (`#privacy`) + `PRIVACY.md`
- [x] 명확한 탐색(상단 내비, 푸터 링크), 모바일 대응
- [x] `robots.txt`, `sitemap.xml`, `canonical`, Open Graph, 구조화 데이터(JSON-LD)
- [x] `404.html` (존재하지 않는 주소 처리)
- [ ] **도메인에 실제 배포** (localhost 심사 불가)
- [ ] Search Console/AdSense에 사이트 등록 후 소유 확인
- [ ] `sitemap.xml`의 `https://www.wildeconforce.com/unfollower-report` 를 **실제 주소로** 변경
      (`index.html`의 canonical·og:url도 동일하게)

### 승인 거절이 잦은 원인과 대응

| 원인 | 대응 |
|---|---|
| “가치가 별로 없는 콘텐츠” | FAQ·사용법을 실제 사용 후기/사례 중심으로 보강, 스크린샷 추가 |
| 도구만 있고 글이 없음 | 이미 `#what`, `#how`, `#faq` 섹션이 있음 → 3~4문항 더 추가 |
| 정책 페이지 없음 | `#privacy` + 별도 `privacy.html` 링크(원하면 분리 페이지로) |
| 트래픽 없음 | 승인은 트래픽 필수가 아니지만, 색인 후 재신청이 안정적 |
| 저작권 | 스크린샷에 타사 로고를 과하게 쓰지 않기 |

---

## 6. 추적·최적화 팁

- 광고 단위 이름은 `top / infeed / side`처럼 **위치 기준**으로 만들어 리포트를 읽기 쉽게.
- 인피드(`fluid`)는 모바일에서 성과가 좋습니다. 결과 표 위에 두었으니, 표가 비어 있을 때는
  `#results`가 `hidden`이므로 광고도 함께 숨겨집니다(정책상 안전).
- `data-full-width-responsive="true"` 유지 — 모바일 폭 자동 최적화.
- 애드센스 자동 광고를 함께 켜면 중복 노출이 생길 수 있으니 **수동 광고 단위만** 쓰는 것을 권장합니다.

---

## 7. 확인 방법

1. 배포 후 페이지를 열고 개발자도구 콘솔에서 오류가 없는지 확인
2. `ADS_CONFIG` 값이 채워진 상태라면 `<ins>`가 `data-ad-status="filled"`로 바뀌는지 확인
3. 값이 비어 있으면 `body.ads-preview` 클래스가 붙고 점선 박스가 보임 → 정상
