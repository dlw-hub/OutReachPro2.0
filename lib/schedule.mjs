import { db, live, token } from './db.mjs'
import { reviewRows, renderText, checkMessage } from './merge.mjs'

function dueTime(value) {
  if (!Number.isSafeInteger(value) || value < Date.now() || value > 8640000000000000) {
    throw Error('Choose a future date and time.')
  }
  return value
}

const queueService = db.transaction(a => {
  if (a.approval !== true || typeof a.source !== 'string' || !a.source.trim() || a.source.length > 200) {
    throw Error('Describe the service relationship and approve the recipient list.')
  }
  if (typeof a.requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(a.requestId)) throw Error('Invalid request ID.')
  const prior = db.prepare('SELECT id FROM campaigns WHERE request_id=?').get(a.requestId)
  if (prior) return 'Already queued as batch #' + prior.id + '. No duplicates added.'
  checkMessage(a.subject, a.body)
  const { recipients, issues } = reviewRows(a.rows, db.prepare('SELECT email,status FROM contacts').all())
  if (!recipients.length || issues.length) throw Error('Recipient list changed or contains invalid rows. Refresh and review it again.')
  const due = a.due === null ? Date.now() : dueTime(a.due)
  const id = db.prepare(`INSERT INTO campaigns(subject,body,due,status,live,request_id,source)
    VALUES(?,?,?,'ready',?,?,?)`).run(a.subject, a.body, due, live, a.requestId, a.source.trim()).lastInsertRowid
  const contact = db.prepare(`INSERT INTO contacts(email,status,source,unsubscribe,live)
    VALUES(?,'service',?,?,?) ON CONFLICT(email) DO NOTHING`)
  const job = db.prepare("INSERT INTO jobs(campaign,email,name,status,updated) VALUES(?,?,?,'queued',?)")
  for (const row of recipients) {
    checkMessage(renderText(a.subject, row), renderText(a.body, row))
    contact.run(row.email, a.source.trim(), token(), live)
    job.run(id, row.email, row.name, Date.now())
  }
  return 'Batch #' + id + ' queued for ' + recipients.length + (live ? ' individual emails.' : ' simulations.')
})

export const scheduleService = a => queueService.immediate(a)

export const scheduleNewsletter = db.transaction(a => {
  if (a.approval !== 'on') throw Error('Review the audience and approve the campaign.')
  const t = db.prepare('SELECT * FROM templates WHERE id=?').get(Number(a.template))
  if (!t) throw Error('Select a saved template.')
  checkMessage(t.subject, t.body)
  const id = db.prepare("INSERT INTO campaigns(subject,body,due,status,live) VALUES(?,?,?,'scheduled',?)")
    .run(t.subject, t.body, dueTime(a.due), live).lastInsertRowid
  const result = db.prepare(`INSERT INTO jobs(campaign,email,status,updated)
    SELECT ?,email,'queued',? FROM contacts WHERE status='active' AND live=?`).run(id, Date.now(), live)
  if (!result.changes) throw Error('No confirmed subscribers in this mode.')
  return 'Scheduled for ' + result.changes + ' subscribers.'
})

export const cancel = db.transaction(id => {
  db.prepare("UPDATE campaigns SET status='cancelled' WHERE id=? AND status IN ('ready','scheduled')").run(id)
  db.prepare("UPDATE jobs SET status='skipped',detail='cancelled',updated=? WHERE campaign=? AND status='queued'")
    .run(Date.now(), id)
})
