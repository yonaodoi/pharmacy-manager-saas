const BREVO_EMAILS_URL = 'https://api.brevo.com/v3/smtp/email';
const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
const normalizeEmail = (value) => String(value || '').trim().toLowerCase();
const validEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || ''));
const VENDOR_SIGNATURE = {
  name: 'Nayotec Solutions',
  tagline: 'Smart Inventory. Better Healthcare.',
  email: 'nayotecsolutions@gmail.com',
  phones: ['+256 778 453 970', '+256 757 138 745'],
};
const REPLY_TO_EMAIL = VENDOR_SIGNATURE.email;
const PRIORITY_MEANINGS = { normal: 'reply within 2 weeks', high: 'reply within 7 days', urgent: 'reply within 2 days' };
const prioritySummary = (value) => {
  const key = String(value || '').toLowerCase();
  if (!key) return '';
  const label = key.charAt(0).toUpperCase() + key.slice(1);
  return PRIORITY_MEANINGS[key] ? `${label} (${PRIORITY_MEANINGS[key]})` : label;
};
const signatureText = () => [
  '',
  '--',
  VENDOR_SIGNATURE.name,
  VENDOR_SIGNATURE.tagline,
  '',
  VENDOR_SIGNATURE.email,
  `Call / WhatsApp: ${VENDOR_SIGNATURE.phones.join(' | ')}`,
].join('\n');
const signatureHtml = () => [
  '<div style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#475569">',
  '<div style="font-size:17px;font-weight:bold;letter-spacing:-0.2px"><span style="color:#12315b">Nayotec</span> <span style="color:#f28a1f">Solutions</span></div>',
  `<div style="margin-top:2px;font-style:italic">${VENDOR_SIGNATURE.tagline}</div>`,
  `<div style="margin-top:10px"><a href="mailto:${VENDOR_SIGNATURE.email}" style="color:#1d4ed8;text-decoration:none">${VENDOR_SIGNATURE.email}</a></div>`,
  `<div style="margin-top:4px">Call / WhatsApp: ${VENDOR_SIGNATURE.phones.join(' | ')}</div>`,
  '</div>',
].join('');
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
})[character]);

function unconfigured(error) {
  return { error, send: null, sendPasswordReset: null, sendTenantPasswordReset: null, sendUrsLink: null, sendOrderNotification: null, sendClientEmailNotice: null, sendSubscriptionReminder: null, sendSubscriptionExpiryNotice: null, sendSubscriptionReminderAdminNotice: null, sendSystemAlert: null };
}

function parseSender(value) {
  const raw = String(value || '').trim();
  if (!raw || /[\r\n]/.test(raw)) return null;
  const match = /^(.*?)\s*<([^<>]+)>$/.exec(raw);
  const name = ((match ? match[1] : '').trim() || 'Pharmacy Manager').slice(0, 120);
  const email = (match ? match[2] : raw).trim();
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email)) return null;
  return { name, email };
}

export function createOwnerInviteMailer(env = process.env, fetchImpl = globalThis.fetch) {
  const brevoRequested = Boolean(String(env.BREVO_API_KEY || '').trim() || String(env.BREVO_FROM || '').trim());
  const resendRequested = Boolean(String(env.RESEND_API_KEY || '').trim() || String(env.RESEND_FROM || '').trim());
  if (!brevoRequested && !resendRequested) {
    return unconfigured('Email delivery is not configured. Set BREVO_API_KEY and BREVO_FROM (or RESEND_API_KEY and RESEND_FROM) in the server environment.');
  }

  // Brevo is the preferred provider on hosted deployments; Resend remains a fallback
  // when only its settings are present.
  const provider = brevoRequested ? 'brevo' : 'resend';
  const label = provider === 'brevo' ? 'Brevo' : 'Resend';
  const required = provider === 'brevo'
    ? ['PUBLIC_APP_URL', 'BREVO_API_KEY', 'BREVO_FROM']
    : ['PUBLIC_APP_URL', 'RESEND_API_KEY', 'RESEND_FROM'];
  const missing = required.filter((name) => !String(env[name] || '').trim());
  if (missing.length) {
    return unconfigured(`Email delivery is not configured. Set ${missing.join(', ')} in the server environment.`);
  }
  if (typeof fetchImpl !== 'function') {
    return unconfigured('Email delivery requires the Node.js fetch API.');
  }

  const brevoSender = provider === 'brevo' ? parseSender(env.BREVO_FROM) : null;
  if (provider === 'brevo' && !brevoSender) {
    return unconfigured('BREVO_FROM must be a valid sender address, for example "Pharmacy Manager <no-reply@example.com>".');
  }

  let appUrl;
  try {
    appUrl = new URL(env.PUBLIC_APP_URL);
  } catch {
    return unconfigured('PUBLIC_APP_URL must be a valid HTTPS URL.');
  }
  const isLocalHttp = appUrl.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(appUrl.hostname);
  if ((appUrl.protocol !== 'https:' && !isLocalHttp) || appUrl.username || appUrl.password) {
    return unconfigured('PUBLIC_APP_URL must use HTTPS, except for localhost development.');
  }

  const send = async ({ email, subject, text, html, replyToEmail }) => {
    const replyTo = validEmail(normalizeEmail(replyToEmail)) ? normalizeEmail(replyToEmail) : REPLY_TO_EMAIL;
    const request = provider === 'brevo'
      ? {
          url: BREVO_EMAILS_URL,
          init: {
            method: 'POST',
            headers: {
              'api-key': String(env.BREVO_API_KEY).trim(),
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'User-Agent': 'pharmacy-manager',
            },
            body: JSON.stringify({
              sender: brevoSender,
              to: [{ email }],
              replyTo: { email: replyTo },
              subject,
              textContent: `${text}${signatureText()}`,
              ...(html ? { htmlContent: `${html}${signatureHtml()}` } : {}),
            }),
          },
        }
      : {
          url: RESEND_EMAILS_URL,
          init: {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${String(env.RESEND_API_KEY).trim()}`,
              'Content-Type': 'application/json',
              'User-Agent': 'pharmacy-manager',
            },
            body: JSON.stringify({
              from: String(env.RESEND_FROM).trim(),
              to: email,
              reply_to: replyTo,
              subject,
              text: `${text}${signatureText()}`,
              ...(html ? { html: `${html}${signatureHtml()}` } : {}),
            }),
          },
        };

    let response;
    try {
      response = await fetchImpl(request.url, { ...request.init, signal: AbortSignal.timeout(20_000) });
    } catch (cause) {
      const timedOut = cause?.name === 'TimeoutError' || cause?.name === 'AbortError';
      const message = timedOut
        ? `${label} email API request timed out.`
        : `Could not reach ${label}: ${cause?.message || 'network error'}.`;
      const error = new Error(message);
      error.code = provider === 'brevo' ? 'EBREVO' : 'ERESEND';
      error.providerMessage = message;
      throw error;
    }

    if (!response.ok) {
      const responseBody = typeof response.text === 'function' ? await response.text().catch(() => '') : '';
      let providerMessage = '';
      try {
        const parsed = JSON.parse(responseBody);
        providerMessage = typeof parsed?.message === 'string' ? parsed.message : '';
      } catch {
        providerMessage = responseBody;
      }
      providerMessage = String(providerMessage || '').trim().slice(0, 500);
      const error = new Error(`${label} email API request failed with HTTP ${response.status}.`);
      error.code = provider === 'brevo' ? 'EBREVO' : 'ERESEND';
      error.status = response.status;
      error.providerMessage = providerMessage;
      // Older log/error readers use the Resend-specific field name.
      error.resendMessage = providerMessage;
      throw error;
    }
  };

  return {
    error: null,
    provider,
    send: async ({ email, displayName, pharmacyId, pharmacyName, inviteToken, expiresInDays }) => {
      const activationUrl = new URL('/tenant-activate', appUrl);
      activationUrl.searchParams.set('invite', inviteToken);
      const activationLink = activationUrl.toString();
      await send({
        email,
        subject: 'Your Pharmacy Manager owner invitation',
        text: [
          `Hello ${displayName},`,
          '',
          `You have been invited as the owner of ${pharmacyName}.`,
          `Pharmacy ID: ${pharmacyId}`,
          '',
          'Activate your account using this one-time link:',
          activationLink,
          '',
          `The invitation expires in ${expiresInDays} days and can only be used once.`,
          'Choose your username and password when you activate your account.',
          '',
          'If you were not expecting this invitation, you can ignore this email.',
        ].join('\n'),
        html: [
          `<p>Hello ${escapeHtml(displayName)},</p>`,
          `<p>You have been invited as the owner of <strong>${escapeHtml(pharmacyName)}</strong>.</p>`,
          `<p>Pharmacy ID: <strong>${escapeHtml(pharmacyId)}</strong></p>`,
          `<p><a href="${escapeHtml(activationLink)}">Activate your Pharmacy Manager owner account</a></p>`,
          `<p>This invitation expires in ${Number(expiresInDays) || 7} days and can only be used once. Choose your username and password when you activate your account.</p>`,
          '<p>If you were not expecting this invitation, you can ignore this email.</p>',
        ].join('\n'),
      });
    },
    sendPasswordReset: async ({ email, resetToken, expiresInMinutes }) => {
      const resetUrl = new URL(`/platform/reset/${encodeURIComponent(resetToken)}`, appUrl);
      const resetLink = resetUrl.toString();
      await send({
        email,
        subject: 'Reset your Pharmacy Manager platform password',
        text: [
          'A password reset was requested for your Pharmacy Manager platform administrator account.',
          '',
          'Set a new password using this one-time link:',
          resetLink,
          '',
          `This link expires in ${expiresInMinutes} minutes and can only be used once.`,
          'If you did not request this reset, you can ignore this email.',
        ].join('\n'),
        html: [
          '<p>A password reset was requested for your Pharmacy Manager platform administrator account.</p>',
          '<p>Set a new password using this one-time link:</p>',
          `<p><a href="${escapeHtml(resetLink)}">Reset your platform administrator password</a></p>`,
          `<p>This link expires in ${expiresInMinutes} minutes and can only be used once.</p>`,
          '<p>If you did not request this reset, you can ignore this email.</p>',
        ].join('\n'),
      });
    },
    sendTenantPasswordReset: async ({ email, resetToken, expiresInMinutes, ownerName, pharmacyName }) => {
      const resetUrl = new URL(`/tenant/reset/${encodeURIComponent(resetToken)}`, appUrl);
      const resetLink = resetUrl.toString();
      const name = String(ownerName || '').trim().slice(0, 120);
      const greeting = name ? `Hello ${name},` : 'Hello,';
      const pharmacy = String(pharmacyName || '').trim().slice(0, 160);
      const accountLabel = pharmacy ? `your Pharmacy Manager owner account for ${pharmacy}` : 'your Pharmacy Manager owner account';
      const minutes = Number(expiresInMinutes) || 30;
      await send({
        email,
        subject: 'Reset your Pharmacy Manager owner password',
        text: [
          greeting,
          '',
          `A password reset was requested for ${accountLabel}.`,
          '',
          'Set a new password using this one-time link:',
          resetLink,
          '',
          `This link expires in ${minutes} minutes and can only be used once.`,
          'If you did not request this reset, you can ignore this email.',
        ].join('\n'),
        html: [
          `<p>${escapeHtml(greeting)}</p>`,
          `<p>A password reset was requested for ${escapeHtml(accountLabel)}.</p>`,
          '<p>Set a new password using this one-time link:</p>',
          `<p><a href="${escapeHtml(resetLink)}">Reset your Pharmacy Manager owner password</a></p>`,
          `<p>This link expires in ${minutes} minutes and can only be used once.</p>`,
          '<p>If you did not request this reset, you can ignore this email.</p>',
        ].join('\n'),
      });
    },
    sendUrsLink: async ({ email, clientName, formPath, expiresInDays }) => {
      const formUrl = new URL(formPath, appUrl).toString();
      const name = String(clientName || '').trim().slice(0, 120);
      const greeting = name ? `Hello ${name},` : 'Hello,';
      await send({
        email,
        subject: 'Nayotec Solutions: tell us what you need',
        text: [
          greeting,
          '',
          'Nayotec Solutions would like to understand your requirements. Fill in this short form and we will get back to you:',
          formUrl,
          '',
          `This one-time link expires in ${expiresInDays} days.`,
          'If you were not expecting this message, you can ignore it.',
        ].join('\n'),
        html: [
          `<p>${escapeHtml(greeting)}</p>`,
          '<p>Nayotec Solutions would like to understand your requirements. Fill in this short form and we will get back to you:</p>',
          `<p><a href="${escapeHtml(formUrl)}">Open the Nayotec Solutions requirement form</a></p>`,
          `<p>This one-time link expires in ${Number(expiresInDays) || 14} days.</p>`,
          '<p>If you were not expecting this message, you can ignore it.</p>',
        ].join('\n'),
      });
    },
    sendOrderNotification: async ({ email, order, dashboardPath = '/platform' }) => {
      const dashboardUrl = new URL(dashboardPath, appUrl).toString();
      const rows = [
        ['Client', order.clientName],
        ['Organization', order.organization],
        ['Email', order.email],
        ['Phone', order.phone],
        ['Request', order.service],
        ['Quantity', String(order.quantity)],
        ['Priority', prioritySummary(order.priority)],
        ['Needed by', order.neededBy],
        ['Notes', order.notes],
      ].filter(([, value]) => String(value || '').trim());
      const clientLabel = String(order.clientName || order.organization || 'Client').trim();
      const requestLabel = String(order.service || 'Request').trim().slice(0, 80);
      await send({
        email,
        replyToEmail: order.email,
        subject: `New request from ${clientLabel}: ${requestLabel}`,
        text: [
          `Hello,`,
          '',
          `A new client request was submitted through the Nayotec Solutions form.`,
          '',
          ...rows.map(([label, value]) => `${label}: ${value}`),
          '',
          `Review it in the platform dashboard: ${dashboardUrl}`,
        ].join('\n'),
        html: [
          '<p>Hello,</p>',
          '<p>A new client request was submitted through the Nayotec Solutions form.</p>',
          `<table cellpadding="6" style="border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="vertical-align:top;color:#64748b"><strong>${escapeHtml(label)}</strong></td><td>${escapeHtml(value)}</td></tr>`).join('')}</table>`,
          `<p><a href="${escapeHtml(dashboardUrl)}">Review in platform dashboard</a></p>`,
        ].join('\n'),
      });
    },
    sendClientEmailNotice: async ({ email, clientEmail, clientName, expiresAt }) => {
      const dashboardUrl = new URL('/platform', appUrl).toString();
      const rows = [
        ['Client', clientName],
        ['Client email', clientEmail],
        ['Form link expires', expiresAt ? new Date(expiresAt).toLocaleString() : ''],
      ].filter(([, value]) => String(value || '').trim());
      await send({
        email,
        subject: `URS form link sent to ${clientEmail}`,
        text: [
          'This is a record of an email your platform sent to a client.',
          '',
          ...rows.map(([label, value]) => `${label}: ${value}`),
          '',
          'The client received a one-time link to fill in the Nayotec Solutions requirement form.',
          `Platform dashboard: ${dashboardUrl}`,
        ].join('\n'),
        html: [
          '<p>This is a record of an email your platform sent to a client.</p>',
          `<table cellpadding="6" style="border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="vertical-align:top;color:#64748b"><strong>${escapeHtml(label)}</strong></td><td>${escapeHtml(value)}</td></tr>`).join('')}</table>`,
          '<p>The client received a one-time link to fill in the Nayotec Solutions requirement form.</p>',
          `<p><a href="${escapeHtml(dashboardUrl)}">Open the platform dashboard</a></p>`,
        ].join('\n'),
      });
    },
    sendSubscriptionReminder: async ({ email, ownerName, pharmacyName, pharmacyId, expiresAt, daysLeft }) => {
      const tenantUrl = new URL('/tenant', appUrl).toString();
      const name = String(ownerName || '').trim().slice(0, 120);
      const greeting = name ? `Hello ${name},` : 'Hello,';
      const expiry = expiresAt ? new Date(expiresAt).toISOString().slice(0, 10) : '';
      const days = Math.max(1, Number(daysLeft) || 1);
      await send({
        email,
        subject: `Your Pharmacy Manager subscription expires in ${days} day${days === 1 ? '' : 's'}`,
        text: [
          greeting,
          '',
          `The subscription for ${pharmacyName} (${pharmacyId}) expires on ${expiry}.`,
          'Renew before that date to keep access to your pharmacy workspace.',
          '',
          `Sign in: ${tenantUrl}`,
          'If you have already renewed, you can ignore this reminder.',
        ].join('\n'),
        html: [
          `<p>${escapeHtml(greeting)}</p>`,
          `<p>The subscription for <strong>${escapeHtml(pharmacyName)}</strong> (${escapeHtml(pharmacyId)}) expires on <strong>${escapeHtml(expiry)}</strong>.</p>`,
          '<p>Renew before that date to keep access to your pharmacy workspace.</p>',
          `<p><a href="${escapeHtml(tenantUrl)}">Sign in to Pharmacy Manager</a></p>`,
          '<p>If you have already renewed, you can ignore this reminder.</p>',
        ].join('\n'),
      });
    },
    sendSubscriptionReminderAdminNotice: async ({ email, pharmacyName, pharmacyId, ownerEmail, expiresAt, daysLeft, stage }) => {
      const dashboardUrl = new URL('/platform#pharmacies', appUrl).toString();
      const expiry = expiresAt ? new Date(expiresAt).toISOString().slice(0, 10) : '';
      const days = Math.max(1, Number(daysLeft) || 1);
      await send({
        email,
        subject: `Subscription reminder sent: ${String(pharmacyName || 'pharmacy').slice(0, 100)} (${days} day${days === 1 ? '' : 's'} left)`,
        text: [
          'A subscription reminder was sent to a pharmacy owner.',
          '',
          `Pharmacy: ${pharmacyName}`,
          `Pharmacy ID: ${pharmacyId}`,
          `Owner email: ${ownerEmail || ''}`,
          `Expires: ${expiry}`,
          `Reminder stage: ${stage || ''}`,
          '',
          'Open platform dashboard:',
          dashboardUrl,
        ].join('\n'),
        html: [
          '<p>A subscription reminder was sent to a pharmacy owner.</p>',
          `<p><strong>${escapeHtml(pharmacyName)}</strong> (${escapeHtml(pharmacyId)})</p>`,
          `<p>Owner email: ${escapeHtml(ownerEmail || '')}<br/>Expires: ${escapeHtml(expiry)}<br/>Days left: ${escapeHtml(String(days))}</p>`,
          `<p><a href="${escapeHtml(dashboardUrl)}">Open platform dashboard</a></p>`,
        ].join('\n'),
      });
    },
    sendSubscriptionExpiryNotice: async ({ email, pharmacyName, pharmacyId, ownerEmail, expiresAt, autoSuspend }) => {
      const dashboardUrl = new URL('/platform#pharmacies', appUrl).toString();
      const expiry = expiresAt ? new Date(expiresAt).toISOString().slice(0, 10) : '';
      const rows = [
        ['Pharmacy', pharmacyName],
        ['Pharmacy ID', pharmacyId],
        ['Owner email', ownerEmail],
        ['Expires', expiry],
        ['On expiry', autoSuspend ? 'Suspend the pharmacy automatically' : 'Remind only — suspend manually'],
      ].filter(([, value]) => String(value || '').trim());
      await send({
        email,
        subject: `Subscription expires today: ${String(pharmacyName || 'pharmacy').slice(0, 100)}`,
        text: [
          'A pharmacy subscription reaches its expiry date today.',
          '',
          ...rows.map(([label, value]) => `${label}: ${value}`),
          '',
          'Review it and disconnect the pharmacy if it should not keep access:',
          dashboardUrl,
        ].join('\n'),
        html: [
          '<p>A pharmacy subscription reaches its expiry date today.</p>',
          `<table cellpadding="6" style="border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="vertical-align:top;color:#64748b"><strong>${escapeHtml(label)}</strong></td><td>${escapeHtml(value)}</td></tr>`).join('')}</table>`,
          '<p>Review it and disconnect the pharmacy if it should not keep access:</p>',
          `<p><a href="${escapeHtml(dashboardUrl)}">Open the pharmacies dashboard</a></p>`,
        ].join('\n'),
      });
    },
    sendSystemAlert: async ({ email, alerts = [], service = {}, disk = {}, db = {}, thresholdPercent = 50, appUrl: alertAppUrl }) => {
      const dashboardUrl = new URL('/platform', alertAppUrl || appUrl).toString();
      const webUpgradeUrl = 'https://dashboard.render.com/web/srv-dchqnl1ksfps73a5r37g';
      const dbUpgradeUrl = 'https://dashboard.render.com/d/dpg-dchv3hgu01pc73cctg9g-a';
      const fmtBytes = (n) => {
        const v = Number(n);
        if (!Number.isFinite(v) || v < 0) return 'n/a';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        let i = 0; let x = v;
        while (x >= 1024 && i < units.length - 1) { x /= 1024; i += 1; }
        return `${x >= 10 || i === 0 ? x.toFixed(0) : x.toFixed(1)} ${units[i]}`;
      };
      const actionFor = (kind) => {
        if (kind === 'web_memory') return { action: 'Upgrade the web service plan (more RAM) or restart/check for memory leaks.', link: webUpgradeUrl, linkLabel: 'Open web service in Render' };
        if (kind === 'disk') return { action: 'Increase disk size or clean up old files/backups on the persistent disk.', link: webUpgradeUrl, linkLabel: 'Open web service in Render' };
        if (kind === 'db_connections') return { action: 'Upgrade the database plan (more connections) or investigate connection leaks.', link: dbUpgradeUrl, linkLabel: 'Open database in Render' };
        return { action: 'Review usage in the admin portal and upgrade the affected resource.', link: dashboardUrl, linkLabel: 'Open admin portal' };
      };
      const rows = [
        ['Alert threshold', `${thresholdPercent}%`],
        ...alerts.map((a) => ['Alert', a.message]),
        ['Web memory (RSS)', `${fmtBytes(service.rssBytes)}${Number.isFinite(service.memoryLimitBytes) ? ` of ${fmtBytes(service.memoryLimitBytes)} (${service.memoryUsedPercent}%)` : ''}`],
        ['Disk used', `${fmtBytes(disk.usedBytes)}${Number.isFinite(disk.totalBytes) ? ` of ${fmtBytes(disk.totalBytes)} (${disk.usedPercent}%)` : ''}`],
        ['Database size', fmtBytes(db.sizeBytes)],
        ['DB connections', Number.isFinite(db.connections) ? `${db.connections}${Number.isFinite(db.maxConnections) ? ` of ${db.maxConnections} (${db.connectionsPercent}%)` : ''}` : 'n/a'],
        ['Checked at', new Date().toISOString()],
      ];
      const actions = alerts.map((a) => ({ kind: a.kind, ...actionFor(a.kind) }));
      await send({
        email,
        subject: `Pharmacy Manager alert: usage above ${thresholdPercent}%`,
        text: [
          'A Pharmacy Manager hosting resource is above the alert threshold.',
          '',
          ...rows.map(([label, value]) => `${label}: ${value}`),
          '',
          'Suggested action:',
          ...actions.map((a) => `- ${a.action} (${a.link})`),
          '',
          `Review in admin portal: ${dashboardUrl}`,
        ].join('\n'),
        html: [
          `<p>A Pharmacy Manager hosting resource is above the <strong>${escapeHtml(String(thresholdPercent))}%</strong> alert threshold.</p>`,
          `<table cellpadding="6" style="border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="vertical-align:top;color:#64748b"><strong>${escapeHtml(label)}</strong></td><td>${escapeHtml(String(value ?? ''))}</td></tr>`).join('')}</table>`,
          '<p><strong>Suggested action:</strong></p>',
          `<ul>${actions.map((a) => `<li>${escapeHtml(a.action)} <a href="${escapeHtml(a.link)}">${escapeHtml(a.linkLabel)}</a></li>`).join('')}</ul>`,
          `<p><a href="${escapeHtml(dashboardUrl)}">Open admin portal</a></p>`,
        ].join('\n'),
      });
    },
  };
}
