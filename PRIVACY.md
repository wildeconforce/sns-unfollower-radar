# 개인정보처리방침

최종 수정일: 2026-11-29

> 공개본: https://www.wildeconforce.com/unfollower-report/privacy.html (이 문서와 같은 내용)

**뒷삭 레이더**(이하 “도구”)는 SNS 팔로워·팔로잉 목록을 비교해 비맞팔·뒷삭 계정을 정리하는
도구이며, **서버를 운영하지 않습니다.** 아래는 이 도구가 데이터를 다루는 방식을 설명합니다.

## 1. 수집하지 않는 정보

- SNS 계정 비밀번호, 2단계 인증 코드
- 이름·전화번호·주소 등 계정 프로필 자체의 개인정보
- 위치 정보, 연락처, 사진첩 등 기기 데이터
- 결제 정보

도구는 로그인을 대신 수행하지 않습니다. 확장프로그램은 사용자가 이미 로그인한 탭 안에서 그 사이트의 요청을 보낼 때
로그인 세션 쿠키(계정 번호, CSRF 토큰)를 읽습니다. 이 값은 그 사이트로만 함께 보내며, 아래 2절에 적은 대로
**로그인 계정 확인 용도로 기기에만** 저장하고 운영자 서버 등 다른 곳으로는 보내지 않습니다.

## 2. 처리하는 정보와 처리 위치

| 구분 | 내용 | 처리 위치 | 보관 |
|---|---|---|---|
| 확장프로그램 스캔 | 사용자가 로그인한 탭의 **본인** 팔로워·팔로잉 계정 핸들·표시 이름·계정 번호(id) | 사용자 브라우저 메모리 → `chrome.storage.local` | 사용자가 삭제할 때까지 (기기 로컬) |
| 유령 팔로워 | 내 글(최근 몇 개)에 좋아요·댓글로 반응한 계정의 핸들·표시 이름 | 사용자 브라우저 메모리 → `chrome.storage.local` | 사용자가 삭제할 때까지 (기기 로컬) |
| 로그인 계정 확인값(ownerId) | 스캔·언팔로우 때 "같은 계정으로 로그인돼 있는지" 확인하기 위한 식별값(계정 번호 등) | `chrome.storage.local` | 위와 동일 — **기기에만** 저장하고 서버로 보내지 않음 |
| 스냅샷 | 직전 스캔의 목록(뒷삭 비교용) | `chrome.storage.local` | 위와 동일 |
| 웹 리포트 파일 분석 | 업로드한 ZIP/JSON의 팔로워·팔로잉 목록 | 브라우저 메모리 → `localStorage`(스냅샷) | 새로고침 시 메모리에서 사라짐, 스냅샷은 삭제 전까지 |
| 공유 링크 | 결과를 압축한 문자열 | URL의 `#` 뒤 | 링크를 보관한 사람의 브라우저/메신저 |

**계정 목록은 운영자 서버로 전송되지 않습니다.** 웹 리포트는 정적 파일이며, 파일 내용을 받는
백엔드가 존재하지 않습니다. 확장프로그램의 “웹 리포트에서 크게 보기”는 결과를 주소의 `#` 뒤에 담아 새 탭을 열며
(그 내용 자체는 서버로 전송되지 않음), 이렇게 열린 경우 웹 리포트는 광고·분석 스크립트를 불러오지 않습니다.
다만 그 탭이 열리는 순간의 원래 주소가 브라우저의 **방문 기록(history)** 에는 남을 수 있습니다.

### 사용자가 요청한 동작 (언팔로우)

사용자가 목록에서 특정 계정의 [언팔] 버튼을 두 번 누르면 그 계정 한 명에 대해서만 해당 사이트에서 언팔로우를
실행합니다. 일괄·자동 언팔로우는 없으며, 20초 간격과 플랫폼별 최근 24시간 30명으로 제한됩니다.

## 3. 권한 사용 이유 (확장프로그램)

- `storage` — 스캔 결과, 스냅샷, 유령 팔로워 결과, 로그인 계정 확인값을 기기에 저장
- `scripting` — 사용자가 팝업을 연 탭에서 수집 코드를 실행
- `host_permissions`(threads.com, threads.net, instagram.com, x.com, twitter.com) — 본인 목록·내 글 반응을 읽고,
  사용자가 누른 계정 한 명을 언팔로우하기 위해 (threads.net·twitter.com 은 threads.com·x.com 으로의 리다이렉트 처리용)

## 4. 제3자

- 확장프로그램에는 광고·분석 코드가 없습니다.
- **Google AdSense**: 웹 리포트(확장에서 넘어온 결과 화면 제외)에 광고를 표시합니다. Google은 광고 쿠키·식별자를
  사용할 수 있으며, 이는 Google의 개인정보처리방침을 따릅니다.
- **Google Analytics**: 웹 리포트 방문 통계에 사용하며 쿠키를 사용할 수 있습니다. 계정 목록 데이터는 보내지 않습니다.
- Chrome 웹 스토어 사용자 데이터 정책(Limited Use 포함)을 따르며, 데이터를 판매하거나 다른 목적으로 쓰지 않습니다.

## 5. 사용자의 권리

- 설정에서 저장된 스냅샷·결과·유령 팔로워 결과를 **전부 삭제**할 수 있습니다. (계정 보호를 위한 언팔 횟수·간격 기록은
  개인정보가 아니라서 이 삭제 대상에서 빠지며, 최근 24시간이 지나면 저절로 없어집니다)
- 브라우저에서 확장프로그램을 제거하면 `chrome.storage.local` 데이터가 함께 삭제됩니다.
- 웹 리포트의 `localStorage`는 브라우저 사이트 데이터 삭제로 제거됩니다.

## 6. 아동

만 14세 미만 아동을 대상으로 하지 않으며, 아동의 데이터를 의도적으로 처리하지 않습니다.

## 7. 변경

본 방침이 바뀌면 이 문서와 웹 리포트의 개인정보 섹션에 함께 반영합니다.

## 8. 문의

이메일: vericum@wildeconforce.com

---

### 영문 요약 (English summary)

This tool runs entirely in your browser. It reads your own follower/following lists from the
logged-in tab (extension), the handles/names of accounts that reacted to your recent posts
("ghost followers"), or from an export file you drop onto the page (web report), compares them
locally, and never sends that data to any server. No passwords or authentication codes are collected.
A login-verification identifier (e.g. account id) is stored on-device only, to confirm the same
account is still logged in before scanning or unfollowing — it is never sent elsewhere. Opening the
"view in web report" link may leave the originating tab's address in your browser history, even
though the report data itself travels only in the URL fragment and is never sent to a server.
Results are stored in `chrome.storage.local` / `localStorage` until you delete them. Ads are served by
Google AdSense under Google's own privacy policy and receive no access to your account lists.
