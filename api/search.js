// 장소 검색 · 자주 쓰는 장소 (로그인 필요)
// GET    /api/search?q=강남역                카카오 장소 검색
// GET    /api/search?word=강남역&id=123      저장한 장소의 지금 좌표(검색어로 다시 검색해 ID가 같은 곳을 찾음). 저장하지 않음
// GET    /api/search?saved=1                내가 저장한 장소(저장한 순서)
// POST   { label, place, sure }             장소 저장. 같은 이름이 이미 있으면 저장하지 않고 { exists }를 돌려줌. 그 장소로 바꾸려면 sure:true
// PATCH  { id, label, place }               저장한 이름·장소 변경 (이미 등록한 일정·경로는 그대로)
// DELETE /api/search?id=                    저장한 장소 지우기
// label: 사용자가 붙인 이름('집'), place: { word, id } 또는 { x, y } (저장 규칙은 _lib.js의 '장소' 참고)
import { handle, db, fail, locate, placeIn, q, requireUser, samePlace, searchPlaces } from './_lib.js';

const MAX_PLACES = 20;
const UUID = /^[0-9a-f-]{36}$/;
const clean = (v, n) => String(v || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, n);
const COLS = 'select=id,label,place';

export default handle(async (req, res) => {
  const user = await requireUser(req);
  const mine = `user_id=eq.${q(user.id)}`;

  if (req.method === 'GET') {
    if (req.query.saved) return res.json({ places: await db(`places?${mine}&${COLS}&order=created_at`) });
    req.quiet = !!req.query.id; // 화면이 저절로 하는 확인이라 실패해도 이용 기록에 남기지 않음
    if (req.query.id) return res.json(await locate(placeIn({ word: req.query.word, id: req.query.id })));
    const word = String(req.query.q || '').trim().slice(0, 60);
    if (word.length < 2) return res.json({ items: [] });
    const j = await searchPlaces(word, 8);
    return res.json({
      items: (j.documents || []).map(d => ({ id: String(d.id), name: d.place_name, addr: d.road_address_name || d.address_name, x: +d.x, y: +d.y }))
    });
  }

  if (req.method === 'POST' || req.method === 'PATCH') {
    const b = req.body || {}, label = clean(b.label, 20);
    if (!label) throw fail(400, '이름을 적어 주세요');
    const { name, ...place } = placeIn(b.place), body = { label, place };
    const all = await db(`places?${mine}&${COLS}`), same = all.find(p => p.label === label);
    if (req.method === 'PATCH') {
      const id = String(b.id || '');
      if (!UUID.test(id)) throw fail(400, '잘못된 요청이에요');
      if (same && same.id !== id) throw fail(400, `'${label}'은(는) 이미 쓰고 있는 이름이에요. 다른 이름을 적어 주세요`);
      const old = all.find(p => p.id === id);
      if (!old) throw fail(404, '저장한 장소를 찾지 못했어요');
      if (!samePlace(old.place, place)) await locate({ name: label, ...place });
      const [row] = await db(`places?id=eq.${q(id)}&${mine}`, { method: 'PATCH', prefer: 'return=representation', body });
      if (!row) throw fail(404, '저장한 장소를 찾지 못했어요');
      return res.json({ ok: true });
    }
    if (same) {
      if (b.sure !== true) return res.json({ exists: same });
      await locate({ name: label, ...place });
      await db(`places?id=eq.${q(same.id)}&${mine}`, { method: 'PATCH', body });
      return res.json({ ok: true });
    }
    if (all.length >= MAX_PLACES) throw fail(400, `장소는 ${MAX_PLACES}곳까지 저장할 수 있어요. 설정에서 안 쓰는 장소를 지워 주세요`);
    await locate({ name: label, ...place }); // 다음에도 이 검색어로 찾을 수 있는지 확인
    await db('places', { method: 'POST', body: { user_id: user.id, ...body } });
    return res.json({ ok: true });
  }

  if (req.method === 'DELETE') {
    const id = String(req.query.id || '');
    if (!UUID.test(id)) throw fail(400, '잘못된 요청이에요');
    await db(`places?id=eq.${q(id)}&${mine}`, { method: 'DELETE' });
    return res.json({ ok: true });
  }
  throw fail(405, '지원하지 않는 요청이에요');
});
