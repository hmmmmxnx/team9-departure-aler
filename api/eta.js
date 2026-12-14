// 지금 출발 기준 자동차 소요시간: GET /api/eta?ox=&oy=&dx=&dy=
import { handle, eta, num } from './_lib.js';

export default handle(async (req, res) => {
  const { ox, oy, dx, dy } = req.query;
  const r = await eta({ ox: num(ox), oy: num(oy), dx: num(dx), dy: num(dy) });
  res.json(r);
});
