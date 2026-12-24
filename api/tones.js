// 말투 기억 · 저장한 이름
// GET    /api/tones                 내 말투 목록 + 저장한 이름(최근에 쓴 순서)
// POST   { action:'sent', contact, tone, text, via, edited, vars }   보낸 메시지 저장 (+저장한 이름이면 이번에 쓴 말투를 기억)
// POST   { action:'contact', contact, tone, text, edited, vars }     이름을 저장하고 이번에 쓴 말투를 기억
// POST   { action:'save', label, text, vars, contact }               말투 직접 저장
// DELETE /api/tones?id=              말투 지우기
// DELETE /api/tones?contact=         저장한 이름과 그 사람에게 쓴 말투 지우기
import { handle, db, fail, q, requireUser } from './_lib.js';

/* 문장 속 시간 표현 찾기: 화면의 숫자와 똑같이 적지 않아도('20분쯤', '세 시 반') 다음에 그때의 시간으로 바뀌게 함 */
const HOURS = ['한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열한', '열두'];
const HOUR = `\\d{1,2}|(?<![가-힣])(?:${[...HOURS].reverse().join('|')})`;
const TENS = '[이삼사오]?십[일이삼사오육칠팔구]?'; // '이십 분'처럼 한글로 적은 분
const CLOCK = new RegExp(`(?:(?:오전|오후|아침|점심|낮|저녁|밤|새벽)\\s*)?(?<![\\d:])(?:(\\d{1,2}):(\\d{2})(?!\\d)|(${HOUR})\\s*시(?!간)(?:\\s*(\\d{1,2}|${TENS})\\s*분|\\s*(반))?)`, 'g');
const SPAN = new RegExp(`(?<!\\d)(?:(${HOUR})\\s*시간(?:\\s*(\\d{1,2}|${TENS})\\s*분|\\s*(반))?|(\\d{1,3}|(?<![가-힣])${TENS})\\s*분)`, 'g');
const digit = c => '일이삼사오육칠팔구'.indexOf(c) + 1;
function numOf(s) {
  if (!s) return 0;
  if (/^\d+$/.test(s)) return Number(s);
  if (HOURS.includes(s)) return HOURS.indexOf(s) + 1;
  const [a, b] = s.split('십');
  return (a ? digit(a) : 1) * 10 + (b ? digit(b) : 0);
}
const clockMin = s => { const m = String(s || '').match(/(\d{1,2}):(\d{2})/); return m ? (m[1] % 12) * 60 + Number(m[2]) : null; };
const apart = (a, b) => { const d = Math.abs(a - b) % 720; return Math.min(d, 720 - d); }; // 오전·오후를 안 적는 경우가 많아 12시간 단위로 비교
const close = (a, b) => b > 0 && Math.abs(a - b) <= Math.max(5, b * 0.3); // 23분을 '20분'·'30분'으로 어림해 적은 정도

function clocks(s, v) {
  const eta = clockMin(v.eta), appt = clockMin(v.appt);
  return s.replace(CLOCK, (all, h, m, h2, m2, half, i, src) => {
    const t = (numOf(h || h2) % 12) * 60 + (half ? 30 : numOf(m || m2)), next = src.slice(i + all.length).split(/[.!?\n\d]/)[0].slice(0, 12);
    // 약속 시각과 같으면 약속 시각. 다만 '3시쯤 도착해'처럼 도착한다는 말이 이어지면 도착 시각
    const coming = /도착|갈게|갈 |가요/.test(next) && !/약속|까지/.test(next);
    if (t === appt && t !== eta && !coming) return '{약속}';
    return eta !== null && apart(t, eta) <= (coming ? 30 : 20) ? '{도착}' : all;
  });
}
function spans(s, v) {
  const late = Number(v.late) || 0, dur = Number(v.dur) || 0;
  return s.replace(SPAN, (all, h, m, half, only, i, src) => {
    const t = only ? numOf(only) : numOf(h) * 60 + (half ? 30 : numOf(m)), next = src.slice(i + all.length);
    if (/^\s*전/.test(next)) return all; // '10분 전에 출발했어'
    // '40분 뒤 도착', '40분 걸려'는 늦는 시간이 아니라 이동 시간
    if (/^\s*(정도|쯤)?\s*(뒤|후|이면|있다가|안에|걸)/.test(next)) return close(t, dur) ? '{이동}분' : all;
    return late > 0 && (close(t, late) || /^[^.!?\n\d]{0,12}(늦|지각)/.test(next)) ? '{분}분' : all;
  });
}

// 보낸 문장 → 다음에도 쓸 수 있는 틀. 이름·장소·늦는 시간·이동 시간·도착 시각·약속 시각을 빈칸으로 바꿈
function toTemplate(text, v = {}) {
  let s = String(text || '').slice(0, 500);
  const rep = (a, b) => { if (a !== undefined && a !== null && String(a).length) s = s.split(String(a)).join(b); };
  rep(v.place, '{장소}');
  rep(v.name, /님$/.test(v.name || '') ? '{이름}님' : '{이름}'); // '팀장님'처럼 님으로 끝나는 이름. 화면의 fill이 '님'을 한 번만 붙임
  return spans(clocks(s, v), v); // 시각을 먼저 바꿔야 '3시 5분'의 '5분'을 늦는 시간으로 잘못 보지 않음
}

// 앞뒤 빈칸이나 겹친 빈칸 때문에 다른 사람이 되지 않게 맞춤 (화면 app.js의 cleanName과 같은 규칙)
const cleanName = v => String(v || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 30);
const UUID = /^[0-9a-f-]{36}$/;
const isTone = t => ['polite', 'friend', 'short'].includes(t) || (/^t:/.test(t) && UUID.test(t.slice(2)));

// 그 사람에게 마지막으로 쓴 말투를 기억. 문장을 고쳤으면 '○○에게 쓴 말투'로 저장하고 그 말투를 기억
async function remember(user, name, b) {
  const now = new Date().toISOString();
  let tone = isTone(String(b.tone)) ? String(b.tone) : null, label = null;
  if (b.edited && String(b.text || '').trim()) {
    label = `${name}에게 쓴 말투`;
    const template = toTemplate(b.text, b.vars);
    let [row] = await db(`tones?user_id=eq.${q(user.id)}&contact_name=eq.${q(name)}&label=eq.${q(label)}&limit=1`);
    if (row) await db(`tones?id=eq.${q(row.id)}`, { method: 'PATCH', body: { template, updated_at: now } });
    else [row] = await db('tones', { method: 'POST', prefer: 'return=representation', body: { user_id: user.id, label, template, contact_name: name } });
    tone = 't:' + row.id;
  }
  await db('contacts?on_conflict=user_id,name', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: user.id, name, ...(tone ? { tone } : {}), updated_at: now } });
  return label;
}

export default handle(async (req, res) => {
  const user = await requireUser(req);

  if (req.method === 'GET') {
    const [tones, contacts] = await Promise.all([
      db(`tones?user_id=eq.${q(user.id)}&order=updated_at.desc&limit=500`),
      db(`contacts?user_id=eq.${q(user.id)}&select=id,name,tone&order=updated_at.desc&limit=500`)
    ]);
    return res.json({ tones, contacts });
  }

  if (req.method === 'POST') {
    const b = req.body || {};
    const contact = cleanName(b.contact);
    if (b.action === 'sent') {
      await db('messages', { method: 'POST', body: { user_id: user.id, contact_name: contact || null, tone: String(b.tone || '').slice(0, 60), text: String(b.text || '').slice(0, 1000), via: String(b.via || '').slice(0, 20), edited: !!b.edited } });
      // 저장하지 않은 이름이면 말투를 기억하지 않음. 일정 미루기는 정해진 문장이라 말투와 상관없음
      if (!contact || b.tone === 'postpone') return res.json({ ok: true, saved: false });
      const [known] = await db(`contacts?user_id=eq.${q(user.id)}&name=eq.${q(contact)}&select=id&limit=1`);
      return res.json({ ok: true, saved: !!known, remembered: known ? await remember(user, contact, b) : null });
    }
    if (b.action === 'contact') {
      if (!contact) throw fail(400, '이름을 적어 주세요');
      await remember(user, contact, b);
      return res.json({ ok: true });
    }
    if (b.action === 'save') {
      const label = String(b.label || '').trim().slice(0, 20);
      if (!label) throw fail(400, '말투 이름을 적어 주세요');
      if (!String(b.text || '').trim()) throw fail(400, '메시지를 먼저 적어 주세요');
      const [row] = await db('tones', { method: 'POST', prefer: 'return=representation', body: { user_id: user.id, label, template: toTemplate(b.text, b.vars), contact_name: contact || null } });
      return res.json({ tone: row });
    }
    throw fail(400, '잘못된 요청이에요');
  }

  if (req.method === 'DELETE') {
    if (req.query.contact !== undefined) {
      const cid = String(req.query.contact), mine = `user_id=eq.${q(user.id)}`;
      if (!UUID.test(cid)) throw fail(400, '잘못된 요청이에요');
      const [c] = await db(`contacts?id=eq.${q(cid)}&${mine}`);
      if (c) {
        await db(`tones?contact_name=eq.${q(c.name)}&${mine}`, { method: 'DELETE' });
        await db(`contacts?id=eq.${q(cid)}&${mine}`, { method: 'DELETE' });
      }
      return res.json({ ok: true });
    }
    const id = String(req.query.id || '');
    if (!UUID.test(id)) throw fail(400, '잘못된 요청이에요');
    await db(`tones?id=eq.${q(id)}&user_id=eq.${q(user.id)}`, { method: 'DELETE' });
    return res.json({ ok: true });
  }
  throw fail(405, '지원하지 않는 요청이에요');
});
