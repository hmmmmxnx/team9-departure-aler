-- v2 업데이트: 로그인, 1회성 일정, 말투 기억
-- Supabase > SQL Editor > 새 쿼리에 붙여 넣고 Run (한 번만)

-- 기기·경로를 로그인 계정에 연결
alter table devices add column if not exists user_id uuid;
alter table routes  add column if not exists user_id uuid;
alter table events  add column if not exists user_id uuid;
alter table routes  alter column device_id drop not null;

-- 1회성(가변) 일정
alter table routes add column if not exists kind text not null default 'repeat'; -- 'repeat' 고정 경로 / 'once' 1회성 일정
alter table routes add column if not exists date text;          -- 'YYYY-MM-DD'
alter table routes add column if not exists arrive_time text;   -- 'HH:MM' 약속 시각
alter table routes add column if not exists end_time text;      -- 'HH:MM' 끝나는 시각(선택)
alter table routes add column if not exists from_prev boolean not null default false; -- 앞 일정 장소에서 출발
alter table routes add column if not exists contact_name text;  -- 만날 사람
alter table routes alter column days drop not null;

-- 말투 기억
create table if not exists tones (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  label text not null,
  template text not null,
  contact_name text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table if not exists messages (
  id bigserial primary key,
  user_id uuid not null,
  contact_name text,
  tone text,
  text text,
  via text,
  edited boolean,
  created_at timestamptz default now()
);
alter table tones    enable row level security;
alter table messages enable row level security;

create index if not exists routes_user_idx on routes(user_id);
create index if not exists devices_user_idx on devices(user_id);
create index if not exists tones_user_idx on tones(user_id);

-- 서버 계정 권한
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
