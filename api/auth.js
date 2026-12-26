// 이메일/비밀번호 로그인: POST { action: 'signup' | 'login' | 'refresh', email, password, refresh_token, consent }
//   signup은 개인정보 동의(consent: true)가 있어야 함
// 계정 삭제: POST { action: 'delete' } (로그인 필요). 저장된 정보를 먼저 지우고 계정을 지움. 중간에 실패하면 다시 눌러 이어서 지울 수 있음
import { handle, gotrue, fail, db, q, requireUser } from './_lib.js';

const OWNED = ['routes', 'reminders', 'contacts', 'places', 'tones', 'messages', 'surveys', 'user_settings', 'events']; // checks는 routes와 함께 지워짐
async function removeAccount(user) {
  const uid = q(user.id);
  for (const t of OWNED) await db(`${t}?user_id=eq.${uid}`, { method: 'DELETE' });
  // 기기 줄을 지우면 같은 기기에 연결된 다른 계정의 경로까지 지워질 수 있어서, 알림 주소와 계정 연결만 지움
  await db(`devices?user_id=eq.${uid}`, { method: 'PATCH', body: { push: null, user_id: null } });
  const r = await gotrue(`admin/users/${uid}`, { method: 'DELETE', body: { should_soft_delete: false } });
  if (!r.ok && r.status !== 404) { console.error('removeAccount', r.status, r.j); throw fail(502, '계정을 다 지우지 못했어요. 잠시 뒤 다시 눌러 주세요'); }
}

function ko(j) {
  const m = `${j.msg || ''} ${j.error_description || ''} ${j.message || ''} ${j.error || ''} ${j.error_code || ''} ${j.code || ''}`;
  if (/invalid login|invalid_credentials|invalid_grant/i.test(m)) return '이메일 또는 비밀번호가 틀렸어요';
  if (/already registered|user_already_exists|already exists/i.test(m)) return '이미 가입된 이메일이에요. 로그인해 주세요';
  if (/not confirmed|email_not_confirmed/i.test(m)) return '메일함에서 가입 확인 링크를 먼저 눌러 주세요';
  if (/rate limit|over_email_send_rate_limit/i.test(m)) return '잠시 후 다시 시도해 주세요(요청이 너무 많아요)';
  if (/password/i.test(m)) return '비밀번호는 6자 이상으로 해 주세요';
  if (/email/i.test(m)) return '이메일 형식을 확인해 주세요';
  if (/refresh/i.test(m)) return '로그인이 만료됐어요. 다시 로그인해 주세요';
  return m.trim() || '로그인 중 오류가 났어요';
}

export default handle(async (req, res) => {
  if (req.method !== 'POST') throw fail(405, 'POST만 가능해요');
  const { action, email, password, refresh_token, consent } = req.body || {};
  if (action === 'delete') { await removeAccount(await requireUser(req)); return res.json({ ok: true }); }
  let r;
  if (action === 'signup' || action === 'login') {
    if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email)) throw fail(400, '이메일 형식을 확인해 주세요');
    if (typeof password !== 'string' || password.length < 6) throw fail(400, '비밀번호는 6자 이상으로 해 주세요');
    if (action === 'signup') {
      if (consent !== true) throw fail(400, '개인정보 안내에 동의해야 가입할 수 있어요');
      r = await gotrue('signup', { body: { email: email.trim(), password } });
      if (r.ok && !r.j.access_token) return res.json({ confirm: true }); // 이메일 확인이 켜져 있을 때
    } else {
      r = await gotrue('token?grant_type=password', { body: { email: email.trim(), password } });
    }
  } else if (action === 'refresh') {
    if (!refresh_token) throw fail(400, '다시 로그인해 주세요');
    r = await gotrue('token?grant_type=refresh_token', { body: { refresh_token } });
  } else throw fail(400, '잘못된 요청이에요');

  if (!r.ok) throw fail(r.status >= 500 ? 502 : r.status === 429 ? 429 : 400, ko(r.j)); // 화면은 400일 때만 로그인이 만료된 것으로 봄
  const j = r.j;
  // 동의한 시각을 남김. 저장하지 못했거나 가입 확인 메일을 쓰는 경우에는 처음 로그인할 때 화면이 다시 물어봄
  if (action === 'signup' && j.user && j.user.id) await db('user_settings?on_conflict=user_id', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: j.user.id, consent_at: new Date().toISOString() } }).catch(e => console.error('consent', e));
  res.json({
    access_token: j.access_token, refresh_token: j.refresh_token,
    expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600),
    user: { id: j.user && j.user.id, email: j.user && j.user.email }
  });
});
