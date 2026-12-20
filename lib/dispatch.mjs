import { randomInt } from 'node:crypto'
import { db, live, finishCampaigns, mergeAvailableAt, suppress } from './db.mjs'
import { renderText, serviceAllowed } from './merge.mjs'
import { send } from './mail.mjs'

export const recordEvent = db.transaction((messageId, event) => {
  if (!db.prepare('INSERT OR IGNORE INTO events VALUES(?)').run(messageId).changes) return
  const type = event.eventType || event.notificationType
  if (type === 'Complaint') {
    for (const x of event.complaint?.complainedRecipients || []) suppress(x.emailAddress.trim().toLowerCase(), 'complaint')
  }
  if (type === 'Bounce' && event.bounce?.bounceType === 'Permanent') {
    for (const x of event.bounce.bouncedRecipients || []) suppress(x.emailAddress.trim().toLowerCase(), 'hard bounce')
  }
  if (['Delivery', 'Bounce', 'Complaint', 'Reject'].includes(type) && event.mail?.messageId) {
    db.prepare(`UPDATE jobs SET status=?,updated=? WHERE provider=?
      AND (status='accepted' OR status='delivery')`).run(type.toLowerCase(), Date.now(), event.mail.messageId)
  }
})

const claim = db.transaction(() => {
  const now = Date.now()
  const job = db.prepare(`SELECT j.*,c.subject,c.body,c.request_id,s.status AS consent,s.unsubscribe,s.live AS contactMode
    FROM jobs j JOIN campaigns c ON c.id=j.campaign JOIN contacts s ON s.email=j.email
    WHERE j.status='queued' AND c.status IN ('scheduled','ready') AND c.live=? AND c.due<=?
      AND (c.request_id IS NULL OR ?)
    ORDER BY c.due,j.id LIMIT 1`).get(live, now, Number(now >= mergeAvailableAt()))
  if (!job) return
  const allowed = job.request_id ? serviceAllowed(job.consent) : job.consent === 'active' && job.contactMode === live
  if (!allowed || !job.unsubscribe) {
    db.prepare("UPDATE jobs SET status='skipped', detail='ineligible',updated=? WHERE id=?").run(Date.now(), job.id)
    finishCampaigns()
    return
  }
  // Reserve the next slot in the same transaction, even if SES later times out.
  const started = Date.now()
  if (job.request_id) {
    const delay = randomInt(30 * 60, 40 * 60 + 1) * 1000
    db.prepare('INSERT OR REPLACE INTO merge_schedule(live,next_at) VALUES(?,?)').run(live, started + delay)
  }
  db.prepare("UPDATE jobs SET status='processing',updated=? WHERE id=?").run(started, job.id)
  return job
})

export async function dispatchOne(deliver = send) {
  const job = claim.immediate()
  if (!job) return false
  const render = text => job.request_id ? renderText(text, job) : text
  try {
    const result = await deliver(job.email, render(job.subject), render(job.body), job.unsubscribe)
    db.prepare('UPDATE jobs SET status=?,provider=?,updated=? WHERE id=?')
      .run(live ? 'accepted' : 'simulated', result.MessageId, Date.now(), job.id)
  } catch (error) {
    db.prepare("UPDATE jobs SET status='needs_review',detail=?,updated=? WHERE id=?")
      .run(String(error.message), Date.now(), job.id)
    throw error
  } finally {
    finishCampaigns()
  }
  return true
}
