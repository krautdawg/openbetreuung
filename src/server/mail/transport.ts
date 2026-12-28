import nodemailer, { type Transporter } from 'nodemailer';
import { BRAND } from '../../shared/brand.ts';
import { config } from '../config.ts';

let transport: Transporter | null = null;

/** Message defaults: the DKIM signature, only when a key is set. */
const dkim = () => (config.dkimPrivateKey ? { dkim: { domainName: senderAddress().split('@')[1]!, keySelector: config.dkimSelector, privateKey: config.dkimPrivateKey } } : undefined);
const senderAddress = () => config.mailFrom.match(/<([^>]+)>/)?.[1] ?? config.mailFrom;

/** The organisation's SMTP relay from SMTP_URL (smtp://user:pass@host:port or smtps://…). */
export function mailer() {
  // Short timeouts: a dead relay must not hang a request (invitations) or the worker for minutes.
  const url = new URL(config.smtpUrl);
  for (const [k, v] of [['connectionTimeout', '10000'], ['greetingTimeout', '10000'], ['socketTimeout', '30000']] as const) if (!url.searchParams.has(k)) url.searchParams.set(k, v);
  // The public demo never sends real mail: messages are rendered and logged as delivered, nothing leaves the server.
  transport ??= config.demoMode ? nodemailer.createTransport({ jsonTransport: true }) : nodemailer.createTransport(url.toString(), dkim());
  return transport;
}

/** Tests replace the transport (e.g. with a failing one). */
export function setMailer(t: Transporter | null) {
  transport = t;
}

export interface Sender {
  name: string;
  address: string;
  replyTo: string | null;
}

export function senderOf(org: { name: string; mail_from_name: string | null; mail_from_address: string | null; mail_reply_to: string | null }): Sender {
  const fallback = senderAddress();
  // Managed hosting: all organisations share the operator's mail server, so no organisation may send as an address of its choice
  // (it would pass SPF/DKIM for another organisation's domain), nor under a name or with an answering address of its choice:
  // anyone may have an organisation there, and its invitation goes to any address it likes.
  if (config.multiTenant) return { name: BRAND.name, address: fallback, replyTo: null };
  return { name: org.mail_from_name ?? org.name, address: org.mail_from_address ?? fallback, replyTo: org.mail_reply_to };
}
