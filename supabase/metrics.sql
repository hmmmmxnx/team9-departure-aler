-- 주간 지표: Supabase > SQL Editor 에 전체를 붙여 넣고 Run (보기만 해요. 아무것도 바꾸지 않으니 여러 번 실행해도 괜찮아요)
-- 결과 표는 오른쪽 아래 Export 로 CSV 파일로 저장해 두세요
-- 바꿀 곳은 아래 두 군데뿐이에요: ① 팀원·시험용 계정의 이메일 ② 주차별 날짜
-- 날짜는 모두 한국 시간. 'n일 안'은 가입한 날(또는 첫 알림을 받은 날)의 n일 뒤까지예요
with
team(email) as (values                      -- ① 빼고 계산할 계정
  ('team1@example.com'),
  ('team2@example.com')
),
weeks(week, d1, d2) as (values              -- ② 주차(가입 시기이자 주간 집계 기간)
  ('1주차', date '2026-12-26', date '2027-01-02'),
  ('2주차', date '2027-01-03', date '2027-01-08')
),
today as (select (now() at time zone 'Asia/Seoul')::date as d),
users as (                                  -- 가입자
  select u.id, (u.created_at at time zone 'Asia/Seoul')::date as joined
  from auth.users u where lower(u.email) not in (select lower(email) from team)
),
ev as (
  select e.id as seq, e.user_id, e.device_id, e.type, e.data, e.created_at as ts, (e.created_at at time zone 'Asia/Seoul')::date as d
  from events e join users u on u.id = e.user_id
),
got as (select user_id, data->>'id' as appt, min(d) as d from ev where type = 'alert_sent' and data->>'kind' = 'depart' and data->>'ok' = 'true' group by 1, 2), -- 출발 알림을 받은 약속
watched as (select user_id, d from ev where type = 'alert_sent' and data->>'kind' in ('route_depart', 'route_delay') and data->>'ok' = 'true'), -- 자주 가는 길의 출발·지연 알림을 받은 날
made as (select user_id, data->>'id' as appt, d, case type when 'remind_on' then '지금 약속' else '일정' end as tab from ev where type in ('schedule_add', 'remind_on')), -- 약속 등록
active as (select user_id, d, 'appt' as via from got union all select user_id, d, 'route' from watched),
person as (                                 -- 사람마다 한 줄
  select u.id, u.joined, w.week,
    (select min(d) from active a where a.user_id = u.id) as act,
    (select min(d) from got g where g.user_id = u.id) as act_appt,
    (select min(d) from watched r where r.user_id = u.id) as act_route
  from users u join weeks w on u.joined between w.d1 and w.d2
),
kept as (                                   -- 유지했는지
  select p.*,
    exists (select 1 from made m where m.user_id = p.id and m.d between p.act_appt + 1 and p.act_appt + 7) as keep_appt,
    -- 7일이 지난 날이 끝날 때(그날이 오늘이면 지금) 경로가 남아 있고 알림이 켜진 기기가 있는지
    exists (select 1 from ev a where a.user_id = p.id and a.type = 'route_add' and a.d <= p.act_route + 7
      and not exists (select 1 from ev x where x.user_id = p.id and x.type = 'route_delete' and x.data->>'id' = a.data->>'id' and x.d <= p.act_route + 7))
    and exists (select 1 from (select distinct on (device_id) type from ev where user_id = p.id and type in ('push_on', 'push_off') and d <= p.act_route + 7 order by device_id, seq desc) s where s.type = 'push_on') as keep_route
  from person p
),
appt as (                                   -- 약속마다 한 줄. 일정을 수정했으면 마지막 날짜·시각
  select m.user_id, m.appt, m.tab, l.at, g.d as got_on,
    (select min(ts) from ev x where x.user_id = m.user_id and x.data->>'id' = m.appt and x.type in ('schedule_delete', 'remind_off')) as gone
  from made m
  cross join lateral (select ((data->>'date') || ' ' || (data->>'time'))::timestamp at time zone 'Asia/Seoul' as at from ev x
    where x.user_id = m.user_id and x.data->>'id' = m.appt and x.type in ('schedule_add', 'remind_on', 'schedule_edit', 'schedule_move') order by seq desc limit 1) l
  left join got g on g.user_id = m.user_id and g.appt = m.appt
),
due as (                                    -- 시각이 지난 약속. 알림을 받기 전에, 약속 시각보다 먼저 지운 것은 뺌
  select a.*, w.week from appt a join weeks w on (a.at at time zone 'Asia/Seoul')::date between w.d1 and w.d2
  where a.at <= now() and (a.got_on is not null or a.gone is null or a.gone > a.at)
),
told as (                                   -- 출발·지연 알림을 받은 날(모든 탭)
  select e.user_id, e.d, coalesce(m.tab, '자주 가는 길') as tab from ev e left join made m on m.user_id = e.user_id and m.appt = e.data->>'id' and e.data->>'kind' in ('depart', 'delay')
  where e.type = 'alert_sent' and e.data->>'ok' = 'true' and e.data->>'kind' in ('depart', 'delay', 'route_depart', 'route_delay')
),
days as (                                   -- 한 주에 며칠 알림을 받았는지
  select w.week, t.user_id, count(distinct t.d) as n from weeks w join told t on t.d between w.d1 and w.d2 group by 1, 2
),
reg as (                                    -- 그 주에 약속이나 경로의 시각이 지난 사람(탭마다 한 줄). 경로는 지금 저장된 요일·출발 시각으로 계산
  select distinct week, user_id, tab from due
  union select w.week, a.user_id, '자주 가는 길' from ev a join routes r on r.id::text = a.data->>'id' and r.kind <> 'once'
    join weeks w on true cross join lateral generate_series(w.d1, w.d2, interval '1 day') g
    cross join lateral (select (g::date + r.depart_time::time) at time zone 'Asia/Seoul' as at) l
  where a.type = 'route_add' and extract(dow from g)::int = any(r.days) and l.at > a.ts and l.at <= now()
    and not exists (select 1 from ev x where x.user_id = a.user_id and x.type = 'route_delete' and x.data->>'id' = a.data->>'id' and x.ts < l.at)
),
kpi as (                                    -- 그중 그 주에 알림을 받았는지. tab이 '모두'면 어느 탭이든
  select g.week, g.user_id, g.tab, exists (select 1 from told t join weeks w on w.week = g.week where t.user_id = g.user_id and t.d between w.d1 and w.d2 and t.tab = g.tab) as ok from reg g
  union all select g.week, g.user_id, '모두', exists (select 1 from days s where s.week = g.week and s.user_id = g.user_id) from (select distinct week, user_id from reg) g
),
looked as (                                 -- '지금 약속'에서 도착 시간을 확인한 날 수
  select w.week, e.user_id, count(distinct e.d) as n from weeks w join ev e on e.d between w.d1 and w.d2 and e.type = 'check' group by 1, 2
),
answers as (                                -- 설문 1: 사람마다, 1차·2차마다 가장 최근 답변
  select distinct on (e.user_id, e.data->>'round') e.user_id, (e.data->>'round') || '차 설문' as week, e.data->'answers' as a from ev e
  where e.type = 'survey_answer' and e.data->>'survey' = 'main' order by e.user_id, e.data->>'round', e.seq desc
),
result(ord, name, week, num, den, goal, note) as (
  select 1, '획득: 가입자 수', week, count(*), null::bigint, null, '' from person group by week
  union all select 2, '획득→활성화(활성화율, 가입 후 7일)', week, count(*) filter (where act <= joined + 7), count(*), '40%', '가입하고 7일이 지난 사람만' from person, today where today.d >= joined + 7 group by week
  union all select 3, '  활성화율(지금까지, 참고용)', week, count(*) filter (where act <= joined + 7), count(*), null, '7일이 안 지난 사람도 포함해서 아직 오를 수 있음' from person group by week
  union all select 4, '  코호트 비교: 가입 후 3일 활성화율', week, count(*) filter (where act <= joined + 3), count(*), null, '가입하고 3일이 지난 사람만' from person, today where today.d >= joined + 3 group by week
  union all select 5, '  약속으로 활성화한 비율(지금까지)', week, count(*) filter (where act_appt <= joined + 7), count(*), null, '' from person group by week
  union all select 6, '  자주 가는 길로 활성화한 비율(지금까지)', week, count(*) filter (where act_route <= joined + 7), count(*), null, '' from person group by week
  union all select 7, '활성화→유지: 약속(리텐션)', week, count(*) filter (where keep_appt), count(*), '30%', '첫 출발 알림을 받고 7일이 지난 사람만' from kept, today where today.d >= act_appt + 7 group by week
  union all select 8, '활성화→유지: 자주 가는 길', week, count(*) filter (where keep_route), count(*), null, '활성화하고 7일이 지난 사람만' from kept, today where today.d >= act_route + 7 group by week
  union all select 9, 'WAU', w.week, count(distinct a.user_id), null, null, '약속 또는 자주 가는 길' from weeks w join active a on a.d between w.d1 and w.d2 group by w.week
  union all select 10, '  WAU: 약속', w.week, count(distinct a.user_id), null, null, '' from weeks w join active a on a.d between w.d1 and w.d2 and a.via = 'appt' group by w.week
  union all select 11, '  WAU: 자주 가는 길', w.week, count(distinct a.user_id), null, null, '' from weeks w join active a on a.d between w.d1 and w.d2 and a.via = 'route' group by w.week
  union all select 12, 'North Star Metric: 2일 이상 알림을 받은 사람 수', week, count(*) filter (where n >= 2), null, null, '모든 탭의 출발·지연 알림. 서로 다른 날' from days group by week
  union all select 13, 'KPI: 등록한 사람 중 알림을 받은 사람', week, count(*) filter (where ok), count(*), '60%', '그 주에 약속이나 경로의 시각이 지난 사람 중' from kpi where tab = '모두' group by week
  union all select 14, '  KPI: ' || tab, week, count(*) filter (where ok), count(*), null, '' from kpi where tab <> '모두' group by week, tab
  union all select 15, '  알림을 받은 사람 중 2일 이상 받은 사람', week, count(*) filter (where n >= 2), count(*), null, '' from days group by week
  union all select 15, '참고: 지금 약속을 2일 이상 확인한 사람 수', week, count(*) filter (where n >= 2), null, null, '도착 시간 확인. 활성화에는 넣지 않음' from looked group by week
  union all select 16, '설문: 알림 만족도', week, count(*) filter (where a->>'alert' = '도움이 됐어요'), count(*), '60%', '응답자 중' from answers group by week
  union all select 17, '설문: 편해진 정도', week, count(*) filter (where a->>'compare' in ('조금 편해요', '훨씬 편해요')), count(*), '60%', '응답자 중' from answers group by week
  union all select 18, '설문: 전환 의향', week, count(*) filter (where a->>'next' = '이 앱'), count(*), '60%', '응답자 중' from answers group by week
  union all select 19, '설문: 추천 의향', week, count(*) filter (where a->>'recommend' = '있어요'), count(*), null, '응답자 중' from answers group by week
  union all select 20, '기준 확인: 활성화한 사람이 새 약속을 등록한 비율', week, count(*) filter (where again), count(*), null, '아래보다 높아야 활성화 기준이 맞음'
    from (select p.week, exists (select 1 from made m where m.user_id = p.id and m.d > p.joined) as again from person p where act is not null) s group by week
  union all select 21, '기준 확인: 활성화하지 않은 사람이 새 약속을 등록한 비율', week, count(*) filter (where again), count(*), null, '가입 다음 날 이후에 등록'
    from (select p.week, exists (select 1 from made m where m.user_id = p.id and m.d > p.joined) as again from person p where act is null) s group by week
)
select name as "지표", week as "주차", num as "해당", den as "전체",
  case when den > 0 then round(100.0 * num / den) || '%' end as "값",
  goal as "목표", note as "설명"
from result order by ord, week;
