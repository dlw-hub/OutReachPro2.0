'use client'

import { useEffect, useRef, useState } from 'react'
import Merge from './Merge'

const pages = {
  'Mail merge': 'Personalize service and account messages from an Excel list.',
  Outbox: 'Track batches and individual deliveries.',
  Contacts: 'Review eligibility and manage opt-outs across all messages.',
  Newsletters: 'Invite subscribers and schedule messages for confirmed subscribers only.'
}

function Brand() {
  return <div className="brand"><svg width="34" height="34" viewBox="0 0 34 34" fill="none" aria-hidden="true">
    <rect width="34" height="34" rx="10" fill="#58dfbc"/>
    <path d="m7 11 10 8 10-8M7 11h20v13H7z" stroke="#122e38" strokeWidth="2" strokeLinejoin="round"/>
  </svg>OutreachPro</div>
}

function Outbox({ data, action, busy }) {
  return <div className="stack">
    <section><h2>Batches</h2>
      {data.nextMerge && <p className="notice">
        Next Excel {data.live ? 'email' : 'simulation'} · Batch #{data.nextMerge.id} ·{' '}
        <b>{data.nextMerge.at > Date.now() ? new Date(data.nextMerge.at).toLocaleString() : 'Due now'}</b>
        {' '}· 30–40 minutes between emails
      </p>}
      {!data.campaigns.length ? <p>No scheduled messages yet.</p> : <div className="scroll"><table>
        <thead><tr><th>Batch</th><th>Subject</th><th>Start time</th><th>Remaining</th><th>Status</th><th/></tr></thead>
        <tbody>{data.campaigns.map(c => <tr key={c.id}>
          <td>#{c.id} · {c.live ? 'Live' : 'Test'}<br/>{c.service ? 'Service' : 'Newsletter'}</td>
          <td>{c.subject}<br/><small>{c.source}</small></td>
          <td>{new Date(c.due).toLocaleString()}</td>
          <td>{c.remaining} / {c.total}</td>
          <td>{c.status === 'ready' ? 'scheduled' : c.status}</td>
          <td>{['scheduled','ready'].includes(c.status) && <button disabled={busy} className="secondary" onClick={() => action('cancel', { id: c.id })}>Cancel pending</button>}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>
    <section><h2>Delivery history</h2>
      <p>Latest 500 jobs. Accepted means SES received the request. Delivery depends on the recipient’s mail server.</p>
      <div className="scroll"><table>
        <thead><tr><th>Batch</th><th>Recipient</th><th>Status</th><th>Detail</th><th>Updated</th></tr></thead>
        <tbody>{data.jobs.map(j => <tr key={j.id}>
          <td>#{j.campaign}</td><td>{j.name} {j.email}</td><td>{j.status}</td><td>{j.detail}</td>
          <td>{new Date(j.updated).toLocaleString()}</td>
        </tr>)}</tbody>
      </table></div>
    </section>
  </div>
}

function Contacts({ data, action, busy }) {
  const [search, setSearch] = useState('')
  return <section>
    <h2>Contacts · {data.contacts.length}</h2>
    <p>Service contacts are excluded from newsletters. Suppression skips queued emails for this address.</p>
    <input aria-label="Find email" type="search" placeholder="Find email" value={search} onChange={e => setSearch(e.target.value)}/>
    <div className="scroll"><table>
      <thead><tr><th>Email</th><th>Status</th><th>Source</th><th/></tr></thead>
      <tbody>{data.contacts.filter(c => c.email.includes(search.toLowerCase())).map(c => <tr key={c.email}>
        <td>{c.email}</td><td>{c.status}{c.status === 'active' && !c.live && ' (test)'}</td><td>{c.source}</td>
        <td>{['pending','active','service'].includes(c.status) && <button className="secondary" disabled={busy}
          onClick={() => action('suppress', { email: c.email })}>Suppress</button>}</td>
      </tr>)}</tbody>
    </table></div>
  </section>
}

function Newsletters({ data, action, busy }) {
  function submit(type, event) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    if (fields.due) fields.due = new Date(fields.due).getTime()
    action(type, fields)
  }
  const active = data.contacts.filter(c => c.status === 'active' && Boolean(c.live) === data.live).length
  return <div className="columns">
    <section><h2>Invite a subscriber</h2>
      <form onSubmit={e => submit('invite', e)}>
        <label>Email<input name="email" type="email" required/></label>
        <label>Documented consent source<input name="source" required/></label>
        <label className="check"><input type="checkbox" name="permission" required/> This person requested these emails.</label>
        <button disabled={busy || !!data.setupError}>{data.live ? 'Send confirmation' : 'Simulate confirmation'}</button>
      </form>
    </section>
    <section><h2>Schedule newsletter</h2>
      <p>Save a template in Mail merge. Newsletter text is sent exactly as saved, without personalization.</p>
      <form onSubmit={e => submit('schedule', e)}>
        <label>Template<select name="template" required defaultValue=""><option value="">Select a template</option>
          {data.templates.map(t => <option key={t.id} value={t.id}>{t.subject}</option>)}
        </select></label>
        <label>Local date and time<input name="due" type="datetime-local" required/></label>
        <label className="check"><input name="approval" type="checkbox" required/> I reviewed this template and approve sending it to {active} confirmed subscribers.</label>
        <button disabled={busy || !active || !!data.setupError}>{data.live ? 'Schedule newsletter' : 'Schedule simulation'}</button>
      </form>
    </section>
  </div>
}

export default function Page() {
  const [password, setPassword] = useState('')
  const [data, setData] = useState(null)
  const [page, setPage] = useState('Mail merge')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const sequence = useRef(0)

  async function action(type, fields = {}, silent = false) {
    if (busy) return false
    const current = ++sequence.current
    if (!silent) { setBusy(true); setMessage('') }
    try {
      const response = await fetch('/api/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, type, live: data?.live, ...fields })
      })
      const result = await response.json()
      if (sequence.current !== current) return false
      if (!response.ok) throw Error(result.error)
      setData(result.data)
      if (!silent && type !== 'list') setMessage(result.message)
      if (type === 'service' || type === 'schedule') setPage('Outbox')
      return true
    } catch (e) {
      if (sequence.current === current) setMessage(e.message)
      return false
    } finally {
      if (!silent) setBusy(false)
    }
  }

  useEffect(() => {
    if (!data || busy || page !== 'Outbox') return
    const id = setTimeout(() => action('list', {}, true), 5000)
    return () => clearTimeout(id)
  }, [data, busy, page])

  if (!data) return <main className="login">
    <section>
      <Brand/>
      <h1>Open your workspace</h1>
      <form onSubmit={e => { e.preventDefault(); action('list') }}>
        <label>Admin password<input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)}/></label>
        <button className="primary" disabled={busy}>Sign in →</button>
        {message && <p role="alert">{message}</p>}
      </form>
    </section>
  </main>

  const props = { data, action, busy }
  return <div className="workspace">
    <aside>
      <Brand/>
      <nav>{Object.keys(pages).map(p => <button key={p} disabled={busy} aria-current={p === page ? 'page' : undefined} onClick={() => {
        setMessage('')
        setPage(p)
        action('list')
      }}>{p}</button>)}</nav>
      <button disabled={busy} onClick={() => { sequence.current++; setPassword(''); setData(null); setMessage(''); setPage('Mail merge') }}>Sign out</button>
    </aside>
    <main>
      <header>
        <div className="line">
          <span className={'pill' + (data.live ? ' warning' : '')}>{data.live ? 'Live delivery' : 'Simulation'} · Amazon SES</span>
          <div className="line"><small>{data.workerOnline ? 'Worker online' : 'Worker offline'}</small>
            <button disabled={busy} className="secondary" onClick={() => action('list')}>Refresh</button></div>
        </div>
        <h1>{page}</h1><p>{pages[page]}</p>
      </header>
      {data.setupError && <p className="notice warning">{data.setupError}</p>}
      {!data.workerOnline ? <p className="notice warning">To process queued emails, run <code>npm run worker</code> in the project folder. Keep just one worker running.</p> :
        data.workerError && <p className="notice warning">Worker paused · {data.workerError}</p>}
      {message && <p className="notice" role="status">{message}</p>}
      <div hidden={page !== 'Mail merge'}><Merge key={String(data.live)} {...props}/></div>
      {page === 'Outbox' && <Outbox {...props}/>}
      {page === 'Contacts' && <Contacts {...props}/>}
      {page === 'Newsletters' && <Newsletters {...props}/>}
    </main>
  </div>
}
