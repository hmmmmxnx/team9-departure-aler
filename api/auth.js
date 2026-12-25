// 이메일/비밀번호 로그인: POST { action: 'signup' | 'login' | 'refresh', email, password, refresh_token }
import { handle, gotrue, fail } from './_lib.js';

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
  const { action, email, password, refresh_token } = req.body || {};
  let r;
  if (action === 'signup' || action === 'login') {
    if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email)) throw fail(400, '이메일 형식을 확인해 주세요');
    if (typeof password !== 'string' || password.length < 6) throw fail(400, '비밀번호는 6자 이상으로 해 주세요');
    if (action === 'signup') {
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
  res.json({
    access_token: j.access_token, refresh_token: j.refresh_token,
    expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600),
    user: { id: j.user && j.user.id, email: j.user && j.user.email }
  });
});
