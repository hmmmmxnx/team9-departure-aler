// 브라우저가 알림을 구독할 때 쓰는 공개 키
export default function handler(req, res) {
  res.json({ vapid: process.env.VAPID_PUBLIC_KEY || '' });
}
