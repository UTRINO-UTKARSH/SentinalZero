import { makeEmailNotifier } from '../src/email.js'

const notify = makeEmailNotifier({
  apiKey: process.env.BREVO_API_KEY,
  senderEmail: process.env.BREVO_SENDER_EMAIL,
  senderName: process.env.BREVO_SENDER_NAME || 'SentinalZero',
  recipientEmail: process.env.ALERT_EMAIL_TO,
})

if (!notify.configured) {
  throw new Error('Missing Brevo environment variables. Check backend/.env')
}

const result = await notify([
  {
    severity: 'high',
    package: 'sentinalzero-test',
    version: '1.0.0',
    title: 'Test security notification',
    detail: 'This is a test email from SentinalZero.',
    url: 'https://osv.dev/',
  },
], 'SentinalZero Email Test')

if (!result.sent) {
  console.error('Email test failed:', result.error)
  process.exitCode = 1
} else {
  console.log('Email sent successfully! Check your inbox.')
}