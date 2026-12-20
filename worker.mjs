import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs'
import { setTimeout as sleep } from 'node:timers/promises'
import { db, live, mergeAvailableAt } from './lib/db.mjs'
import { dispatchOne, recordEvent } from './lib/dispatch.mjs'
import { checkLiveConfig } from './lib/mail.mjs'

const sqs = new SQSClient({ region: process.env.AWS_REGION })
const heartbeat = db.prepare('INSERT OR REPLACE INTO worker_state(live,updated,error) VALUES(?,?,?)')
const QueueUrl = process.env.SQS_URL
async function events() {
  const result = await sqs.send(new ReceiveMessageCommand({ QueueUrl, MaxNumberOfMessages: 10 }))
  for (const message of result.Messages || []) {
    const envelope = JSON.parse(message.Body)
    const event = typeof envelope.Message === 'string' ? JSON.parse(envelope.Message) : envelope
    recordEvent(message.MessageId, event)
    await sqs.send(new DeleteMessageCommand({ QueueUrl, ReceiptHandle: message.ReceiptHandle }))
  }
}

console.log('Worker running in ' + (live ? 'LIVE' : 'simulation') + ' mode')
while (true) {
  try {
    checkLiveConfig()
    if (live) await events()
    await dispatchOne()
    heartbeat.run(live, Date.now(), null)
    const remaining = mergeAvailableAt() - Date.now()
    await sleep(remaining > 0 ? Math.min(remaining, 5000) : 5000)
  } catch (error) {
    console.error(error.message)
    heartbeat.run(live, Date.now(), error.message)
    await sleep(60000)
  }
}
