// 장소 검색: GET /api/search?q=강남역  (로그인 필요)
import { handle, kakao, requireUser } from './_lib.js';

export default handle(async (req, res) => {
  await requireUser(req);
  const q = String(req.query.q || '').trim().slice(0, 60);
  if (q.length < 2) return res.json({ items: [] });
  const j = await kakao(`https://dapi.kakao.com/v2/local/search/keyword.json?size=8&query=${encodeURIComponent(q)}`);
  res.json({
    items: (j.documents || []).map(d => ({ name: d.place_name, addr: d.road_address_name || d.address_name, x: +d.x, y: +d.y }))
  });
});
