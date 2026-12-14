// 장소 검색: GET /api/search?q=강남역
import { handle, kakao } from './_lib.js';

export default handle(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60);
  if (q.length < 2) return res.json({ items: [] });
  const j = await kakao(`https://dapi.kakao.com/v2/local/search/keyword.json?size=8&query=${encodeURIComponent(q)}`);
  res.json({
    items: (j.documents || []).map(d => ({ name: d.place_name, addr: d.road_address_name || d.address_name, x: +d.x, y: +d.y }))
  });
});
