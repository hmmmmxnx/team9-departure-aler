// 10분마다 외부에서 호출: 오늘 출발 n시간 전 구간에 있는 경로를 확인하고, 평소보다 늦어지면 알림
// 호출 예: GET /api/cron  (헤더 Authorization: Bearer <CRON_SECRET>)
import { handle, db, eta, push, fail, kstParts, kstAt, kstDate, kstHM } from './_lib.js';

export default handle(async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || (req.headers.authorization || '') !== `Bearer ${secret}`) throw fail(401, 'unauthorized');

  const now = Date.now(), p = kstParts(now), today = kstDate(now);
  const routes = await db('routes?active=eq.true&select=*,devices(push)');
  const out = [];

  for (const r of routes) {
    if (!r.days.includes(p.dow)) continue;
    const dep = kstAt(p, r.depart_time);
    if (now < dep - r.window_hours * 3600e3 || now >= dep) continue;

    try {
      const { sec } = await eta({ ox: r.origin_x, oy: r.origin_y, dx: r.dest_x, dy: r.dest_y, departAt: dep });
      const pred = Math.round(sec / 60), delta = pred - r.baseline_min;
      let alerted = false;

      if (delta >= r.threshold_min && r.last_alert_date !== today) {
        const sub = r.devices && r.devices.push;
        if (sub) {
          const rec = kstHM(dep - delta * 60e3);
          const ok = await push(sub, {
            title: `오늘은 ${delta}분 일찍 나가세요`,
            body: `${r.name}: ${r.depart_time} 출발 시 ${pred}분 예상(평소 ${r.baseline_min}분). ${rec}에 출발하면 평소 시각에 도착해요.`,
            url: `/?route=${r.id}#routine`, tag: r.id
          });
          if (ok === 'gone') await db(`devices?id=eq.${r.device_id}`, { method: 'PATCH', body: { push: null } });
          else alerted = true;
        }
        await db(`routes?id=eq.${r.id}`, { method: 'PATCH', body: { last_alert_date: today } });
      }

      await db('checks', { method: 'POST', body: { route_id: r.id, depart_date: today, predicted_min: pred, delta_min: delta, alerted } });
      out.push({ id: r.id, pred, delta, alerted });
    } catch (e) {
      console.error(r.id, e);
      out.push({ id: r.id, error: e.message });
    }
  }

  res.json({ date: today, time: kstHM(now), checked: out.length, results: out });
});
