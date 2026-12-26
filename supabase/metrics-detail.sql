-- 자세히 보기: 필요한 것만 마우스로 골라 Run (Supabase 는 고른 부분만 실행해요). 보기만 하고 아무것도 바꾸지 않아요
-- 팀원 계정도 함께 나와요

-- 1. 기록 점검: 내 계정의 기록을 순서대로 보기 (이메일을 바꾸세요)
--    알림 발송(alert_sent)과 교통 확인(route_check)은 카카오 규칙 때문에 날짜만 남아서 0시로 나와요. 순서는 번호(id)로 보세요
select e.id, e.created_at at time zone 'Asia/Seoul' as "한국 시각", e.type, e.data
from events e join auth.users u on u.id = e.user_id
where u.email = 'me@example.com' order by e.id desc limit 200;

-- 2. 어디에서 막혔나: 종류와 이유별 횟수와 사람 수
select type as "종류", coalesce(data->>'why', data->>'form', data->>'kind', '') as "이유",
  count(*) as "횟수", count(distinct user_id) as "사람 수"
from events
where type in ('push_fail', 'form_leave', 'search_none', 'route_fail') or (type = 'alert_sent' and data->>'ok' = 'false')
group by 1, 2 order by 4 desc, 3 desc;

-- 3. 무엇을 쓰나: 행동별 횟수와 사람 수
select type as "행동", coalesce(data->>'name', data->>'from', data->>'tab', '') as "내용", count(*) as "횟수", count(distinct user_id) as "사람 수"
from events group by 1, 2 order by 4 desc, 3 desc;

-- 4. 설문 답변 전체
select e.created_at at time zone 'Asia/Seoul' as "한국 시각", u.email, e.data->>'survey' as "설문", e.data->>'round' as "몇 차", e.data->'answers' as "답변"
from events e left join auth.users u on u.id = e.user_id where e.type = 'survey_answer' order by e.id desc;

-- 4-1. 설문 문항마다 답을 고른 사람 수(중복 선택은 고른 답마다 셈. 직접 적은 글은 4번에서 보세요)
select e.data->>'round' as "몇 차", k.key as "문항", o.v as "답", count(distinct e.user_id) as "사람 수"
from events e cross join lateral jsonb_each(e.data->'answers') k
cross join lateral (select jsonb_array_elements_text(case when jsonb_typeof(k.value) = 'array' then k.value else jsonb_build_array(k.value) end) as v) o
where e.type = 'survey_answer' and k.key <> 'opinion' and k.key not like '%\_etc'
group by 1, 2, 3 order by 1, 2, 4 desc;

-- 5. 설문 응답률: 띄움·건너뜀·응답, 요청 알림을 보냄·누름
select data->>'survey' as "설문", type as "행동", count(*) as "횟수", count(distinct user_id) as "사람 수"
from events where type like 'survey_%' group by 1, 2 order by 1, 2;

-- 6. 불편한 점: 설정에서 보낸 것과 설문에 적은 것
select created_at at time zone 'Asia/Seoul' as "한국 시각",
  coalesce(data->>'kind', '설문 ' || (data->>'survey')) as "종류", coalesce(data->>'text', data->'answers'->>'opinion') as "내용"
from events where type = 'feedback' or (type = 'survey_answer' and data->'answers' ? 'opinion') order by id desc;
