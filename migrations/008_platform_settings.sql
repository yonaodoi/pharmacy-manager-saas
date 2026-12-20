-- Platform-wide settings managed from the /platform control plane.
-- currently stores the Render deploy hook URL used by "Publish latest release".
CREATE TABLE IF NOT EXISTS platform_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_by uuid REFERENCES platform_admins(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
