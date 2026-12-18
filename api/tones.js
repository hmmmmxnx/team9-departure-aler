// 말투 기억
// GET    /api/tones                 내 말투 목록
// POST   { action:'sent', contact, tone, text, via, edited, vars }   보낸 메시지 저장 (+고친 문장은 그 사람 말투로 기억)
// POST   { action:'save', label, text, vars, contact }               말투 직접 저장
// DELETE /api/tones?id=
import { handle, db, fail, q, requireUser } from './_lib.js';

// 보낸 문장 → 다음에도 쓸 수 있는 틀. 이름·장소·늦는 시간·도착 시각을 빈칸으로 바꿈
function toTemplate(text, v = {}) {
  let s = String(text || '').slice(0, 500);
  const rep = (a, b) => { if (a !== undefined && a !== null && String(a).length) s = s.split(String(a)).join(b); };
  rep(v.eta, '{도착}');
  rep(v.place, '{장소}');
  rep(v.name, '{이름}');
  if (v.late) s = s.replace(new RegExp(`(^|[^0-9])${Number(v.late)}(?=\\s*분)`, 'g'), '$1{분}');
  return s;
}

export default handle(async (req, res) => {
  const user = await requireUser(req);

  if (req.method === 'GET') {
    const tones = await db(`tones?user_id=eq.${q(user.id)}&order=updated_at.desc&limit=30`);
    return res.json({ tones });
  }

  if (req.method === 'POST') {
    const b = req.body || {};
    const contact = String(b.contact || '').trim().slice(0, 30);
    if (b.action === 'sent') {
      await db('messages', { method: 'POST', body: { user_id: user.id, contact_name: contact || null, tone: String(b.tone || '').slice(0, 60), text: String(b.text || '').slice(0, 1000), via: String(b.via || '').slice(0, 20), edited: !!b.edited } });
      let remembered = null;
      if (b.edited && contact && b.tone !== 'postpone') {
        const label = `${contact}에게 쓴 말투`, template = toTemplate(b.text, b.vars);
        const [ex] = await db(`tones?user_id=eq.${q(user.id)}&contact_name=eq.${q(contact)}&label=eq.${q(label)}&limit=1`);
        if (ex) await db(`tones?id=eq.${q(ex.id)}`, { method: 'PATCH', body: { template, updated_at: new Date().toISOString() } });
        else await db('tones', { method: 'POST', body: { user_id: user.id, label, template, contact_name: contact } });
        remembered = label;
      }
      return res.json({ ok: true, remembered });
    }
    if (b.action === 'save') {
      const label = String(b.label || '').trim().slice(0, 20);
      if (!label) throw fail(400, '말투 이름을 적어 주세요');
      const [row] = await db('tones', { method: 'POST', prefer: 'return=representation', body: { user_id: user.id, label, template: toTemplate(b.text, b.vars), contact_name: contact || null } });
      return res.json({ tone: row });
    }
    throw fail(400, '잘못된 요청이에요');
  }

  if (req.method === 'DELETE') {
    const id = String(req.query.id || '');
    if (!/^[0-9a-f-]{36}$/.test(id)) throw fail(400, '잘못된 요청이에요');
    await db(`tones?id=eq.${q(id)}&user_id=eq.${q(user.id)}`, { method: 'DELETE' });
    return res.json({ ok: true });
  }
  throw fail(405, '지원하지 않는 요청이에요');
});
