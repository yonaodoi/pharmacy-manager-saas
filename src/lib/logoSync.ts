export function legacyLogoForMigration(sharedLogo: string | null | undefined, legacyLogo: string | null): string | null {
  if (sharedLogo !== undefined || !legacyLogo) return null;
  return /^data:image\/(png|jpe?g)/.test(legacyLogo) && legacyLogo.length < 1_500_000 ? legacyLogo : null;
}

export function logoSettingValue(sharedLogo: string | null | undefined): string | undefined {
  return sharedLogo === undefined ? undefined : sharedLogo || '';
}
