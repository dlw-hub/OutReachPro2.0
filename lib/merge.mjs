export const maxRows = 2000
export const maxBytes = 2 * 1024 * 1024

export function validEmail(email) {
  if (typeof email !== 'string' || email.length > 254) return false
  const [local, domain, ...extra] = email.split('@')
  return !!domain && !extra.length && local.length <= 64 &&
    /^[a-z0-9!#$%&'*+/=?^_{|}~.-]+$/i.test(local) &&
    !local.startsWith('.') && !local.endsWith('.') && !local.includes('..') &&
    domain.includes('.') && domain.split('.').every(label =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
}

export function spreadsheetRows(sheet) {
  const [header = [], ...rows] = sheet
  const fields = header.map(h => String(h ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ''))
  function column(aliases) {
    const matches = fields.flatMap((field, i) => aliases.includes(field) ? [i] : [])
    if (matches.length !== 1) throw Error('Use one Name and one Email column in the first row.')
    return matches[0]
  }
  const name = column(['name', 'fullname'])
  const email = column(['email', 'emailaddress'])
  if (!rows.length || rows.length > maxRows) throw Error('Use 1 to 2,000 data rows per file.')
  return rows.map(row => ({ name: row[name], email: row[email] }))
}

export const serviceAllowed = status => status === 'service' || status === 'active'

export function reviewRows(rows, contacts) {
  if (!Array.isArray(rows) || !rows.length || rows.length > maxRows) {
    throw Error('Use 1 to 2,000 data rows per file.')
  }
  const existing = new Map(contacts.map(c => [c.email, c.status]))
  const seen = new Map()
  const issues = []
  rows.forEach((row, index) => {
    const line = index + 2
    const email = typeof row?.email === 'string' ? row.email.trim().toLowerCase() : ''
    const name = typeof row?.name === 'string' ? row.name.trim() : ''
    let reason
    if (!validEmail(email)) reason = 'Missing or invalid email'
    else if (!name || name.length > 120 || /[\x00-\x1f\x7f\u2028\u2029]/.test(name)) reason = 'Missing or invalid name'
    else if (existing.has(email) && !serviceAllowed(existing.get(email))) reason = existing.get(email)
    else if (seen.has(email)) {
      const first = seen.get(email)
      reason = 'Duplicate email'
      if (first.name !== name || first.conflict) {
        reason = 'Different names for the same email'
        if (!first.conflict) issues.push({ line: first.line, reason })
        first.conflict = true
      }
    }
    if (reason) issues.push({ line, reason })
    else seen.set(email, { name, email, line })
  })
  return { recipients: [...seen.values()].filter(r => !r.conflict), issues }
}

export function renderText(text, recipient) {
  return text.replace(/\{\{\s*(name|email)\s*\}\}/gi, (_, key) => recipient[key.toLowerCase()])
}

export function checkMessage(subject, body) {
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 200 ||
      /[\x00-\x1f\x7f\u2028\u2029]/.test(subject)) throw Error('Use a one-line subject of up to 200 characters.')
  if (typeof body !== 'string' || !body.trim() || body.length > 50000) throw Error('Enter a message of up to 50,000 characters.')
}
