// 인터뷰 분석용 사용 기록: POST { device, type, data }
import { handle, db, isDevice, optionalUser } from './_lib.js';

const TYPES = ['check', 'send', 'route_add', 'route_edit', 'route_delete', 'push_on', 'push_off', 'open_from_alert', 'schedule_add', 'schedule_move', 'schedule_edit', 'schedule_end', 'cascade', 'calendar', 'login', 'signup', 'remind_on', 'remind_off', 'buffer_set', 'threshold_set', 'place_save'];

export default handle(async (req, res) => {
  const { device, type, data } = req.body || {};
  if (!isDevice(device) || !TYPES.includes(type)) return res.json({ ok: false });
  const user = await optionalUser(req);
  const { dur, baseline, ...rest } = data || {}; // 길찾기로 계산한 소요시간은 기록에 남기지 않음
  await db('events', { method: 'POST', body: { device_id: device, user_id: user ? user.id : null, type, data: rest } });
  res.json({ ok: true });
});
