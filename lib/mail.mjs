import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2'
import { randomUUID } from 'node:crypto'
import { validEmail, checkMessage } from './merge.mjs'

const ses = new SESv2Client({ region: process.env.AWS_REGION, maxAttempts: 1 })

export function checkLiveConfig() {
  if (process.env.LIVE_SEND !== 'true') return
  const { EMAIL_FROM, BUSINESS_ADDRESS, APP_URL, SES_CONFIGURATION_SET, SQS_URL, AWS_REGION } = process.env
  if (!validEmail(EMAIL_FROM) || /@(gmail\.com|googlemail\.com|example\.com)$/i.test(EMAIL_FROM) ||
      !BUSINESS_ADDRESS?.trim() || BUSINESS_ADDRESS === 'Your real postal address' ||
      !/^https:\/\/[^/?#\s]+\/?$/i.test(APP_URL) || !SES_CONFIGURATION_SET?.trim() ||
      !SQS_URL?.startsWith('https://') || !AWS_REGION?.trim()) {
    throw Error('Complete the live SES settings and HTTPS unsubscribe URL before sending.')
  }
}

export function messageInput(email, subject, body, unsubscribe) {
  const { EMAIL_FROM, BUSINESS_ADDRESS, APP_URL, SES_CONFIGURATION_SET } = process.env
  const link = unsubscribe ? APP_URL.replace(/\/$/, '') + '/unsubscribe?t=' + unsubscribe : null
  return {
    FromEmailAddress: EMAIL_FROM,
    Destination: { ToAddresses: [email] },
    ConfigurationSetName: SES_CONFIGURATION_SET,
    Content: { Simple: {
      Subject: { Data: subject, Charset: 'UTF-8' },
      Body: { Text: { Data: body + (link ? '\n\n' + BUSINESS_ADDRESS + '\nUnsubscribe: ' + link : ''), Charset: 'UTF-8' } },
      ...(link && { Headers: [
        { Name: 'List-Unsubscribe', Value: '<' + link + '>' },
        { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' }
      ] })
    } }
  }
}

export async function send(email, subject, body, unsubscribe) {
  checkMessage(subject, body)
  if (!validEmail(email)) throw Error('Invalid recipient address.')
  if (process.env.LIVE_SEND !== 'true') return { MessageId: 'simulation-' + randomUUID() }
  checkLiveConfig()
  return ses.send(new SendEmailCommand(messageInput(email, subject, body, unsubscribe)))
}
