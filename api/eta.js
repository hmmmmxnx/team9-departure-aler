// 지금 출발 기준 소요시간: GET /api/eta?ox=&oy=&dx=&dy=&mode=car|transit|walk|bike  (로그인 필요, mode를 안 보내면 자동차)
// 대중교통은 단계별 안내(options)도 함께 돌려줌. 저장하지 않음
import { handle, etaBy, fail, num, requireUser, MODES } from './_lib.js';

export default handle(async (req, res) => {
  await requireUser(req);
  const { ox, oy, dx, dy, mode = 'car' } = req.query;
  if (!MODES.includes(mode)) throw fail(400, '이동 방식을 다시 골라 주세요');
  const r = await etaBy(mode, { ox: num(ox), oy: num(oy), dx: num(dx), dy: num(dy) });
  res.json(r);
});
