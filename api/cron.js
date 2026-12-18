// 10분마다 외부에서 호출: 오늘 출발 n시간 전 구간에 있는 고정 경로·1회성 일정을 확인하고, 평소보다 늦어지면 알림
// 호출 예: GET /api/cron  (헤더 Authorization: Bearer <CRON_SECRET>)
import { handle, db, eta, push, fail, q, kstParts, kstAt, kstDate, kstHM, cascade } from './_lib.js';

export default handle(async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || (req.headers.authorization || '') !== `Bearer ${secret}`) throw fail(401, 'unauthorized');

  const now = Date.now(), p = kstParts(now), today = kstDate(now);
  const routes = await db('routes?active=eq.true');
  const devs = await db('devices?push=not.is.null&select=id,user_id,push');
  const targets = r => devs.filter(d => (r.user_id ? d.user_id === r.user_id : d.id === r.device_id));
  const out = [];

  for (const r of routes) {
    if (r.kind === 'once') { if (r.date !== today) continue; }
    else if (!(r.days || []).includes(p.dow)) continue;
    const dep = kstAt(p, r.depart_time);
    if (now < dep - r.window_hours * 3600e3 || now >= dep) continue;

    try {
      const { sec } = await eta({ ox: r.origin_x, oy: r.origin_y, dx: r.dest_x, dy: r.dest_y, departAt: dep });
      const pred = Math.round(sec / 60), delta = pred - r.baseline_min;
      let alerted = false;

      if (delta >= r.threshold_min && r.last_alert_date !== today) {
        const rec = kstHM(dep - delta * 60e3);
        let title, body;
        if (r.kind === 'once') {
          title = `'${r.name}' ${delta}분 일찍 나가세요`;
          body = `${r.arrive_time} 약속 · ${r.depart_time} 출발 시 ${pred}분 예상(평소 ${r.baseline_min}분). ${rec}에 출발하면 제시간에 도착해요.`;
          const day = routes.filter(x => x.kind === 'once' && x.user_id === r.user_id && x.date === today).sort((a, b) => a.arrive_time.localeCompare(b.arrive_time));
          const next = cascade(day, day.findIndex(x => x.id === r.id), delta)[0];
          if (next) body += ` 일찍 못 나가면 '${next.title}'은 ${next.to}로 미루는 걸 추천해요.`;
        } else {
          title = `오늘은 ${delta}분 일찍 나가세요`;
          body = `${r.name}: ${r.depart_time} 출발 시 ${pred}분 예상(평소 ${r.baseline_min}분). ${rec}에 출발하면 평소 시각에 도착해요.`;
        }
        for (const d of targets(r)) {
          const ok = await push(d.push, { title, body, url: `/?route=${r.id}#${r.kind === 'once' ? 'plan' : 'routine'}`, tag: r.id });
          if (ok === 'gone') await db(`devices?id=eq.${q(d.id)}`, { method: 'PATCH', body: { push: null } });
          else alerted = true;
        }
        await db(`routes?id=eq.${r.id}`, { method: 'PATCH', body: { last_alert_date: today } });
      }

      await db('checks', { method: 'POST', body: { route_id: r.id, depart_date: today, predicted_min: pred, delta_min: delta, alerted } });
      out.push({ id: r.id, kind: r.kind, pred, delta, alerted });
    } catch (e) {
      console.error(r.id, e);
      out.push({ id: r.id, error: e.message });
    }
  }

  res.json({ date: today, time: kstHM(now), checked: out.length, results: out });
});
