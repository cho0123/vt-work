# 아침 브리핑 설정 안내서

매일 **한국시간 오전 11시**에 그날 브리핑이 원장님 카카오톡('나에게 보내기')으로 옵니다.

> 이 문서대로 한 번만 설정하면 끝입니다. 중간에 막히면 그 단계 번호를 알려주세요.
> **아직 배포 전입니다.** 아래 설정을 마치고 배포해야 동작합니다.

---

## 0. 무엇이 어떻게 도는가 (한 눈에)

```
매일 11:00 (한국)
      │
Netlify 예약 함수  daily-briefing
      │  ① 운영 Firestore 를 '읽기만' 한다 (학생·스케쥴·결제)
      │  ② 짱구 ToDo 를 '읽기만' 한다
      │  ③ 브리핑 글을 만든다  ← 계산은 전부 웹앱과 같은 함수
      │  ④ 카카오톡으로 보낸다 (200자씩 나눠서)
      ▼
   원장님 카카오톡
```

**쓰는 것은 두 군데뿐입니다.**

| 문서 | 무엇 |
|---|---|
| `agentSecrets/kakao` | 카카오 토큰 (갱신될 때만) |
| `agentLogs/{날짜}` | 발송 기록 겸 '하루 한 번' 잠금 |

학생·스케쥴·결제·정산 데이터는 **절대 건드리지 않습니다(읽기만).**
이 두 문서는 보안 규칙으로 **웹앱에서는 읽기도 쓰기도 막혀** 있습니다(서버만 접근).

**브리핑에 들어가는 것**

- 오늘 수업 — 발성 / 마스터로 나눠 시간순 (30분·하프·무료·결석 표시)
- 재등록 — 오늘 / 이번주 / 곧(결제 25~28일째)
- 오늘 할일 — 짱구 ToDo 에서 오늘 날짜로 잡힌 것
- 점검(이번주·다음주) — 겹친 수업 / 하프 짝없음 / 사이클중 설정변경 / 보강날짜 미정 / 이름 불일치

---

## 1. 준비물 3가지

1. **브리핑 전용 서비스 계정 키** — 서버가 운영 DB 를 읽기 위한 열쇠. **새로 만듭니다.**
   (회사 PC 의 `key-A.json` 은 **쓰지 않습니다** — 2단계 참고)
2. **카카오 개발자 앱** — REST API 키 · 클라이언트 시크릿 · 리프레시 토큰
3. **Netlify 환경변수** — 위 값들을 서버에 안전하게 넣는 곳

> ℹ️ **짱구 ToDo(cho-works)용 키는 필요 없습니다.** 거기는 공개 읽기라서 ToDo 앱 번들에
> 그대로 박혀 있는 공개 API 키로 **REST 읽기만** 합니다(`readData.js` 의 `CHO_API_KEY`).
> 새로 관리할 비밀값이 하나도 늘지 않습니다.

> ⚠️ **1·2 는 비밀번호와 같습니다.** 저장소(git)·카톡·메일에 절대 올리지 마세요.
> 전부 Netlify 환경변수로만 넣습니다. 코드에는 한 글자도 안 들어갑니다.

---

## 2. 브리핑 전용 서비스 계정 만들기

⚠️ **회사 PC 의 `key-A.json` 을 쓰면 안 됩니다.** 그건 Firebase 관리자 키라서
**로그인 계정 만들기·지우기, 보안 규칙 배포, Storage** 까지 전부 됩니다. 브리핑은
데이터를 읽고 문서 두 개를 쓰는 게 전부인데, 그 열쇠를 외부 서비스(Netlify)에 올려
두면 혹시 새 나갔을 때 피해가 앱 전체로 번집니다.
→ **데이터만 읽고 쓸 수 있는 전용 계정을 새로 만들어** 그 키를 올립니다.

### 2-1. 계정 만들기

[console.cloud.google.com](https://console.cloud.google.com) 에서 **위쪽 프로젝트 선택**을
**`vt-schedule-12568`**(운영)으로 맞춘 뒤:

1. 왼쪽 메뉴 **[IAM 및 관리자] > [서비스 계정]** → 위쪽 **[+ 서비스 계정 만들기]**
2. **서비스 계정 이름**: `vt-briefing` (설명은 `아침 브리핑 예약 함수` 정도)
   → **[만들고 계속하기]**
3. **이 서비스 계정에 프로젝트에 대한 액세스 권한 부여** 에서 역할 하나만 고릅니다:
   **[Cloud Datastore 사용자]** (영문 `Cloud Datastore User`)
   → **[계속]** → **[완료]**

> 왜 이 역할인가: Firestore 데이터를 **읽고 쓰는 것만** 됩니다. 로그인 계정(Authentication)·
> 보안 규칙·Storage·백업/가져오기는 **안 됩니다.** Firestore 는 IAM 으로 '이 컬렉션만'
> 식의 제한은 못 걸기 때문에, 읽기+쓰기가 필요한 이상 이게 가장 좁은 역할입니다.

### 2-2. 키 내려받기

1. 목록에서 방금 만든 `vt-briefing@vt-schedule-12568.iam.gserviceaccount.com` 클릭
2. 위쪽 **[키]** 탭 → **[키 추가] > [새 키 만들기]** → **JSON** → **[만들기]**
3. 파일이 내려받아집니다. **프로젝트 폴더에 `key-briefing.json` 이라는 이름으로** 옮겨 두세요
   (`.gitignore` 에 들어 있어 git 에 올라가지 않습니다).

### 2-3. 한 줄로 바꾸기

그대로는 환경변수에 못 넣어서(줄바꿈이 들어 있어 깨집니다) **base64 라는 한 줄짜리 글자**로 바꿉니다.
PowerShell 에서:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\Users\USER\voicetuning-schedule\key-briefing.json")) | Set-Clipboard
```

클립보드에 복사됩니다(약 3,200자). 이 값이 `VT_SERVICE_ACCOUNT_B64` 입니다.

> 📌 Netlify 에 넣고 나면 **PC 의 `key-briefing.json` 은 지워도 됩니다**(필요하면 키를 다시
> 만들면 됩니다). 남겨 두려면 git 에 안 올라가는 그 자리에 그대로 두세요.
>
> 📌 혹시 이 키가 샜다고 의심되면: 2-2 의 **[키]** 탭에서 그 키를 **삭제**하고 새로 만들어
> Netlify 값만 바꾸면 끝입니다. 앱·데이터는 건드릴 필요가 없습니다.

---

## 3. 카카오 개발자 앱 설정

[developers.kakao.com](https://developers.kakao.com) 에 카카오 계정으로 로그인 →
맨 위 메뉴 **[앱]**(예전 이름 '내 애플리케이션') 에서 앱을 만들거나 기존 앱을 엽니다.

> 아래 대괄호 `[ ]` 안은 화면에 그대로 보이는 메뉴 이름입니다(공식 문서 기준).
> 카카오가 화면을 종종 바꾸므로, 이름이 다르면 비슷한 메뉴를 찾아보시고 알려주세요.

### 3-1. REST API 키 · 클라이언트 시크릿 적어두기

- **[앱] > [플랫폼 키] > [REST API 키]** → 이 값이 `VT_KAKAO_REST_API_KEY`
- **[앱] > [플랫폼 키] > [REST API 키] > [클라이언트 시크릿]** → 이 값이 `VT_KAKAO_CLIENT_SECRET`
  - 새로 만든 앱은 기본이 **[ON]** 입니다. ON 이면 **반드시** 넣어야 합니다
    (공식 문서: "[ON] 상태인 경우 필수로 요청에 포함해야 함"). OFF 면 안 넣어도 됩니다.

### 3-2. 웹 도메인 등록

메시지에 붙는 링크(앱 주소) 때문에 필요합니다.

- **[앱] > [제품 링크 관리] > [웹 도메인]** 에 `https://vt-schedule.netlify.app` 등록

### 3-3. 카카오 로그인 켜기 + Redirect URI

- **[카카오 로그인] > [사용 설정]** 의 **[상태]** 를 **[ON]**
  (OFF 면 `KOE004` 오류가 납니다)
- 같은 화면에서 **Redirect URI** 에 `https://vt-schedule.netlify.app` 등록
  - 토큰을 **딱 한 번 받을 때만** 쓰입니다. 돌아올 주소가 필요해서 우리 앱 주소를 씁니다.

### 3-4. 동의항목

- **[카카오 로그인] > [동의항목] > [접근권한]** 에서
  **[카카오톡 메시지 전송]** 을 **[설정]** → 동의 단계를 **선택 동의** 로 두면 됩니다.
  (이게 `talk_message` 권한입니다)

### 3-5. '나에게 보내기' 는 검수가 필요 없습니다

친구에게 보내는 기능은 **[앱] > [추가 기능 신청]** 으로 심사를 받아야 하지만,
**나에게 보내기는 심사 없이 바로 되고 발송 건수 제한도 없습니다**(공식 문서 쿼터 표).

> ⚠️ 확인 필요: 카카오 콘솔에 '카카오톡 메시지' 사용 목적을 고르는 화면이 따로 있다는
> 이야기가 있는데, 공식 문서 해당 페이지가 지금 열리지 않아 확인하지 못했습니다.
> 4단계에서 토큰을 받을 때 권한 오류(`code: -3`)가 나면 그 화면을 찾아야 합니다.

---

## 4. 리프레시 토큰 한 번 받기

'리프레시 토큰'은 서버가 매일 카카오에 자기를 증명하는 **긴 수명 열쇠**입니다.
**한 번만** 받으면 되고, 그 뒤로는 서버가 알아서 연장합니다.

### 4-1. 비밀값을 '임시 파일' 에 적는다 (명령줄에 치지 않는다)

⚠️ PowerShell 명령줄에 비밀값을 직접 치면 **PSReadLine 기록 파일**
(`%APPDATA%\Microsoft\Windows\PowerShell\PSReadLine\ConsoleHost_history.txt`)에
**평문으로 남습니다.** 그래서 파일에 적어 두고 그 파일을 읽게 합니다.

프로젝트 폴더에 **`.kakao.local`** 이라는 파일을 만들어 이렇게 적습니다
(`.gitignore` 의 `*.local` 에 걸려 **git 에 안 올라갑니다**):

```
VT_KAKAO_REST_API_KEY=여기에 REST API 키
VT_KAKAO_CLIENT_SECRET=여기에 Client Secret
```

### 4-2. 동의 주소 열기

```powershell
Get-Content .kakao.local | ForEach-Object { $kv = $_ -split '=', 2; if ($kv.Count -eq 2) { [Environment]::SetEnvironmentVariable($kv[0].Trim(), $kv[1].Trim()) } }
$url = (node scripts/kakao-token.js --url | Select-String '^https://kauth').ToString()
Start-Process $url
```

브라우저가 열리면 **카카오 로그인 → 동의**.

> 🔴 **동의 화면에서 `(선택) 서비스 접근권한 동의` 안의 [카카오톡 메시지 전송] 을 반드시 체크하세요.**
> **선택 항목이라 기본은 체크가 안 돼 있습니다.** 안 하고 넘어가면 토큰은 멀쩡히 발급되지만
> 보낼 때 `insufficient scopes` (`code: -402`) 로 **발송만 실패합니다.** 실제로 한 번 겪었습니다
> (2026-12-19). 그때는 이 단계를 처음부터 다시 하면 됩니다 — 이미 연결된 앱이어도 동의하지 않은
> 항목이 있으면 카카오가 동의 화면을 다시 띄웁니다(주소에 `scope=talk_message` 가 들어갑니다).

⚠️ 주소를 화면에 찍지 않는 이유: 그 주소 안에 **REST API 키가 들어 있습니다.**

### 4-3. code 를 임시 파일에 붙여넣기

동의하면 `https://vt-schedule.netlify.app?code=XXXXXXXX` 로 돌아옵니다.
주소창의 `code=` 뒤 글자를 복사해 **`.kakao.local` 에 한 줄 더** 적습니다:

```
VT_KAKAO_CODE=복사한값
```

> `code` 는 **한 번 쓰면 끝**이고 몇 분이면 만료됩니다. 실패하면 4-2 부터 다시 하세요.

### 4-4. 토큰 받기

```powershell
Get-Content .kakao.local | ForEach-Object { $kv = $_ -split '=', 2; if ($kv.Count -eq 2) { [Environment]::SetEnvironmentVariable($kv[0].Trim(), $kv[1].Trim()) } }
$out = node scripts/kakao-token.js "--code=$env:VT_KAKAO_CODE"
($out | Where-Object { $_ -match '^[A-Za-z0-9_-]{20,}$' }) | Set-Clipboard
"클립보드에 토큰을 넣었습니다 (화면에는 안 찍습니다)"
```

토큰이 **클립보드에만** 들어갑니다. 바로 5단계로 가서 Netlify 에 붙여넣으세요.

### 4-5. 끝나면 임시 파일을 지운다

```powershell
Remove-Item .kakao.local
```

⚠️ **클립보드 기록(Win+V)도 지우세요** — Win+V → **[모두 지우기]**,
또는 **설정 > 시스템 > 클립보드 > 클립보드 데이터 지우기**.
비밀값을 복사한 날에는 꼭 하세요.

---

## 5. Netlify 환경변수 넣기

[app.netlify.com](https://app.netlify.com) → 해당 사이트 →
**Site configuration** → **Environment variables** → **Add a variable**.

| 이름 | 값 | 비밀값 체크 | 필수 |
|---|---|---|---|
| `VT_SERVICE_ACCOUNT_B64` | 2-3 에서 복사한 한 줄 | ☑ | ✅ |
| `VT_KAKAO_REST_API_KEY` | 3-1 의 REST API 키 | ☑ | ✅ |
| `VT_KAKAO_CLIENT_SECRET` | 3-1 의 클라이언트 시크릿 | ☑ | 시크릿이 [ON] 이면 ✅ |
| `VT_APP_URL` | `https://vt-schedule.netlify.app` | | 선택(기본값 동일) |
| `VT_BRIEFING_DRY_RUN` | `1` 로 두면 **보내지 않고 기록만** | | 선택(시험용) |

> 📌 **`VT_KAKAO_REFRESH_TOKEN` 은 넣지 않습니다.** 4단계에서 `agentSecrets/kakao` 에 직접
> 넣었고, 서버는 그 문서를 **먼저** 봅니다(환경변수는 그게 없을 때 쓰는 씨앗일 뿐입니다).
> Netlify 에 둘 비밀값이 하나 줄어듭니다.

**비밀값 3개는 [Contains secret values] 를 체크하세요.** 체크하면 저장 뒤 Netlify 화면·API·
빌드 로그에서 값이 안 보입니다. 체크하는 순간 Netlify 가 **Scopes 를 자동으로 Specific 으로**
바꾸는데(비밀값은 Post-processing 에 못 쓰임), **Builds·Functions·Runtime 이 켜져 있으면 그대로
두면 됩니다.** `[Upgrade to unlock]` 은 누를 필요 없습니다. 값은 **Production** 칸에 들어가면 됩니다.
공식 문서: "For an environment variable to be available to serverless functions during
runtime, its scope must include **Functions**."

> 📌 **크기 걱정 안 하셔도 됩니다.** 예전엔 환경변수 전체가 4KB 를 넘으면 안 됐는데,
> Netlify 가 2026-06-12 자로 현재 런타임에서는 그 제한을 없앴습니다. (Lambda 호환
> 모드를 켠 사이트에만 아직 4KB 제한이 남습니다 — 이 사이트는 기본 런타임입니다.)
> 서비스 계정 키는 base64 로 약 3.2KB 입니다.

> 📌 **환경변수를 바꾸면 반드시 다시 배포해야 적용됩니다.** 공식 문서:
> "To apply updated environment variable values, create a new deploy."

---

## 6. 배포하고 시험해 보기

1. 평소대로 `main` 병합 → push → Netlify 자동 배포.
2. Netlify → **Functions** 에 `daily-briefing` 이 보이고 **Scheduled** 로 표시되는지 확인.
3. **처음 한 번은 `VT_BRIEFING_DRY_RUN=1` 로 두고** 시험하길 권합니다.
   - **Run now** 를 누르면 카톡은 안 가고 기록만 남습니다.
   - Firestore 의 `agentLogs/오늘날짜` 에 `status: "dry-run"` 과 내용 요약이 생깁니다.
   - 함수 로그(Functions → daily-briefing → 로그)에 브리핑 본문이 통째로 찍힙니다.
4. 괜찮으면 `VT_BRIEFING_DRY_RUN` 을 **지우고** 다시 배포 → **Run now** → 카톡 확인.

> ⚠️ **같은 날 두 번 보내지 않습니다.** 성공한 날에 Run now 를 또 눌러도
> "이미 보냈습니다" 로 건너뜁니다. 실패한 날은 다시 시도됩니다.
> 그래서 일부러 다시 보내려면 `agentLogs/그날짜` 문서를 지워야 합니다.

---

## 7. 시간을 바꾸고 싶을 때

두 군데를 **같은 값**으로 고칩니다(둘 다 UTC 기준입니다).

- `netlify.toml` 의 `[functions."daily-briefing"] schedule`
- `netlify/functions/daily-briefing.mjs` 맨 아래 `export const config`

| 원하는 한국시간 | cron |
|---|---|
| 오전 7시 | `0 22 * * *` (전날 UTC) |
| 오전 9시 | `0 0 * * *` |
| **오전 11시 (지금)** | `0 2 * * *` |
| 오후 1시 | `0 4 * * *` |
| 오후 8시 | `0 11 * * *` |

한국시간 = UTC + 9시간입니다.

---

## 8. 내용을 바꾸고 싶을 때

전부 `src/domain/briefing.js` 한 파일입니다.

- 맨 위 `BRIEFING_CONFIG`
  - `SOON_FROM` / `SOON_TO` — '곧 재등록' 범위 (지금 25~28일째)
  - `MAX_MESSAGES` — 하루에 보낼 메시지 수 상한 (지금 8건)
  - `MAX_WARN_ITEMS` — 점검 항목마다 적을 줄 수 (지금 4개)
- 글 모양은 `buildBriefing`, 점검 항목은 `collectWarnings`

고친 뒤에는 **반드시** 두 가지를 돌리세요.

```powershell
npm run verify-briefing
```

```powershell
npm run briefing-preview
```

---

## 9. 점검·확인 명령

| 명령 | 무엇 | 비용 |
|---|---|---|
| `npm run verify-briefing` | 계산·분할 규칙 검증 (DB 안 씀) | 공짜 |
| `npm run briefing-preview` | **개발DB** 로 실제 브리핑을 화면에 찍기 (카톡 안 감) | 개발DB 읽기 |
| `npm run briefing-preview -- --date=2026-07-15` | 특정 날짜로 | 〃 |
| `npm run briefing-preview -- --mask` | 학생 이름을 '김○' 으로 가려서 (공유용) | 〃 |
| `npm run verify-rules-agent` | 에이전트 전용 컬렉션 보안 규칙 확인 | 공짜 |

`briefing-preview` 는 **운영 키로는 아예 안 돌아갑니다**(개발 프로젝트가 아니면 멈춤).

---

## 10. 비용과 읽기 건수

한 번 실행에 **약 4,400~5,300건**을 읽습니다 (학생 53 + 스케쥴 약 4,100 + 결제 약 1,100 + 1).

- 왜 전부 읽나: 재등록·회차 판정이 학생의 **전체 이력**을 요구하는 설계라,
  날짜로 좁히면 회차가 틀어집니다(CLAUDE.md '알려진 설계 이슈').
- 비용: 운영은 Blaze(종량제)이고 읽기 10만 건당 약 $0.06 입니다
  → 하루 5,300건 × 30일 ≈ 16만 건 ≈ **월 100원 안팎**.
- 조회 3개뿐이고 전부 '조건 없는' 단순 조회라 **복합 색인이 필요 없습니다**
  (색인이 없으면 조용히 실패합니다 — 이 앱에서 예전에 겪은 문제).
- 혹시 데이터가 폭증하면 2만 건에서 멈추고 실패로 기록합니다(`MAX_READS`).

---

## 11. 뭔가 잘못됐을 때

**카톡이 안 와요**

1. Netlify → Functions → `daily-briefing` → 로그를 봅니다.
2. Firestore 의 `agentLogs/그날짜` 를 봅니다.
   - `status: "sent"` 면 보낸 겁니다(카톡 '나와의 채팅방' 확인).
   - `status: "failed"` 면 `error` 에 이유가 적혀 있습니다.
   - 문서가 아예 없으면 함수가 안 돌았습니다 → 예약 등록 확인(6단계 2번).

**자주 나오는 오류**

| 메시지에 보이는 것 | 뜻과 해결 |
|---|---|
| `VT_SERVICE_ACCOUNT_B64 가 없습니다` | 5단계 환경변수 누락. 넣고 **재배포**. |
| `카카오 토큰 갱신 실패` + `invalid_grant` | 리프레시 토큰이 만료·폐기됨 → 4단계를 다시. |
| `code: -3` / `Enable it first` | 동의항목 **[카카오톡 메시지 전송]** 이 꺼져 있음 (3-4). |
| `code: -402` / `insufficient scopes` | 토큰에 '카카오톡 메시지 전송' 동의가 **없음**. 동의 화면에서 그 항목을 체크하지 않고 넘어간 것이다 → **4단계를 처음부터 다시** (체크 필수). |
| `KOE004` | 앱 설정 문제 — ① 카카오 로그인 **[OFF]** ② **Redirect URI 미등록**(웹 도메인과 별개 항목이다) ③ 웹 플랫폼 미등록. 이 순서로 보면 된다 (3-2·3-3). |
| `이미 보냈습니다` | 정상입니다. 같은 날 중복 발송 방지. |
| 메시지가 여러 건으로 옴 | 정상입니다. 카카오 텍스트 한 건은 **최대 200자**라 나눠 보냅니다. |

**리프레시 토큰은 얼마나 가나요?**

- 카카오는 보통 60일짜리를 주고, 매일 쓰이면 알아서 연장됩니다.
- 새 리프레시 토큰은 **남은 기간이 1개월 미만일 때만** 응답에 들어옵니다.
  그때 서버가 `agentSecrets/kakao` 의 값을 자동으로 갈아끼웁니다.
  → 원장님이 다시 할 일은 **없습니다.**
- 혹시 몇 달 쉬었다가 다시 켜면 만료됐을 수 있습니다. 그땐 4단계만 다시 하면 됩니다.

---

## 12. 보안 메모

- 서비스 계정 키·카카오 키·토큰은 **코드와 저장소에 들어 있지 않습니다.**
  전부 Netlify 환경변수와 Firestore 전용 문서에만 있습니다.
- Netlify 에 올리는 키는 **브리핑 전용 계정**(`vt-briefing@...`, 역할 `Cloud Datastore 사용자`)
  입니다. 관리자 키 `key-A.json` 은 **올리지 않습니다** — 그 키는 로그인 계정·보안 규칙·Storage
  까지 되므로 외부 서비스에 두면 안 됩니다. 전용 계정은 **Firestore 데이터만** 읽고 씁니다.
- 짱구 ToDo 는 공개 읽기 REST 라 **키가 없습니다**(관리할 비밀값이 안 늘어납니다).
- `agentSecrets` / `agentLogs` 는 보안 규칙에서 **클라이언트 접근을 전부 막았습니다.**
  원장 계정으로 웹앱에 로그인해도 못 읽습니다. 서버는 Admin SDK 라 규칙을 거치지 않습니다.
  - ⚠️ Firestore 규칙은 권한이 **더해지는(OR)** 구조라, 막으려면 맨 아래 catch-all
    에서 빼야 합니다. 그래서 catch-all 을 `match /{col}/{docId=**}` 로 적고
    `col` 로 두 컬렉션을 제외했습니다. 담는 범위는 예전과 같습니다.
  - **이 규칙은 아직 배포하지 않았습니다.** 배포는 `node scripts/deploy-rules.js key-A.json --yes --prod`.
- 예약 함수는 **URL 로 호출되지 않습니다.** Netlify 공식 문서:
  "Scheduled functions only run on their schedule for published deploys and,
  similar to event-triggered functions, you can't invoke them directly with a URL."
  손으로 돌리려면 Netlify UI 의 **Run now** 뿐입니다.
- 짱구 ToDo 는 **읽기만** 합니다. 거기에 쓰는 코드는 없습니다.
