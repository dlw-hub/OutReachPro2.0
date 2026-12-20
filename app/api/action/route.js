import { db, live, token, hash, nextMerge, suppress } from '../../../lib/db.mjs'
import { checkLiveConfig, send } from '../../../lib/mail.mjs'
import { scheduleService, scheduleNewsletter, cancel } from '../../../lib/schedule.mjs'
import { checkMessage, validEmail } from '../../../lib/merge.mjs'

export const runtime = 'nodejs'

function dashboard() {
  const worker = db.prepare('SELECT updated,error FROM worker_state WHERE live=?').get(live)
  let setupError
  try { checkLiveConfig() } catch (error) { setupError = error.message }
  return {
    live: Boolean(live), setupError,
    nextMerge: nextMerge(),
    workerError: worker?.error,
    workerOnline: !!worker && Date.now() - worker.updated < (worker.error ? 75000 : 20000),
    contacts: db.prepare('SELECT email,status,source,live FROM contacts ORDER BY email').all(),
    templates: db.prepare('SELECT * FROM templates ORDER BY id DESC').all(),
    campaigns: db.prepare(`SELECT c.id,c.subject,c.due,c.status,c.live,c.source,
      c.request_id IS NOT NULL AS service, COUNT(j.id) AS total,
      SUM(CASE WHEN j.status IN ('queued','processing') THEN 1 ELSE 0 END) AS remaining
      FROM campaigns c LEFT JOIN jobs j ON j.campaign=c.id GROUP BY c.id ORDER BY c.id DESC`).all(),
    jobs: db.prepare('SELECT id,campaign,name,email,status,detail,updated FROM jobs ORDER BY updated DESC,id DESC LIMIT 500').all()
  }
}

async function invite(a, email) {
  if (a.permission !== 'on' || !a.source?.trim() || !validEmail(email)) throw Error('Valid address and documented permission required.')
  const t = token()
  const change = db.prepare(`INSERT INTO contacts(email,status,source,token,expires,unsubscribe,live)
    VALUES(?,'pending',?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET
    status='pending', source=excluded.source, token=excluded.token, expires=excluded.expires, live=excluded.live
    WHERE contacts.status='service'`).run(email, a.source.trim(), hash(t), Date.now() + 86400000, token(), live)
  if (!change.changes) throw Error('Contact already exists. No repeat invitation sent.')
  const link = process.env.APP_URL.replace(/\/$/, '') + '/confirm?t=' + t
  await send(email, 'Confirm your subscription', 'You requested business updates. Confirm here: ' + link + '\nIgnore if not requested.')
  return live ? 'Confirmation requested.' : 'Simulation confirmation link: ' + link
}

export async function POST(req) {
  try {
    const a = await req.json()
    const password = process.env.ADMIN_PASSWORD
    if (!password || password === 'replace-with-a-long-random-password' || a.password !== password) {
      return Response.json({ error: 'Invalid admin password' }, { status: 401 })
    }
    if (['invite','schedule','service'].includes(a.type)) {
      if (a.live !== Boolean(live)) throw Error('Delivery mode changed. Refresh and review again.')
      checkLiveConfig()
    }
    let message = 'Updated'
    const email = String(a.email || '').trim().toLowerCase()
    switch (a.type) {
      case 'list': break
      case 'service': message = scheduleService(a); break
      case 'invite': message = await invite(a, email); break
      case 'suppress':
        if (!validEmail(email)) throw Error('Invalid email.')
        suppress(email, 'suppressed')
        message = 'Address suppressed. Pending emails skipped.'
        break
      case 'template':
        checkMessage(a.subject, a.body)
        db.prepare('INSERT INTO templates(subject,body) VALUES(?,?)').run(a.subject, a.body)
        message = 'Template saved.'
        break
      case 'schedule': message = scheduleNewsletter(a); break
      case 'cancel': cancel(Number(a.id)); message = 'Pending jobs cancelled.'; break
      default: throw Error('Unknown action.')
    }
    return Response.json({ message, data: dashboard() })
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400 })
  }
}
