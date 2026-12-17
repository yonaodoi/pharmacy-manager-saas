import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const installerName = 'CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip';

export function carryAlongInstallerPath(root) {
  return path.join(root, 'updates', installerName);
}

export function publishInstaller({ root, stagedOutput }) {
  const output = carryAlongInstallerPath(root);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const previous = path.join(root, `.${installerName}.${crypto.randomUUID()}.previous`);
  const hadPrevious = fs.existsSync(output);
  if (hadPrevious) fs.renameSync(output, previous);
  try {
    fs.renameSync(stagedOutput, output);
  } catch (error) {
    if (hadPrevious) {
      try { fs.renameSync(previous, output); }
      catch (restoreError) {
        throw new Error(`Could not publish the refreshed installer (${error.message}) or restore the previous file (${restoreError.message}); previous installer is at ${previous}.`);
      }
    }
    throw error;
  }
  if (hadPrevious) {
    try { fs.rmSync(previous, { force: true }); }
    catch (error) { console.warn(`New installer is ready, but the previous installer could not be removed at ${previous}: ${error.message}`); }
  }
  const legacyOutput = path.join(root, installerName);
  if (fs.existsSync(legacyOutput)) {
    try { fs.rmSync(legacyOutput, { force: true }); }
    catch (error) { console.warn(`New installer is ready in updates, but the old root-level copy could not be removed: ${error.message}`); }
  }
  return output;
}
