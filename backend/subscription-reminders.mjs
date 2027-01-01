export const SUBSCRIPTION_AUTO_SUSPEND_SETTING_KEY = 'subscription_auto_suspend';
export const SUBSCRIPTION_REMINDER_DAYS = [7, 3, 1];

const DAY_MS = 24 * 60 * 60 * 1000;
const REMINDER_ACTION = 'subscription_reminder_sent';
const EXPIRY_NOTICE_ACTION = 'subscription_expiry_notified';
const AUTO_SUSPEND_ACTION = 'tenant_auto_suspended';
const SETTING_EVENTS = ['platform_setting_saved', 'platform_setting_removed'];
const LOCK_NAME = 'subscription_reminder_job';

export async function readAutoSuspendSetting(pool, fallback = false) {
  try {
    const result = await pool.query(
      `SELECT action, details
       FROM platform_activity
       WHERE action IN ('platform_setting_saved', 'platform_setting_removed')
         AND details->>'key' = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [SUBSCRIPTION_AUTO_SUSPEND_SETTING_KEY],
    );
    const row = result.rows?.[0];
    if (!row) return fallback;
    if (row.action !== SETTING_EVENTS[0]) return false;
    return String(row.details?.value) === 'true';
  } catch {
    return fallback;
  }
}

const eventKey = (action, tenantId, expiresIso, stage = '') => `${action}|${tenantId}|${expiresIso}|${stage}`;

// Emails owners before expiry, emails platform admins on expiry day, and can
// suspend expired pharmacies. Reminder/notice events are recorded in
// platform_activity so each stage is sent once per expiry date.
export function createSubscriptionReminderService({
  pool,
  mailer,
  logger = console,
  now = () => new Date(),
  autoSuspendFallback = false,
  intervalMs = 60 * 60 * 1000,
} = {}) {
  let timer = null;
  let running = false;

  const recordEvent = async (tenantId, action, details) => {
    await pool.query(
      `INSERT INTO platform_activity (admin_id, tenant_id, action, details)
       VALUES (NULL, $1, $2, $3::jsonb)`,
      [tenantId, action, JSON.stringify(details)],
    );
  };

  const suspendTenant = async (client, tenant, expiresIso) => {
    await client.query('BEGIN');
    try {
      const updated = await client.query(
        `UPDATE pharmacy_tenants
         SET status = 'suspended', subscription_status = 'expired', updated_at = now()
         WHERE id = $1 AND status = 'active'
         RETURNING id`,
        [tenant.id],
      );
      if (!updated.rowCount) {
        await client.query('ROLLBACK');
        return false;
      }
      await client.query(
        `DELETE FROM tenant_owner_sessions
         WHERE membership_id IN (SELECT id FROM tenant_memberships WHERE tenant_id = $1)`,
        [tenant.id],
      );
      await client.query(
        `INSERT INTO platform_activity (admin_id, tenant_id, action, details)
         VALUES (NULL, $1, $2, $3::jsonb)`,
        [tenant.id, AUTO_SUSPEND_ACTION, JSON.stringify({ expiresAt: expiresIso, planCode: tenant.plan_code })],
      );
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  };

  const run = async () => {
    if (!pool || running) return { skipped: true };
    running = true;
    const summary = { remindersSent: 0, expiryNoticesSent: 0, autoSuspended: 0 };
    try {
      const lockClient = await pool.connect();
      try {
        const lock = await lockClient.query('SELECT pg_try_advisory_lock(hashtext($1)::bigint) AS locked', [LOCK_NAME]);
        if (!lock.rows?.[0]?.locked) return { ...summary, skipped: true };

        const current = now();
        const nowMs = current.getTime();
        const autoSuspend = await readAutoSuspendSetting(pool, autoSuspendFallback);
        const tenants = await pool.query(
          `SELECT t.id, t.pharmacy_id, t.name, t.status, t.plan_code, t.subscription_status, t.subscription_expires_at,
                  (SELECT m.email FROM tenant_memberships m WHERE m.tenant_id = t.id AND m.role = 'owner' ORDER BY m.created_at LIMIT 1) AS owner_email,
                  (SELECT m.display_name FROM tenant_memberships m WHERE m.tenant_id = t.id AND m.role = 'owner' ORDER BY m.created_at LIMIT 1) AS owner_display_name
           FROM pharmacy_tenants t
           WHERE t.subscription_expires_at IS NOT NULL
           ORDER BY t.subscription_expires_at ASC`,
        );
        const rows = tenants.rows || [];
        const sent = new Set();
        if (rows.length) {
          const events = await pool.query(
            `SELECT tenant_id, action, details
             FROM platform_activity
             WHERE tenant_id = ANY($1::uuid[])
               AND action = ANY($2::text[])`,
            [rows.map((tenant) => tenant.id), [REMINDER_ACTION, EXPIRY_NOTICE_ACTION, AUTO_SUSPEND_ACTION]],
          );
          for (const event of events.rows || []) {
            const expiresAt = event.details?.expiresAt;
            if (!expiresAt) continue;
            sent.add(eventKey(event.action, event.tenant_id, new Date(expiresAt).toISOString(), event.details?.stage || ''));
          }
        }

        const adminEmails = (await pool.query('SELECT email FROM platform_admins WHERE active = true')).rows
          .map((admin) => admin.email)
          .filter(Boolean);

        for (const tenant of rows) {
          if (tenant.status !== 'active') continue;
          const expiresMs = new Date(tenant.subscription_expires_at).getTime();
          if (Number.isNaN(expiresMs)) continue;
          const expiresIso = new Date(expiresMs).toISOString();
          const remaining = expiresMs - nowMs;

          if (remaining > 0) {
            const stage = remaining <= DAY_MS ? '1d' : remaining <= 3 * DAY_MS ? '3d' : remaining <= 7 * DAY_MS ? '7d' : null;
            const status = String(tenant.subscription_status || '').toLowerCase();
            if (stage && tenant.owner_email && !['cancelled', 'expired'].includes(status)
              && !sent.has(eventKey(REMINDER_ACTION, tenant.id, expiresIso, stage))) {
              try {
                if (typeof mailer?.sendSubscriptionReminder !== 'function') throw new Error('Email delivery is not configured.');
                await mailer.sendSubscriptionReminder({
                  email: tenant.owner_email,
                  ownerName: tenant.owner_display_name || 'Pharmacy owner',
                  pharmacyName: tenant.name,
                  pharmacyId: tenant.pharmacy_id,
                  expiresAt: expiresIso,
                  daysLeft: Math.max(1, Math.ceil(remaining / DAY_MS)),
                });
                await recordEvent(tenant.id, REMINDER_ACTION, { stage, expiresAt: expiresIso, email: tenant.owner_email });
                sent.add(eventKey(REMINDER_ACTION, tenant.id, expiresIso, stage));
                summary.remindersSent += 1;
                for (const adminEmail of adminEmails) {
                  try {
                    if (typeof mailer?.sendSubscriptionReminderAdminNotice === 'function') {
                      await mailer.sendSubscriptionReminderAdminNotice({
                        email: adminEmail,
                        pharmacyName: tenant.name,
                        pharmacyId: tenant.pharmacy_id,
                        ownerEmail: tenant.owner_email || null,
                        expiresAt: expiresIso,
                        daysLeft: Math.max(1, Math.ceil(remaining / DAY_MS)),
                        stage,
                      });
                    }
                  } catch (error) {
                    logger.warn?.(`Subscription reminder admin notice failed for ${tenant.name} (${adminEmail}): ${error.message}`);
                  }
                }
              } catch (error) {
                logger.warn?.(`Subscription reminder failed for ${tenant.name}: ${error.message}`);
              }
            }
          }

          if (remaining <= DAY_MS && !sent.has(eventKey(EXPIRY_NOTICE_ACTION, tenant.id, expiresIso))) {
            let delivered = 0;
            let lastError = null;
            for (const email of adminEmails) {
              try {
                if (typeof mailer?.sendSubscriptionExpiryNotice !== 'function') throw new Error('Email delivery is not configured.');
                await mailer.sendSubscriptionExpiryNotice({
                  email,
                  pharmacyName: tenant.name,
                  pharmacyId: tenant.pharmacy_id,
                  ownerEmail: tenant.owner_email || null,
                  expiresAt: expiresIso,
                  autoSuspend,
                });
                delivered += 1;
              } catch (error) {
                lastError = error;
                logger.warn?.(`Subscription expiry notice to ${email} failed: ${error.message}`);
              }
            }
            if (delivered) {
              await recordEvent(tenant.id, EXPIRY_NOTICE_ACTION, { expiresAt: expiresIso, autoSuspend });
              sent.add(eventKey(EXPIRY_NOTICE_ACTION, tenant.id, expiresIso));
              summary.expiryNoticesSent += delivered;
            } else if (adminEmails.length && lastError) {
              logger.warn?.(`Subscription expiry notice for ${tenant.name} was not recorded: ${lastError.message}`);
            }
          }

          if (autoSuspend && remaining <= 0 && !sent.has(eventKey(AUTO_SUSPEND_ACTION, tenant.id, expiresIso))) {
            try {
              if (await suspendTenant(lockClient, tenant, expiresIso)) {
                sent.add(eventKey(AUTO_SUSPEND_ACTION, tenant.id, expiresIso));
                summary.autoSuspended += 1;
              }
            } catch (error) {
              logger.warn?.(`Automatic suspension failed for ${tenant.name}: ${error.message}`);
            }
          }
        }
        return summary;
      } finally {
        await lockClient.query('SELECT pg_advisory_unlock(hashtext($1)::bigint)', [LOCK_NAME]).catch(() => undefined);
        lockClient.release?.();
      }
    } finally {
      running = false;
    }
  };

  const start = () => {
    if (timer) return;
    const tick = () => {
      void run().catch((error) => logger.error?.(`Subscription reminder job failed: ${error.message}`));
    };
    tick();
    timer = setInterval(tick, intervalMs);
    timer.unref?.();
  };

  const stop = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  };

  return { run, start, stop };
}
