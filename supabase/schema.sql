-- Supabase > SQL Editor 에 붙여 넣고 Run

create table if not exists devices (
  id text primary key,                 -- 브라우저마다 만들어지는 임의 ID (로그인 없음)
  push jsonb,                          -- 웹 푸시 구독 정보
  created_at timestamptz default now()
);

create table if not exists routes (
  id uuid primary key default gen_random_uuid(),
  device_id text not null references devices(id) on delete cascade,
  name text not null,
  origin_name text, origin_x double precision not null, origin_y double precision not null,
  dest_name text,   dest_x double precision not null,   dest_y double precision not null,
  depart_time text not null,           -- 'HH:MM' (한국 시간)
  days int[] not null,                 -- 0=일 1=월 ... 6=토
  window_hours int not null default 2, -- 출발 몇 시간 전부터 확인할지
  threshold_min int not null default 10, -- 평소보다 몇 분 늦어지면 알림
  baseline_min int not null,           -- 등록할 때 잰 평소 소요시간(분)
  last_alert_date text,                -- 'YYYY-MM-DD' 하루 한 번만 알림
  active boolean not null default true,
  created_at timestamptz default now()
);

create table if not exists checks (     -- 서버가 경로를 확인할 때마다 한 줄
  id bigserial primary key,
  route_id uuid references routes(id) on delete cascade,
  checked_at timestamptz default now(),
  depart_date text,
  predicted_min int,
  delta_min int,
  alerted boolean default false
);

create table if not exists events (     -- 인터뷰 분석용 사용 기록
  id bigserial primary key,
  device_id text,
  type text,
  data jsonb,
  created_at timestamptz default now()
);

-- 브라우저에서 직접 접근하지 못하게 잠금 (서버 함수만 secret 키로 접근)
alter table devices enable row level security;
alter table routes  enable row level security;
alter table checks  enable row level security;
alter table events  enable row level security;
