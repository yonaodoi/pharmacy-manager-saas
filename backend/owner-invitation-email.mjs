const REQUIRED_SETTINGS = ['PUBLIC_APP_URL', 'RESEND_API_KEY', 'RESEND_FROM'];
const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
})[character]);

export function createOwnerInviteMailer(env = process.env, fetchImpl = globalThis.fetch) {
  const missing = REQUIRED_SETTINGS.filter((name) => !String(env[name] || '').trim());
  if (missing.length) {
    return {
      error: `Owner invitation email is not configured. Set ${missing.join(', ')} in the server environment.`,
      send: null,
      sendPasswordReset: null,
    };
  }
  if (typeof fetchImpl !== 'function') {
    return { error: 'Email delivery requires the Node.js fetch API.', send: null, sendPasswordReset: null };
  }

  let appUrl;
  try {
    appUrl = new URL(env.PUBLIC_APP_URL);
  } catch {
    return { error: 'PUBLIC_APP_URL must be a valid HTTPS URL.', send: null, sendPasswordReset: null };
  }
  const isLocalHttp = appUrl.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(appUrl.hostname);
  if ((appUrl.protocol !== 'https:' && !isLocalHttp) || appUrl.username || appUrl.password) {
    return { error: 'PUBLIC_APP_URL must use HTTPS, except for localhost development.', send: null, sendPasswordReset: null };
  }

  const send = async ({ email, subject, text, html }) => {
    const response = await fetchImpl(RESEND_EMAILS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(env.RESEND_API_KEY).trim()}`,
        'Content-Type': 'application/json',
        'User-Agent': 'pharmacy-manager',
      },
      body: JSON.stringify({
        from: String(env.RESEND_FROM).trim(),
        to: email,
        subject,
        text,
        ...(html ? { html } : {}),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      const responseBody = typeof response.text === 'function' ? await response.text().catch(() => '') : '';
      let resendMessage = '';
      try {
        const parsed = JSON.parse(responseBody);
        resendMessage = typeof parsed?.message === 'string' ? parsed.message : '';
      } catch {
        resendMessage = responseBody;
      }
      resendMessage = String(resendMessage || '').trim().slice(0, 500);
      const error = new Error(`Resend email API request failed with HTTP ${response.status}.`);
      error.code = 'ERESEND';
      error.status = response.status;
      error.resendMessage = resendMessage;
      throw error;
    }
  };

  return {
    error: null,
    send: async ({ email, displayName, pharmacyId, pharmacyName, inviteToken, expiresInDays }) => {
      const activationUrl = new URL('/tenant', appUrl);
      activationUrl.searchParams.set('invite', inviteToken);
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
          activationUrl.toString(),
          '',
          `The invitation expires in ${expiresInDays} days and can only be used once.`,
          'Choose your username and password when you activate your account.',
          '',
          'If you were not expecting this invitation, you can ignore this email.',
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
  };
}
