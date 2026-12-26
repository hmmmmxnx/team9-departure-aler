// 출발 알림 설정 (로그인 필요)
// GET    /api/alerts                         여유 시간 + 지연 알림 기준 + 예약한 출발 알림
// PUT    { buffer: 5|10|15|20 }              여유 시간 변경
// PUT    { threshold: 5|10|15|20 }           '자주 가는 길'의 지연 알림 기준 변경
// PUT    { guide: true } · { consent: true }  처음 안내를 봤음 · 개인정보 안내에 동의함(GET의 guide·consent)
// POST   { origin, dest, mode, appt, min }   '지금 약속' 출발 알림 예약 (origin·dest: _lib.js의 '장소' 모양, appt: UTC 밀리초, min: 화면에 보여 준 소요시간)
//        그 뒤 확인과 알림은 cron이 '일정'과 같은 규칙으로 함
// DELETE /api/alerts?id=                     예약 취소
import { handle, db, fail, placeIn, q, requireUser, plannedMin, MODES, BUFFERS, DEFAULT_BUFFER, THRESHOLDS, DEFAULT_THRESHOLD, logEvent, kstDate, kstHM } from './_lib.js';

// told: 출발 알림을 이미 보냈는지
const out = r => ({
  id: r.id, mode: r.mode, appt: Date.parse(r.appt_at), min: plannedMin(r, r.last_min), told: !!r.depart_alert_key,
  origin: r.origin, dest: r.dest
});

export default handle(async (req, res) => {
  const user = await requireUser(req);
  const uid = q(user.id), now = Date.now();

  if (req.method === 'GET') {
    const [set, rem] = await Promise.all([
      db(`user_settings?user_id=eq.${uid}&select=buffer_min,threshold_min,guided,consent_at`),
      db(`reminders?user_id=eq.${uid}&appt_at=gt.${q(new Date(now).toISOString())}&order=appt_at`)
    ]);
    return res.json({ buffer: set[0] ? set[0].buffer_min : DEFAULT_BUFFER, threshold: set[0] ? set[0].threshold_min : DEFAULT_THRESHOLD, guide: !!(set[0] && set[0].guided), consent: !!(set[0] && set[0].consent_at), reminders: rem.map(out) });
  }

  if (req.method === 'PUT') {
    const b = req.body || {}, body = {}; // 보낸 값만 바꾸고 나머지 설정은 그대로 둠
    if (b.buffer !== undefined) {
      if (!BUFFERS.includes(b.buffer)) throw fail(400, '여유 시간을 다시 골라 주세요');
      body.buffer_min = b.buffer;
    }
    if (b.threshold !== undefined) {
      if (!THRESHOLDS.includes(b.threshold)) throw fail(400, '지연 알림 기준을 다시 골라 주세요');
      body.threshold_min = b.threshold;
    }
    if (b.guide === true) body.guided = true;
    if (b.consent === true) body.consent_at = new Date(now).toISOString();
    if (!Object.keys(body).length) throw fail(400, '바꿀 설정이 없어요');
    await db('user_settings?on_conflict=user_id', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: user.id, ...body, updated_at: new Date(now).toISOString() } });
    return res.json({ ok: true });
  }

  if (req.method === 'POST') {
    const b = req.body || {}, appt = Number(b.appt), min = b.min;
    if (!MODES.includes(b.mode)) throw fail(400, '이동 방식을 다시 골라 주세요');
    if (!Number.isInteger(min) || min < 1 || min > 1440) throw fail(400, '이동 시간을 다시 확인해 주세요');
    const origin = placeIn(b.origin), dest = placeIn(b.dest);
    if (!Number.isFinite(appt) || appt - now > 2 * 864e5) throw fail(400, '약속 시각이 올바르지 않아요');
    if (appt - min * 60e3 <= now) throw fail(400, '이미 출발했어야 하는 시각이에요. 지금 바로 출발하세요');
    const appt_at = new Date(appt).toISOString();
    const body = {
      mode: b.mode, origin, dest,
      baseline_min: min, last_min: null, alerted_min: null, last_checked_at: null, depart_alert_key: null, eased_key: null
    };
    // 같은 시각의 약속을 다시 예약하면 이전 예약을 바꿈
    let [row] = await db(`reminders?user_id=eq.${uid}&appt_at=eq.${q(appt_at)}`, { method: 'PATCH', prefer: 'return=representation', body });
    if (!row) {
      [row] = await db('reminders', { method: 'POST', prefer: 'return=representation', body: { user_id: user.id, appt_at, ...body } });
      await logEvent(user.id, 'remind_on', { id: row.id, date: kstDate(appt), time: kstHM(appt), mode: b.mode });
    }
    return res.json({ reminder: out(row) });
  }

  if (req.method === 'DELETE') {
    const id = String(req.query.id || '');
    if (!/^[0-9a-f-]{36}$/.test(id)) throw fail(400, '잘못된 요청이에요');
    const gone = await db(`reminders?id=eq.${q(id)}&user_id=eq.${uid}`, { method: 'DELETE', prefer: 'return=representation' });
    if (gone.length) await logEvent(user.id, 'remind_off', { id });
    return res.json({ ok: true });
  }
  throw fail(405, '지원하지 않는 요청이에요');
});
