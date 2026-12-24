/**
 * Sends Framed's emails: the 6-digit codes (to confirm an email address at
 * sign-up, and to reset a forgotten password), contact-form messages and
 * report notices. In production through
 * Resend's HTTP API (free tier: 3,000 emails a month); in local development
 * it can print the code in the terminal instead.
 */
import type { Env } from './env'

export type CodePurpose = 'email-verification' | 'forget-password'
export type SendEmailCode = (email: string, code: string, purpose: CodePurpose) => Promise<void>

const RESEND_URL = 'https://api.resend.com/emails'

// What each email says; both codes work for 10 minutes (server/auth.ts).
const MESSAGES: Record<CodePurpose, { subject: string; use: string }> = {
  'email-verification': {
    subject: 'Confirm your email for Framed',
    use: 'Type it on the sign-up page to confirm this is your email.',
  },
  'forget-password': {
    subject: 'Reset your Framed password',
    use: 'Type it on the "Forgot your password?" page, then choose a new password.',
  },
}

export interface OutgoingMessage {
  // The owner's login email; the visitor's address goes in Reply-To.
  to: string
  siteName: string
  senderName: string
  senderEmail: string
  message: string
}
export type SendContactMessage = (message: OutgoingMessage) => Promise<void>

export interface ReportNotice {
  to: string
  siteName: string
  reason: string
}
export type SendReportNotice = (notice: ReportNotice) => Promise<void>

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * LOCAL_DEV_PRINT_CODES prints emails in the terminal instead of sending
 * them. It only counts when the site itself is on this computer: set by
 * mistake on a server, codes would land in its logs, so it is ignored there.
 */
export function printsInsteadOfSending(env: Env): boolean {
  if (env.LOCAL_DEV_PRINT_CODES !== 'true') return false
  return LOCAL_HOSTS.has(hostnameOf(env.SITE_URL))
}

function hostnameOf(address: string): string {
  try {
    return new URL(address).hostname
  } catch {
    return ''
  }
}

export function emailCodeSender(env: Env): SendEmailCode {
  if (printsInsteadOfSending(env)) {
    return async (email, code, purpose) => console.log(`${MESSAGES[purpose].subject} (${email}): ${code}`)
  }
  return async (email, code, purpose) => {
    const { subject, use } = MESSAGES[purpose]
    await sendWithResend(env, {
      to: email,
      subject: `${subject}: ${code}`,
      text: `Your code is ${code}. ${use} It works for 10 minutes.\n\nIf you didn't ask for it, ignore this email.`,
    })
  }
}

export function contactMessageSender(env: Env): SendContactMessage {
  if (printsInsteadOfSending(env)) {
    return async (message) => console.log(`Message for ${message.to} from ${message.senderEmail}: ${message.message}`)
  }
  return async ({ to, siteName, senderName, senderEmail, message }) => {
    await sendWithResend(env, {
      to,
      reply_to: senderEmail,
      // One line only, whatever the visitor typed.
      subject: `Message from ${senderName.replace(/\s+/g, ' ')} via ${new URL(env.SITE_URL).host}/${siteName}`,
      text: `${message}\n\n— ${senderName} (${senderEmail})\nReply to this email to answer them.`,
    })
  }
}

export function reportNoticeSender(env: Env): SendReportNotice {
  if (printsInsteadOfSending(env)) {
    return async (notice) => console.log(`Report for ${notice.siteName}: ${notice.reason}`)
  }
  return async ({ to, siteName, reason }) => {
    const address = `${env.SITE_URL}/${siteName}`
    await sendWithResend(env, {
      to,
      subject: `Framed: a visitor reported /${siteName}`,
      text:
        `A visitor reported ${address}:\n\n${reason}\n\n` +
        'To hide the page: docker compose exec framed node dist-node/takedown-cli.mjs hide ' +
        `${siteName}\nTo see recent reports: ... takedown-cli.mjs reports`,
    })
  }
}

async function sendWithResend(env: Env, email: { to: string; subject: string; text: string; reply_to?: string }) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    throw new Error(
      'RESEND_API_KEY or EMAIL_FROM is not set: add them as secrets (ops/secrets/ on a server, encrypted settings on Cloudflare Pages).',
    )
  }
  const response = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, ...email }),
  })
  if (!response.ok) throw new Error(`Resend refused the email: ${response.status} ${await response.text()}`)
}
