# OutreachPro v2

Use the local dashboard to send an individual service or account notice to each eligible row in an Excel file. Delivery uses Amazon SES. No Gmail login, Google Sheets connection or Apps Script deployment is needed.

## Run in simulation

Use Node.js 22 LTS and npm. Stop previous dashboard and worker processes before upgrading. Preserve your existing `.env` and back up SQLite using SQLite backup tooling. For a fresh install, run `npm install`, copy `.env.example` to `.env`, set a long unique `ADMIN_PASSWORD` and leave `LIVE_SEND=false`.

1. Run `npm run local` in this folder. This starts the dashboard and worker together. Keep the terminal open and the computer awake. If running separately, use `npm run dev` and `npm run worker` in two terminals instead. Run a single worker.
2. Open [the dashboard](http://127.0.0.1:3000), enter the admin password and select **Mail merge**. Check that the mode says **Simulation**.
3. Download the [Excel template](public/recipients.xlsx). Replace the sample rows in your own copy outside the project folder. Do not put customer files in `public`.
4. Choose your file. Review skipped rows and check each personalized preview using the recipient selector. Record why these people expect the service message. For example, enter “Appointment reminders for customers booked for Monday”.
5. Write a subject and plain text message. Use `{{name}}` or `{{email}}` in either field. For example, “Hi {{name}}, your account is ready. Sign in with {{email}}.” Save as a template if you want to reuse it.
6. Choose the next available time or a future local start time. Review the audience and approve once. The worker processes each recipient automatically. Closing the browser is fine.
7. Check **Outbox** for progress and delivery history. Simulated jobs send nothing. **Cancel pending** skips remaining queued jobs. An email already in progress cannot be recalled. **Contacts → Suppress** stops queued and future messages to that address.

## Excel delivery timing

The first eligible recipient can be processed as soon as the batch is due and the worker is available. Each Excel send attempt reserves a new random interval of **30 to 40 minutes** before the next attempt. For example, a batch of ten recipients takes about 4 hours 30 minutes to 6 hours from the first attempt to the last when the worker runs continuously.

All Excel batches in the same mode share this timer, including newly uploaded files. Simulation and live delivery use separate timers. Outbox shows the earliest next Excel send in local time. SQLite preserves the timer through worker restarts. If the computer sleeps or the worker is offline, the next attempt can be later. The worker resumes with one recipient and starts a fresh interval, even when multiple emails are overdue. Skipped rows consume no interval. Failed attempts still reserve the interval because the provider may have received the message. Newsletter and invitation timing is unchanged.

## Excel file and audience

- Use a trusted, unencrypted `.xlsx` file up to 2 MB. The first worksheet must have a header row followed by 1–2,000 rows. Save legacy `.xls` files as `.xlsx` in Excel first. Use plain text values. Remove rows you do not intend to contact, including hidden or filtered rows.
- Include one **Name** (or **Full Name**) and one **Email** (or **Email Address**) column in either order. Other columns are ignored. The browser reads the workbook. Only eligible names and addresses are submitted with the approved message. SQLite stores the batch, reason, names, addresses, contact state and results. Protect this database and its backups. There is no automatic deletion.
- Blank names, malformed addresses, duplicates, pending subscriptions, suppressions, unsubscribes, complaints and hard bounces are skipped. If one address has conflicting names, all conflicting entries are skipped. Each recipient gets a separate email. Duplicate submissions of the same loaded batch are ignored. Choosing the file again creates a new batch, so check Outbox before resubmitting.
- Use this workflow only for service notices customers requested or expect. Do not mix in promotions. No newsletter subscription is created. **Newsletters** uses a separate confirmation process and sends saved text literally to confirmed subscribers in the current mode. Invitations expire after 24 hours and failed or expired attempts require administrator review. Empty campaigns are rejected.
- The first launch upgrades the existing schema in place. Old campaigns with no jobs show as empty. Previous approvals are treated as simulation only. The worker processes only jobs approved in its own mode. Suppressions apply across both modes. Switching to live mode requires a new approval. Test with synthetic addresses.

## Before enabling live delivery

1. Verify your own business domain in the configured AWS Region. Set up SPF, DKIM, aligned DMARC, TLS and appropriate DNS. Use an authorized sender address on that domain. Check your [SES production access and quotas](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) and the [Gmail sender guidelines](https://support.google.com/a/answer/81126?hl=en). Start with low volume and monitor bounces, complaints and spam rates. Provider policies and sender reputation still affect delivery.
2. Set up an [SES configuration set for event publishing](https://docs.aws.amazon.com/ses/latest/dg/monitor-using-event-publishing.html). Send delivery, bounce, complaint and reject events through SNS to a dedicated SQS queue. Restrict the queue policy to your SNS topic. Grant the worker SES SendEmail and SQS ReceiveMessage/DeleteMessage through a restricted AWS profile or IAM role. Keep credentials out of the project.
3. Configure `AWS_REGION`, `EMAIL_FROM`, `BUSINESS_ADDRESS`, `SES_CONFIGURATION_SET`, `SQS_URL` and `APP_URL` in `.env`. Set `APP_URL` to your public HTTPS origin. Keep the dashboard and API private on localhost. Route only `/confirm` and `/unsubscribe` through a reviewed HTTPS reverse proxy that preserves query parameters and supports GET and POST. Keep those routes available to recipients. Live batch messages include an unsubscribe link and one-click unsubscribe headers.
4. Verify domain authentication, AWS permissions, feedback handling and public routes. The app checks required settings but cannot verify DNS or account configuration for you. Set `LIVE_SEND=true` and restart both processes only when ready for real delivery. Use a controlled test address first. Live integration with your AWS account must be tested separately.

## Operations and checks

The worker checks for due jobs every five seconds, one recipient per cycle. It checks for SES events first in live mode. The interval is a local pacing choice and does not enforce your provider quota. Overdue jobs resume on restart. A worker error pauses processing for one minute. Inspect jobs in `processing` or `needs_review` against provider logs before attempting another send. Ambiguous failures are never automatically retried. Exactly-once delivery is not guaranteed. An accepted request may still bounce. Outbox shows the most recent 500 job updates.

This single-machine tool has no public signup, multi-user authentication or automatic monitoring. Run `npm test` for isolated simulation tests and `npm run build` with the development server stopped for a production build. To serve a built version, run `npm start` and `npm run worker` separately.
