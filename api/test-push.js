// 테스트 알림: POST  (로그인 필요, 내 모든 기기로)
import { handle, pushUser, fail, requireUser } from './_lib.js';

export default handle(async (req, res) => {
  const user = await requireUser(req);
  const n = await pushUser(user.id, { title: '출발 알림 테스트', body: '알림이 잘 도착했어요. 나갈 때가 되면 이렇게 알려 드릴게요.', url: '/#plan' });
  if (!n) throw fail(404, '알림 구독이 없어요. 알림 켜기를 먼저 눌러 주세요');
  res.json({ ok: true, sent: n });
});
