import nodemailer from 'nodemailer';

const REQUIRED_SETTINGS = ['PUBLIC_APP_URL', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'];

export function createOwnerInviteMailer(env = process.env, createTransport = nodemailer.createTransport) {
  const missing = REQUIRED_SETTINGS.filter((name) => !String(env[name] || '').trim());
  if (missing.length) {
    return {
      error: `Owner invitation email is not configured. Set ${missing.join(', ')} in the server environment.`,
      send: null,
    };
  }

  const port = Number(env.SMTP_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { error: 'SMTP_PORT must be a valid port number.', send: null };
  }

  let appUrl;
  try {
    appUrl = new URL(env.PUBLIC_APP_URL);
  } catch {
    return { error: 'PUBLIC_APP_URL must be a valid HTTPS URL.', send: null };
  }
  const isLocalHttp = appUrl.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(appUrl.hostname);
  if ((appUrl.protocol !== 'https:' && !isLocalHttp) || appUrl.username || appUrl.password) {
    return { error: 'PUBLIC_APP_URL must use HTTPS, except for localhost development.', send: null };
  }

  const secure = port === 465;
  const transport = createTransport({
    host: String(env.SMTP_HOST).trim(),
    port,
    secure,
    requireTLS: !secure,
    auth: { user: String(env.SMTP_USER).trim(), pass: String(env.SMTP_PASS) },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

  return {
    error: null,
    send: async ({ email, displayName, pharmacyId, pharmacyName, inviteToken, expiresInDays }) => {
      const activationUrl = new URL('/tenant', appUrl);
      activationUrl.searchParams.set('invite', inviteToken);
      const delivery = await transport.sendMail({
        from: String(env.SMTP_FROM).trim(),
        to: email,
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
      if (!delivery.accepted?.some((recipient) => String(recipient).toLowerCase() === email.toLowerCase())) {
        const error = new Error('SMTP server did not accept the invitation recipient.');
        error.code = 'EENVELOPE';
        throw error;
      }
    },
  };
}
