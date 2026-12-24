-- 배포가 끝난 뒤 실행하세요. 1분마다 /api/cron 을 불러 출발 알림을 보냅니다(교통 확인은 서버가 10분마다만 해요).
-- 아래 두 곳을 바꾸세요: YOUR-APP.vercel.app, YOUR_CRON_SECRET

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'team9-check-routes',
  '* * * * *',
  $$
  select net.http_get(
    url := 'https://YOUR-APP.vercel.app/api/cron',
    headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET')
  );
  $$
);

-- 잘 돌고 있는지 확인:   select * from cron.job_run_details order by start_time desc limit 5;
-- 응답 내용 확인:        select status_code, content from net._http_response order by created desc limit 5;
-- 멈추기:                select cron.unschedule('team9-check-routes');
