import { db, hash, live } from '../../lib/db.mjs'

export function GET() {
  return new Response('<form method="post"><button>Confirm subscription</button></form>', {
    headers: { 'Content-Type': 'text/html', 'Referrer-Policy': 'no-referrer' }
  })
}

export function POST(req) {
  const t = new URL(req.url).searchParams.get('t') || ''
  const r = db.prepare(`UPDATE contacts SET status='active',confirmed=?,token=NULL
    WHERE token=? AND status='pending' AND expires>? AND live=?`).run(Date.now(), hash(t), Date.now(), live)
  return new Response(r.changes ? 'Subscription confirmed' : 'Invalid or expired link', { status: r.changes ? 200 : 400 })
}
