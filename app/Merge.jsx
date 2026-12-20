import { useState, useMemo } from 'react'
import { reviewRows, renderText } from '../lib/merge.mjs'

export default function Merge({ data, action, busy }) {
  const [file, setFile] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [later, setLater] = useState(false)
  const [index, setIndex] = useState(0)
  const [approved, setApproved] = useState(false)
  const [requestId, setRequestId] = useState('')
  const review = useMemo(() => file && reviewRows(file.rows, data.contacts), [file, data.contacts])
  const recipients = review?.recipients || []
  const count = recipients.length
  const selected = recipients[index] || recipients[0]
  const render = text => selected ? renderText(text, selected) : text
  const verb = data.live ? 'Send' : 'Simulate'

  async function selectFile(event) {
    const input = event.target
    const workbook = input.files[0]
    if (!workbook) return
    input.value = ''
    setFile(null)
    setLoading(true)
    setIndex(0)
    setError('')
    try {
      const { readList } = await import('../lib/excel.mjs')
      const rows = await readList(workbook)
      setRequestId(crypto.randomUUID())
      setFile({ name: workbook.name, rows })
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  async function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const ok = await action('service', {
      requestId, subject, body, source: form.get('source'), approval: approved,
      rows: recipients.map(({ name, email }) => ({ name, email })),
      due: later ? new Date(form.get('due')).getTime() : null
    })
    if (ok) {
      setFile(null)
      setIndex(0)
      setApproved(false)
    }
  }

  return <form className="columns" onSubmit={submit} onChange={e => {
    if (e.target.name !== 'approval') setApproved(false)
  }}>
    <div className="stack">
      <section>
        <div className="line"><h2><i>1</i> Recipients</h2><a download href="/recipients.xlsx">Excel template ↓</a></div>
        <label className="upload">
          <input type="file" accept=".xlsx" disabled={loading || busy} onChange={selectFile}/>
          <strong>{loading ? 'Reading workbook…' : file?.name || 'Choose an Excel file'}</strong>
          <span>{file ? 'Choose another file' : 'First sheet · Name and Email · up to 2,000 rows · 2 MB'}</span>
        </label>
        {error && <p role="alert">{error}</p>}
        {review && <>
          <p><b>{count} eligible</b> · {review.issues.length} skipped</p>
          {!!review.issues.length && <details><summary>Review skipped rows</summary>
            <div className="scroll">{review.issues.map(r => <p key={r.line}>Row {r.line} · {r.reason}</p>)}</div>
          </details>}
        </>}
        <label>Reason for contacting these customers
          <input required maxLength={200} name="source" placeholder="e.g. December appointment reminders" />
        </label>
      </section>
      <section>
        <h2><i>2</i> Message</h2>
        {data.templates.length > 0 && <label>Use a template
          <select value="" onChange={e => {
            const t = data.templates.find(t => t.id === Number(e.target.value))
            if (t) { setSubject(t.subject); setBody(t.body) }
          }}><option value="">Choose to replace current text</option>
            {data.templates.map(t => <option key={t.id} value={t.id}>{t.subject}</option>)}
          </select>
        </label>}
        <label>Subject<input required maxLength={200} value={subject} placeholder="Your appointment reminder" onChange={e => setSubject(e.target.value)}/></label>
        <label>Message body<textarea required maxLength={50000} value={body} onChange={e => setBody(e.target.value)} placeholder="Hi {{name}},&#10;&#10;Write your service update here…"/></label>
        <p>Use <code>{'{{name}}'}</code> and <code>{'{{email}}'}</code> in either field.</p>
        <button type="button" className="secondary" disabled={busy || !subject || !body} onClick={() => action('template', { subject, body })}>Save as template</button>
      </section>
    </div>
    <div className="stack">
      <section>
        <div className="line"><h2>Message preview</h2><span className="pill">{count} eligible</span></div>
        {selected && <label>Recipient<select value={index < count ? index : 0} onChange={e => setIndex(Number(e.target.value))}>
          {recipients.map((r, i) => <option value={i} key={r.email}>{r.name} · {r.email}</option>)}
        </select></label>}
        <div className="letter">
          <small>To · {selected?.email || 'Choose a file to personalize'}</small>
          <h3>{render(subject) || 'Subject'}</h3>
          <pre>{render(body) || 'Your message will appear here.'}</pre>
          <small>Business address · Unsubscribe</small>
        </div>
        <p>One private email per recipient. The live footer includes your address and an unsubscribe link.</p>
      </section>
      <section>
        <h2><i>3</i> Delivery</h2>
        <p>Excel emails go out one at a time, with a random <b>30–40 minute</b> wait between them. All Excel batches share this schedule.</p>
        <label>Start time<select value={later ? 'later' : 'now'} onChange={e => setLater(e.target.value === 'later')}>
          <option value="now">Next available time</option><option value="later">Schedule for later</option>
        </select></label>
        {later && <label>Local date and time<input type="datetime-local" name="due" required /></label>}
        <label className="check"><input type="checkbox" name="approval" required checked={approved} onChange={e => setApproved(e.target.checked)}/>
          I reviewed these recipients. Each expects this service or account message. It contains no promotions.
        </label>
        <button className="primary" disabled={busy || !count || !approved || !!data.setupError}>
          {later ? 'Schedule' + (data.live ? '' : ' simulation for') : verb} {count} {count === 1 ? 'email' : 'emails'}
        </button>
        <p>{data.live ? 'Live delivery via Amazon SES.' : 'Simulation only. No email leaves this computer.'}</p>
      </section>
    </div>
  </form>
}
