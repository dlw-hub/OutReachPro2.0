import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { reviewRows, spreadsheetRows, renderText } from '../lib/merge.mjs'
import { readList } from '../lib/excel.mjs'

process.env.OUTREACH_DB = ':memory:'
process.env.LIVE_SEND = 'false'
process.env.APP_URL = 'https://example.com'
const { db, mergeAvailableAt, nextMerge, suppress } = await import('../lib/db.mjs')
const { scheduleService, scheduleNewsletter, cancel } = await import('../lib/schedule.mjs')
const { dispatchOne, recordEvent } = await import('../lib/dispatch.mjs')
const { messageInput } = await import('../lib/mail.mjs')
const people = [{ name: 'Ana Ruiz', email: 'ana@example.com' }, { name: 'Sam Lee', email: 'sam@example.com' }]
const batch = (options = {}) => ({
  subject: 'Hello {{Name}}', body: 'For {{email}}', approval: true, requestId: randomUUID(),
  rows: people, source: 'Existing accounts', due: null, ...options
})
const count = table => db.prepare('SELECT count(*) n FROM ' + table).get().n

test.beforeEach(() => {
  db.exec('DELETE FROM jobs; DELETE FROM campaigns; DELETE FROM contacts; DELETE FROM events; DELETE FROM templates; DELETE FROM merge_schedule;')
})

test('sample workbook, extra columns, common headers and errors', async () => {
  const bytes = readFileSync(new URL('../public/recipients.xlsx', import.meta.url))
  assert.deepEqual(await readList(new File([bytes], 'List.XLSX')), people)
  assert.deepEqual(spreadsheetRows([['Id','E-mail Address','Full Name'], [1,'ana@example.com','Ana Ruiz']]), [people[0]])
  assert.throws(() => spreadsheetRows([['email','name','Email Address']]))
  assert.throws(() => spreadsheetRows([['first', 'last']]))
  await assert.rejects(readList(new File(['text'], 'list.xlsx')), /Cannot read/)
  await assert.rejects(readList(new File([bytes], 'list.xls')), /xlsx/)
})

test('normalization, duplicate conflicts, invalid rows and exclusions', () => {
  const rows = [...people, {name:' Ana Ruiz ',email:'ANA@example.com '},
    {name:'Sam', email:'sam@example.com'}, {name:'Jack',email:'a@b.c,foo@b.com'},
    {name:'A\nB',email:'test@example.com'}, {name:'B',email:'b@example.com'}]
  const { recipients, issues } = reviewRows(rows, [{email:'b@example.com',status:'unsubscribed'}])
  assert.deepEqual(recipients.map(r => r.email), ['ana@example.com'])
  assert.equal(issues.length, 6)
  assert.equal(renderText('{{ Name }} {{EMAIL}}', {name:'$&',email:'me@example.com'}), '$& me@example.com')
})

test('only selected people are queued, once, with individual substitutions and opt-out tokens', async t => {
  db.prepare("INSERT INTO contacts(email,status,source,unsubscribe) VALUES('other@example.com','active','test','u')").run()
  const request = batch()
  scheduleService(request)
  assert.match(scheduleService(request), /Already queued/)
  assert.equal(count('jobs'), 2)
  const calls = []
  const send = async (...args) => { calls.push(args); return { MessageId: randomUUID() } }
  await dispatchOne(send)
  const next = mergeAvailableAt()
  t.mock.method(Date, 'now', () => next)
  await dispatchOne(send)
  assert.equal(await dispatchOne(send), false)
  assert.deepEqual(calls.map(args => args.slice(0,3)), people.map(r => [r.email, 'Hello ' + r.name, 'For ' + r.email]))
  assert.notEqual(calls[0][3], calls[1][3])
  const mail = messageInput(...calls[0])
  assert.deepEqual(mail.Destination, {ToAddresses: [people[0].email]})
  assert.match(mail.Content.Simple.Body.Text.Data, /Unsubscribe: https:\/\/example.com\/unsubscribe/)
  assert.equal(mail.Content.Simple.Headers[1].Value, 'List-Unsubscribe=One-Click')
  assert.equal(db.prepare('SELECT status FROM campaigns').get().status, 'processed')
})

test('must approve, validate every row, reject empty newsletters and keep service addresses separate', () => {
  assert.throws(() => scheduleService(batch({approval:false})))
  assert.throws(() => scheduleService(batch({rows:[]})))
  assert.throws(() => scheduleService(batch({rows:[...people,people[0]]})))
  assert.throws(() => scheduleService(batch({subject:'Test\nBcc: other@example.com'})))
  assert.throws(() => scheduleService(batch({body:'{{name}}'.repeat(4000), rows:[people[0],{name:'b'.repeat(80),email:'b@example.com'}]})))
  assert.equal(count('campaigns'), 0)
  assert.equal(count('contacts'), 0)
  scheduleService(batch())
  db.exec("INSERT INTO templates VALUES(1,'test','test')")
  assert.throws(() => scheduleNewsletter({template:1, approval:'on', due: Date.now()+60000}), /No confirmed/)
  assert.equal(count('campaigns'), 1)
})

test('suppressions persist across imports and cancel queued work', async () => {
  scheduleService(batch())
  suppress(people[0].email, 'unsubscribed')
  assert.throws(() => scheduleService(batch()), /list changed/)
  const event = {eventType:'Bounce',bounce:{bounceType:'Permanent',bouncedRecipients:[{emailAddress:'SAM@example.com'}]}}
  recordEvent('bounce', event)
  recordEvent('bounce', event)
  assert.equal(count('events'), 1)
  assert.equal(await dispatchOne(), false)
  assert.equal(db.prepare('SELECT status FROM campaigns').get().status, 'processed')
  assert.equal(db.prepare("SELECT count(*) n FROM jobs WHERE status='skipped'").get().n, 2)
})

test('complaints stop other batches and delayed delivery events cannot erase complaints', async () => {
  const rows = [people[0]]
  scheduleService(batch({rows}))
  scheduleService(batch({rows}))
  await dispatchOne(async () => ({MessageId:'provider-id'}))
  db.exec("UPDATE jobs SET status='accepted' WHERE provider='provider-id'")
  const mail = {messageId:'provider-id'}
  recordEvent('complaint', {eventType:'Complaint', mail, complaint:{complainedRecipients:rows.map(r=>({emailAddress:r.email}))}})
  recordEvent('late', {eventType:'Delivery', mail})
  assert.deepEqual(db.prepare('SELECT status FROM jobs ORDER BY id').all().map(j=>j.status), ['complaint','skipped'])
  assert.throws(() => scheduleService(batch({rows})), /list changed/)
})

test('the worker rechecks eligibility and newsletters only include active subscribers in this mode', async () => {
  scheduleService(batch())
  db.prepare("UPDATE contacts SET status='pending' WHERE email=?").run(people[0].email)
  assert.equal(await dispatchOne(), false)
  assert.equal(db.prepare('SELECT status FROM jobs ORDER BY id LIMIT 1').get().status, 'skipped')
  db.exec("INSERT INTO templates VALUES(1,'test','test')")
  const add = db.prepare("INSERT INTO contacts(email,status,source,unsubscribe,live) VALUES(?,'active','opt in',?,?)")
  add.run('live@example.com','a',1)
  add.run('test@example.com','b',0)
  scheduleNewsletter({template:1,approval:'on',due:Date.now()+60000})
  assert.deepEqual(db.prepare('SELECT email FROM jobs WHERE campaign=(SELECT max(id) FROM campaigns)').all(),
    [{email:'test@example.com'}])
})

test('cancellation, scheduled time, mode isolation, simulated sends and ambiguous errors', async t => {
  scheduleService(batch({due:Date.now()+60000}))
  assert.equal(await dispatchOne(), false)
  cancel(db.prepare('SELECT id FROM campaigns').get().id)
  scheduleService(batch())
  db.exec('UPDATE campaigns SET live=1')
  assert.equal(await dispatchOne(), false)
  db.exec('UPDATE campaigns SET live=0')
  await assert.rejects(dispatchOne(async () => { throw Error('timeout') }))
  assert.equal(await dispatchOne(), false)
  const next = mergeAvailableAt()
  t.mock.method(Date, 'now', () => next)
  await dispatchOne()
  assert.equal(await dispatchOne(), false)
  assert.deepEqual(db.prepare('SELECT status FROM jobs ORDER BY id').all().map(j => j.status),
    ['skipped','skipped','needs_review','simulated'])
})

test('Excel batches share a 30–40 minute gap and never catch up in a burst', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const due = now + 60000
  scheduleService(batch({due}))
  scheduleService(batch({due, rows:[people[0]]}))
  assert.deepEqual(nextMerge(), {id:1, at:due})
  assert.equal(await dispatchOne(), false)
  now = due
  for (const id of [1, 1, 2]) {
    assert.equal(nextMerge().id, id)
    assert.equal(await dispatchOne(), true)
    const next = mergeAvailableAt()
    assert.ok(next - now >= 30 * 60000 && next - now <= 40 * 60000)
    assert.equal(await dispatchOne(), false)
    now = next - 1
    assert.equal(await dispatchOne(), false)
    assert.equal(mergeAvailableAt(), next)
    now = id === 1 && nextMerge().id === 2 ? next + 86400000 : next
  }
  assert.equal(nextMerge(), null)
  assert.equal(count('jobs'), 3)
})

test('skips do not consume a slot and newsletter jobs can run between Excel emails', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  scheduleService(batch())
  db.prepare("UPDATE contacts SET status='pending' WHERE email=?").run(people[0].email)
  assert.equal(await dispatchOne(), false)
  assert.equal(mergeAvailableAt(), 0)
  assert.equal(await dispatchOne(), true)
  const next = mergeAvailableAt()
  scheduleService(batch({rows:[people[1]]}))
  assert.equal(nextMerge().at, next)
  db.exec("INSERT INTO contacts(email,status,source,unsubscribe) VALUES('sub@example.com','active','test','u')")
  db.exec("INSERT INTO templates VALUES(1,'test','test')")
  scheduleNewsletter({template:1, approval:'on', due:now+60000})
  now += 60000
  assert.equal(await dispatchOne(), true)
  assert.equal(db.prepare("SELECT status FROM jobs WHERE email='sub@example.com'").get().status, 'simulated')
  assert.equal(mergeAvailableAt(), next)
  cancel(nextMerge().id)
  assert.equal(nextMerge(), null)
})
