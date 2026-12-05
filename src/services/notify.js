// Notifications: in-app always; email (SMTP) and SMS (webhook) when configured.
const db = require('../db');
const config = require('../config');

let mailer = null;
if (config.smtp) {
  const nodemailer = require('nodemailer');
  mailer = nodemailer.createTransport(config.smtp);
}

async function sendEmail(to, subject, text) {
  if (!mailer || !to) return;
  try { await mailer.sendMail({ from: config.smtp.from, to, subject, text }); }
  catch (e) { console.error('[email]', e.message); }
}
async function sendSms(to, message) {
  if (!config.smsWebhook || !to) return;
  try {
    await fetch(config.smsWebhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(config.smsToken ? { Authorization: `Bearer ${config.smsToken}` } : {}) },
      body: JSON.stringify({ to, message: message.slice(0, 300) }),
    });
  } catch (e) { console.error('[sms]', e.message); }
}

/**
 * notify({ users | roles | siteId }, { level, title, body, link })
 * - roles: array of roles; combined with siteId, site-scoped roles only get it if assigned to that site.
 */
function notify(target, msg) {
  const ids = new Set(target.users || []);
  if (target.roles?.length) {
    const rows = db.all(`SELECT id, role FROM users WHERE active = 1 AND role IN (${target.roles.map(() => '?').join(',')})`, ...target.roles);
    for (const u of rows) {
      if (target.siteId && !['owner', 'ops_manager', 'accounts'].includes(u.role)) {
        if (!db.get('SELECT 1 FROM user_sites WHERE user_id = ? AND site_id = ?', u.id, target.siteId)) continue;
      }
      ids.add(u.id);
    }
  }
  const level = msg.level || 'info';
  for (const id of ids) {
    if (!id || id === target.except) continue;
    db.insert('notifications', { user_id: id, level, title: msg.title, body: msg.body || null, link: msg.link || null });
    if (level === 'critical' || msg.email) {
      const u = db.get('SELECT email, phone FROM users WHERE id = ?', id);
      const link = msg.link ? `\n\n${config.baseUrl}${msg.link}` : '';
      sendEmail(u?.email, `[Swaggers ${level.toUpperCase()}] ${msg.title}`, `${msg.body || ''}${link}`);
      if (level === 'critical') sendSms(u?.phone, `SWAGGERS ${msg.title}. ${msg.body || ''}`);
    }
  }
  return ids.size;
}

// Send an alert only once per key (e.g. 'lowstock:12:2026-10-12').
function once(key, fn) {
  if (db.get('SELECT 1 FROM alerts_sent WHERE key = ?', key)) return false;
  db.run('INSERT INTO alerts_sent(key) VALUES (?)', key);
  fn();
  return true;
}

// Send now and report errors (used where the person on screen must know whether it went out).
async function deliver(to, subject, text, html) {
  if (!mailer) throw new Error('Email is not set up (SMTP_HOST is empty)');
  if (!to) throw new Error('No email address.');
  await mailer.sendMail({ from: config.smtp.from, to, subject, text, ...(html ? { html } : {}) });
}

// Admin "Send test email": unlike sendEmail, reports the error so the Owner can see what is wrong.
async function sendTestEmail(to) {
  if (!to) throw new Error('Your account has no email address.');
  await deliver(to, 'Test email from the Swaggers staff portal', `This is a test. If you can read it, email alerts from ${config.baseUrl} are working.`);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Invite (new account) or password-reset email with a temporary password.
 * Returns { sent: true } or { sent: false, error } — never throws, so the account is still created.
 */
async function sendInvite({ name, email, roleName, temp, invitedBy, reset = false }) {
  const url = `${config.baseUrl}/login`;
  const subject = reset ? 'Your Swaggers staff portal password was reset' : 'You are invited to the Swaggers staff portal';
  const intro = reset
    ? `${invitedBy} reset your password for the Swaggers staff portal.`
    : `${invitedBy} added you to the Swaggers staff portal${roleName ? ` as ${roleName}` : ''}.`;
  const text = `Hello ${name},\n\n${intro}\n\nSign in: ${url}\nEmail: ${email}\n${roleName ? `Role to pick: ${roleName}\n` : ''}Temporary password: ${temp}\n\nYou will be asked to choose your own password when you sign in.\nIf you did not expect this email, tell your manager.\n\nSwaggers Pizza`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;color:#222">
  <h2 style="color:#c62828">Swaggers staff portal</h2>
  <p>Hello ${esc(name)},</p><p>${esc(intro)}</p>
  <table style="border-collapse:collapse;margin:12px 0">
    <tr><td style="padding:4px 12px 4px 0;color:#666">Email</td><td><b>${esc(email)}</b></td></tr>
    ${roleName ? `<tr><td style="padding:4px 12px 4px 0;color:#666">Role to pick</td><td><b>${esc(roleName)}</b></td></tr>` : ''}
    <tr><td style="padding:4px 12px 4px 0;color:#666">Temporary password</td><td><code style="font-size:16px;background:#f4f4f4;padding:2px 6px">${esc(temp)}</code></td></tr>
  </table>
  <p><a href="${esc(url)}" style="display:inline-block;background:#c62828;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Sign in</a></p>
  <p style="color:#666;font-size:13px">You will be asked to choose your own password when you sign in. If you did not expect this email, tell your manager.</p></div>`;
  try { await deliver(email, subject, text, html); return { sent: true }; }
  catch (e) { console.error('[email invite]', e.message); return { sent: false, error: e.message }; }
}

module.exports = { notify, once, sendEmail, sendSms, sendTestEmail, sendInvite };
