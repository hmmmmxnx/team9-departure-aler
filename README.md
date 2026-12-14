# 출발 알림 (Team 9 Sketch)

인터뷰 참여자가 실제로 쓸 수 있는 웹앱입니다.

- **지금 약속**: 약속 장소와 시각을 넣으면 지금 출발 기준 도착 시각을 실제 교통으로 계산해요. 늦으면 상대에게 보낼 메시지를 만들어 주고, 카톡 공유·문자·복사로 바로 보낼 수 있어요.
- **자주 가는 길**: 출근길 같은 경로를 등록하면 서버가 출발 n시간 전부터 10분마다 미래 운행 정보 API로 확인해요. 평소보다 기준 이상 늦어지면 웹 푸시 알림을 보내요(하루 한 번).

구성: Vercel(화면 + 서버 함수) · Supabase(DB, 10분마다 실행) · 카카오 API · 웹 푸시

## 설정 (약 30분)

### 1. Supabase
1. 새 프로젝트를 만들어요(Region: Seoul 추천).
2. **SQL Editor**에 `supabase/schema.sql` 내용을 붙여 넣고 Run.
3. **Project Settings > API**에서 복사해 둘 것
   - Project URL → `SUPABASE_URL`
   - secret 키(또는 service_role 키) → `SUPABASE_SERVICE_ROLE_KEY` ※ 절대 공개하면 안 되는 키예요

### 2. 알림 키(VAPID) 만들기
아무 컴퓨터 터미널에서:
```
npx web-push generate-vapid-keys
```
나온 Public Key → `VAPID_PUBLIC_KEY`, Private Key → `VAPID_PRIVATE_KEY`

### 3. GitHub + Vercel
1. 이 폴더를 GitHub 레포에 올려요.
2. Vercel에서 **Add New > Project**로 레포를 가져와요. Framework Preset은 **Other**.
3. **Environment Variables**에 아래 7개를 넣고 Deploy.

| 이름 | 값 |
|---|---|
| `KAKAO_REST_KEY` | 카카오 디벨로퍼스 앱의 REST API 키 |
| `SUPABASE_URL` | 1번에서 복사 |
| `SUPABASE_SERVICE_ROLE_KEY` | 1번에서 복사 |
| `VAPID_PUBLIC_KEY` | 2번에서 만든 값 |
| `VAPID_PRIVATE_KEY` | 2번에서 만든 값 |
| `VAPID_SUBJECT` | `mailto:팀메일@주소` |
| `CRON_SECRET` | 아무 긴 임의 문자열(예: 비밀번호 생성기로 32자) |

> 환경변수를 바꾼 뒤에는 Vercel에서 **Redeploy**해야 반영돼요.

### 4. 동작 확인
브라우저에서 열어 보세요(주소는 본인 배포 주소로).
- `https://YOUR-APP.vercel.app/api/search?q=강남역` → 장소 목록이 나오면 카카오 키 OK
- `https://YOUR-APP.vercel.app/api/eta?ox=127.0276&oy=37.4979&dx=127.1059&dy=37.3595` → `sec` 값이 나오면 길찾기 OK
- 오류가 나면 메시지에 카카오가 돌려준 이유가 함께 나와요(예: 401 = 키 문제, 권한 없음 = API 사용 설정 필요).

### 5. 10분마다 확인 켜기
`supabase/cron.sql`에서 `YOUR-APP.vercel.app`과 `YOUR_CRON_SECRET`을 바꾼 뒤 SQL Editor에서 Run.
(Supabase 대신 GitHub Actions를 쓰려면 `extras/` 안내를 보세요.)

## 인터뷰 참여자 안내 문구 (복사해서 보내기)

> 링크를 휴대폰으로 열어 주세요.
> 아이폰: 사파리 공유 버튼 → '홈 화면에 추가' → 홈 화면 아이콘으로 열기 (이렇게 해야 알림이 와요)
> 안드로이드: 크롬에서 열고 '알림 켜기'를 눌러 주세요.
> '자주 가는 길' 탭에서 출근(통학)길을 등록하고 '테스트 알림 보내기'로 알림이 오는지 확인해 주세요.

## 인터뷰 데이터 보기 (Supabase > Table Editor)
- `events`: 도착 확인(check), 메시지 전송 방법(send: share/sms/copy, 말투, 문구를 고쳤는지), 경로 등록, 알림 켜기, 알림 눌러서 열기
- `checks`: 서버가 경로를 확인한 시각, 예측 소요시간, 평소 대비 차이, 알림 여부
- `routes`: 참여자가 등록한 경로와 설정(몇 시간 전, 알림 기준)

## 알아 둘 점
- 로그인이 없어요. 브라우저마다 임의 ID가 생겨서, 다른 브라우저로 열면 경로가 안 보여요.
- 아이폰 알림은 iOS 16.4 이상, 홈 화면에 추가한 앱에서만 와요.
- 카카오톡으로 '자동 전송'은 하지 않아요. 공유 창에서 사용자가 카톡 대화방을 고르는 방식이에요.
- 무료 한도 안에서 쓰도록 경로당 하루 최대 18번(3시간 전부터, 10분 간격)만 호출해요.
- 출발지·도착지 좌표는 Supabase에 저장돼요. 인터뷰 참여자에게 미리 알려 주고, 인터뷰가 끝나면 지워 주세요.

## 로컬 실행(선택)
```
npm install
npx vercel dev
```
