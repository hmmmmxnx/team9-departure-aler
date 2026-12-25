-- 프로젝트가 끝나는 2027년 1월 9일에 사용자 정보를 모두 지우는 SQL (가입 화면에서 약속한 내용)
-- 되돌릴 수 없어요. 발표에 필요한 지표(metrics.sql 결과)를 먼저 파일로 저장하세요.
-- Supabase > SQL Editor > 새 쿼리에 붙여 넣고 Run. 실수로 일찍 실행하면 아무것도 지우지 않고 멈춰요.
do $$
begin
  if (now() at time zone 'Asia/Seoul')::date < date '2027-01-09' then
    raise exception '아직 2027년 1월 9일이 아니에요. 아무것도 지우지 않았어요.';
  end if;
  truncate checks, routes, devices, events, reminders, contacts, places, tones, messages, surveys, user_settings;
  delete from auth.users;
end $$;

-- 확인: 0이 나오면 모두 지워진 거예요
select (select count(*) from auth.users) + (select count(*) from events) + (select count(*) from routes) as "남은 정보";
