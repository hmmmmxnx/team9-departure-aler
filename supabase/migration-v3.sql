-- v3 업데이트: 출발 시각 알림, 여유 시간·지연 알림 기준 설정, 일정의 소요시간 다시 확인, 일정의 이동 방식 선택, 끝난 일정의 소요시간 지우기, 1분마다 확인, 만날 사람 이름 저장, 자주 쓰는 장소 저장, 설문, 카카오에서 받은 장소 이름·좌표 지우기
-- Supabase > SQL Editor > 새 쿼리에 붙여 넣고 Run (여러 번 실행해도 괜찮아요)
-- 순서: 이 SQL을 먼저 실행하고, 바로 이어서 새 코드를 배포(Merge)하세요.
-- 비밀 키를 적을 곳은 없어요. 그대로 실행하면 돼요.
-- 주의: 이미 등록한 일정·경로의 장소 이름과 좌표가 지워지고 되돌릴 수 없어요(카카오 정책상 저장할 수 없는 정보). 사용자가 앱에서 장소를 다시 골라야 해요.

-- 사용자별 설정
create table if not exists user_settings (
  user_id uuid primary key,
  buffer_min int not null default 10,    -- 여유 시간(분). 건물 이동·주차 등을 위해 출발을 앞당기는 시간
  threshold_min int not null default 10, -- '자주 가는 길'의 지연 알림 기준(분). 평소보다 이만큼 이상 더 걸리면 지연 알림, 아니면 출발 알림
  updated_at timestamptz default now()
);
alter table user_settings add column if not exists threshold_min int not null default 10; -- 이 파일의 이전 버전을 이미 실행한 경우
alter table user_settings add column if not exists guided boolean not null default false; -- 처음 안내를 봤으면 true
alter table user_settings add column if not exists consent_at timestamptz;                -- 개인정보 안내에 동의한 시각

-- '지금 약속' 탭에서 예약한 출발 알림(약속 시각이 지나면 서버가 줄째로 지워요)
create table if not exists reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  appt_at timestamptz not null,        -- 약속 시각
  created_at timestamptz default now()
);
alter table reminders add column if not exists mode text not null default 'car'; -- car(자동차), transit(대중교통), walk(도보), bike(자전거)
alter table reminders add column if not exists origin jsonb;               -- 장소. 모양은 아래 '장소 저장 방식' 참고
alter table reminders add column if not exists dest jsonb;
alter table reminders add column if not exists baseline_min int;            -- 예약할 때 화면에 보여 준 소요시간(분)
alter table reminders add column if not exists last_min int;                -- 마지막으로 확인한 소요시간(분)
alter table reminders add column if not exists alerted_min int;             -- 알림으로 마지막에 알려 준 소요시간(분)
alter table reminders add column if not exists last_checked_at timestamptz; -- 마지막으로 확인한 시각(10분 간격 유지)
alter table reminders add column if not exists depart_alert_key text;       -- 출발 알림을 보냈으면 약속 날짜·시각(중복 방지)
alter table reminders add column if not exists eased_key text;              -- '길이 풀렸어요' 알림을 보냈으면 약속 날짜·시각(중복 방지)
-- 이 파일의 이전 버전을 이미 실행한 경우: 쓰지 않는 칸과, 출발지가 없어서 확인할 수 없는 예전 예약을 지움
alter table reminders drop column if exists latest_at, drop column if exists sent_at,
  drop column if exists origin_name, drop column if exists origin_x, drop column if exists origin_y,
  drop column if exists dest_name, drop column if exists dest_x, drop column if exists dest_y;
delete from reminders where baseline_min is null or origin is null or dest is null;
create index if not exists reminders_appt_idx on reminders(appt_at);

alter table routes add column if not exists depart_alert_key text;       -- 출발 알림을 보낸 일정 날짜·시각(중복 방지)
alter table routes add column if not exists eased_key text;              -- '길이 풀렸어요' 알림을 보낸 일정 날짜·시각(자주 가는 길은 날짜). 중복 방지
alter table routes add column if not exists last_checked_at timestamptz; -- 교통을 마지막으로 확인한 시각(10분 간격 유지)

alter table routes add column if not exists alerted_min int;             -- 일정(자동차·대중교통): 알림으로 마지막에 알려 준 소요시간(분)

-- 끝난 일정의 소요시간을 지울 수 있게 빈 값을 허용(지우는 일은 서버가 1분마다 해요)
alter table routes    alter column baseline_min drop not null;
alter table routes    alter column depart_time  drop not null;
-- 이용 기록에 이미 남아 있는 약속·일정의 소요시간 지우기(되돌릴 수 없어요)
update events set data = data - 'dur' - 'baseline' where type in ('check', 'schedule_add') and (data ? 'dur' or data ? 'baseline');

-- 장소 저장 방식: 카카오에서 받은 이름·좌표는 저장할 수 없어서 사용자가 적은 글자와 장소 ID만 저장하고, 필요할 때마다 다시 검색해요
--   검색해서 고른 장소 {"name":"집","word":"사용자가 적은 검색어","id":"카카오 장소 ID"} / 현재 위치(기기 GPS) {"name":"현재 위치","x":..,"y":..}
alter table routes add column if not exists origin jsonb;
alter table routes add column if not exists dest jsonb;
alter table routes
  drop column if exists origin_name, drop column if exists origin_x, drop column if exists origin_y,
  drop column if exists dest_name, drop column if exists dest_x, drop column if exists dest_y;

-- 자주 가는 길: 평소 소요시간을 사용자가 직접 적고, 꼭 지나는 곳을 넣을 수 있게
alter table routes add column if not exists vias jsonb;                                -- 꼭 지나는 곳 [장소, 장소] (최대 2곳)
update routes set vias = null where origin is null and vias is not null; -- 이 파일의 이전 버전에서 좌표로 저장한 값
alter table routes add column if not exists usual_by_user boolean not null default false; -- 평소 소요시간을 사용자가 적었으면 true
-- 자주 가는 길: 며칠 계속 막히면 출발 시각을 앞당기기(규칙은 api/_repeat.js)
alter table routes add column if not exists shift_min int not null default 0;  -- 사용자가 앞당긴 시간(분). 0이면 평소 출발 시각 그대로
alter table routes add column if not exists recent text not null default '';   -- 알림을 보낸 날마다 한 글자. O: 기준 이상 막힘, M: 앞당긴 시각으로 충분함, N: 평소 수준
alter table routes add column if not exists recent_on text;                    -- recent의 마지막 글자를 남긴 날
alter table routes add column if not exists delays jsonb not null default '[]'; -- 평소보다 더 걸린 시간 [{"d":날짜,"m":분}]. 알림을 보낸 최근 3일만 두고 그 전 것은 서버가 지워요

-- 일정: 이동 방식. 이미 등록한 일정은 모두 자동차(car)로 채워져요
alter table routes add column if not exists mode text not null default 'car'; -- car(자동차), transit(대중교통), walk(도보), bike(자전거)

-- 저장한 '만날 사람' 이름과 그 사람에게 마지막으로 쓴 말투
create table if not exists contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  name text not null,
  tone text,                             -- polite·friend·short, 또는 't:' + tones.id
  created_at timestamptz default now(),
  updated_at timestamptz default now(),  -- 마지막으로 메시지를 보낸 시각(자동완성 순서)
  unique (user_id, name)
);
-- 전에 '○○에게 쓴 말투'로 기억해 둔 사람은 저장한 이름으로 옮김
insert into contacts (user_id, name, tone, updated_at)
  select distinct on (user_id, contact_name) user_id, contact_name, 't:' || id, updated_at
  from tones where contact_name <> '' order by user_id, contact_name, updated_at desc
  on conflict (user_id, name) do nothing;

-- 자주 쓰는 장소('집', '회사' 등). 사용자가 지우면 줄째로 지워져요
create table if not exists places (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  label text not null,                   -- 사용자가 붙인 이름
  place jsonb not null,                  -- {"word":..,"id":..} 또는 현재 위치 {"x":..,"y":..}
  created_at timestamptz default now(),
  unique (user_id, label)
);

-- 설문 진행 상태(답변은 events 표의 survey_answer). 기간과 질문은 api/_survey.js
create table if not exists surveys (
  user_id uuid not null,
  kind text not null,                    -- main(설문 1)
  answered int not null default 0,       -- 마지막으로 응답한 설문이 몇 차인지(0이면 아직)
  asked_on date,                         -- 마지막으로 요청 알림을 보낸 날
  primary key (user_id, kind)
);
-- 설문을 보여 줄 때가 됐는지 확인하는 데 쓰는 값. alerts: 모든 탭에서 받은 출발·지연 알림 횟수('길이 풀렸어요'는 세지 않음)
drop view if exists survey_stats;
create view survey_stats with (security_invoker = true) as
  select user_id, count(*)::int as alerts
  from events where user_id is not null and type = 'alert_sent' and data->>'ok' = 'true' and data->>'kind' in ('depart', 'delay', 'route_depart', 'route_delay')
  group by user_id;
create index if not exists events_user_idx on events(user_id, type);

alter table surveys       enable row level security;
alter table places        enable row level security;
alter table contacts      enable row level security;
alter table user_settings enable row level security;
alter table reminders     enable row level security;
grant all on user_settings, reminders, contacts, places, surveys to service_role;
-- 브라우저용 키로는 볼 수 없고 서버만 볼 수 있게
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on survey_stats, surveys from anon, authenticated; end if;
end $$;
grant select on survey_stats to service_role;

-- 이미 켜 둔 10분 간격 실행을 1분 간격으로 변경 (교통 확인은 서버가 계속 10분마다만 해요)
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.alter_job(jobid, schedule := '* * * * *') from cron.job where jobname = 'team9-check-routes';
  end if;
end $$;

-- 확인: 아래를 따로 실행해서 schedule 이 '* * * * *' 로 나오면 성공이에요
-- select jobname, schedule, active from cron.job;
