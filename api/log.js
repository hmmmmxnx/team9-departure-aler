// 인터뷰 분석용 사용 기록: POST { device, type, data }
import { handle, db, isDevice, optionalUser } from './_lib.js';

const TYPES = ['check', 'send', 'route_add', 'route_delete', 'push_on', 'open_from_alert', 'schedule_add', 'schedule_move', 'cascade', 'calendar', 'login', 'signup'];

export default handle(async (req, res) => {
  const { device, type, data } = req.body || {};
  if (!isDevice(device) || !TYPES.includes(type)) return res.json({ ok: false });
  const user = await optionalUser(req);
  await db('events', { method: 'POST', body: { device_id: device, user_id: user ? user.id : null, type, data: data || {} } });
  res.json({ ok: true });
});
