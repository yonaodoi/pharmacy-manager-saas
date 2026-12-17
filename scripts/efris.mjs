import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import forge from 'node-forge';

export const EFRIS_SANDBOX_URL = 'https://efristest.ura.go.ug/efrisws/ws/taapp/getInformation';
const APP_ID = 'AP04';
const APP_VERSION = '1.1.20191201';
const REQUEST_TIMEOUT_MS = 20000;

function credentialFile() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'Pharmacy Manager', 'efris-sandbox.json');
}

function dpapi(action, input) {
  if (process.platform !== 'win32') throw new Error('EFRIS credential storage requires Windows DPAPI on the pharmacy host.');
  const protectScript = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$line=[Console]::In.ReadLine()',
    '$bytes=[Convert]::FromBase64String($line)',
    '$result=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))',
  ].join('; ');
  const unprotectScript = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$line=[Console]::In.ReadLine()',
    '$protected=[Convert]::FromBase64String($line)',
    '$result=[Security.Cryptography.ProtectedData]::Unprotect($protected,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))',
  ].join('; ');
  const encoded = Buffer.from(String(input), action === 'protect' ? 'utf8' : 'base64').toString('base64');
  const result = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', action === 'protect' ? protectScript : unprotectScript], {
    input: `${encoded}\n`,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0 || !result.stdout.trim()) {
    throw new Error(`Windows DPAPI ${action} failed${result.stderr ? `: ${result.stderr.trim().slice(0, 300)}` : '.'}`);
  }
  return action === 'protect' ? result.stdout.trim() : Buffer.from(result.stdout.trim(), 'base64').toString('utf8');
}

function parsePfx(pfxPath, password) {
  const absolute = path.resolve(String(pfxPath || ''));
  if (!absolute.toLowerCase().endsWith('.pfx') && !absolute.toLowerCase().endsWith('.p12')) {
    throw new Error('Choose the URA-issued .pfx or .p12 certificate file.');
  }
  const stat = fs.statSync(absolute);
  if (!stat.isFile() || stat.size < 256 || stat.size > 25 * 1024 * 1024) throw new Error('The certificate file is missing or has an invalid size.');
  const bytes = fs.readFileSync(absolute).toString('binary');
  const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(bytes), false, password);
  const bags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || [];
  const plainBags = p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || [];
  const privateKey = [...bags, ...plainBags].map((bag) => bag.key).find(Boolean);
  if (!privateKey || privateKey.n.bitLength() < 2048) throw new Error('The PFX must contain a private RSA key of at least 2048 bits.');
  const certificates = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  const certificate = certificates.map((bag) => bag.cert).find((cert) => cert?.publicKey?.n?.equals(privateKey.n) && cert?.publicKey?.e?.equals(privateKey.e));
  if (!certificate) throw new Error('The PFX must contain the certificate matching its private RSA key.');
  const current = new Date();
  if (current < certificate.validity.notBefore || current > certificate.validity.notAfter) throw new Error('The certificate in this PFX is outside its validity dates.');
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(certificate)).getBytes();
  const certificateThumbprint = crypto.createHash('sha1').update(Buffer.from(der, 'binary')).digest('hex').toUpperCase();
  return { privateKey, pfxPath: absolute, certificateThumbprint };
}

export function configureEfrisCredentials({ pfxPath, password }) {
  if (process.platform !== 'win32') throw new Error('Configure EFRIS on the Windows pharmacy host computer.');
  if (typeof password !== 'string' || password.length < 1 || password.length > 1024) throw new Error('Enter the certificate password.');
  const normalizedPath = path.resolve(String(pfxPath || ''));
  const { certificateThumbprint } = parsePfx(normalizedPath, password);
  const protectedPassword = dpapi('protect', password);
  const file = credentialFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, pfxPath: normalizedPath, passwordDpapi: protectedPassword, certificateThumbprint }), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { configured: true, certificateThumbprint };
}

export function clearEfrisCredentials() {
  const file = credentialFile();
  if (fs.existsSync(file)) fs.unlinkSync(file);
  return { configured: false };
}

function readCredentials() {
  if (process.platform !== 'win32') throw new Error('EFRIS credentials are available only on the configured Windows pharmacy host.');
  const file = credentialFile();
  if (!fs.existsSync(file)) throw new Error('EFRIS certificate is not configured. Configure it on the pharmacy host.');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (saved.version !== 1 || !saved.pfxPath || !saved.passwordDpapi) throw new Error('The saved EFRIS configuration is invalid. Configure the certificate again.');
  const password = dpapi('unprotect', saved.passwordDpapi);
  return parsePfx(saved.pfxPath, password);
}

export function efrisCredentialStatus() {
  if (process.platform !== 'win32') {
    return { configured: false, certificatePath: null, certificateThumbprint: null, credentialStore: 'unsupported', reason: 'EFRIS credentials are available only on the Windows pharmacy host.' };
  }
  try {
    const saved = JSON.parse(fs.readFileSync(credentialFile(), 'utf8'));
    const verified = readCredentials();
    return { configured: saved.version === 1, certificatePath: verified.pfxPath, certificateThumbprint: verified.certificateThumbprint, credentialStore: 'windows-dpapi-current-user' };
  } catch (error) {
    return { configured: false, certificatePath: null, certificateThumbprint: null, credentialStore: 'windows-dpapi-current-user', reason: String(error.message || error) };
  }
}

function ugandaTimestamp() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Kampala',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date()).reduce((acc, part) => (acc[part.type] = part.value, acc), {});
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

export function buildGlobalInfo(interfaceCode, settings) {
  const tin = String(settings?.tin || '').trim();
  const deviceNo = String(settings?.efris_device_no || '').trim();
  const deviceMAC = String(settings?.efris_device_mac || '').replace(/[^a-f0-9]/gi, '').toUpperCase();
  const taxpayerId = String(settings?.efris_taxpayer_id || '').trim();
  if (!tin || !deviceNo || !taxpayerId || !/^[A-F0-9]{12}$/.test(deviceMAC)) throw new Error('Enter the seller TIN, URA device number, URA taxpayer ID and registered 12-character device MAC in Settings > EFRIS.');
  return {
    appId: APP_ID,
    version: APP_VERSION,
    dataExchangeId: crypto.randomBytes(16).toString('hex').toUpperCase(),
    interfaceCode,
    requestCode: 'TP',
    requestTime: ugandaTimestamp(),
    responseCode: 'TA',
    userName: String(settings.efris_user_name || 'admin').slice(0, 20),
    deviceMAC,
    deviceNo,
    tin,
    brn: String(settings.efris_brn || ''),
    taxpayerID: taxpayerId,
    longitude: String(settings.efris_longitude || ''),
    latitude: String(settings.efris_latitude || ''),
    agentType: '0',
    extendField: {
      responseDateFormat: 'dd/MM/yyyy',
      responseTimeFormat: 'dd/MM/yyyy HH:mm:ss',
      referenceNo: '',
      operatorName: String(settings.efris_user_name || 'admin'),
      offlineInvoiceException: { errorCode: '', errorMsg: '' },
    },
  };
}

function rsaSign(value, privateKey) {
  const signer = crypto.createSign('RSA-SHA1');
  signer.update(value, 'utf8');
  signer.end();
  return signer.sign(crypto.createPrivateKey(forge.pki.privateKeyToPem(privateKey))).toString('base64');
}

export function encryptAesEcb(plaintext, aesKey) {
  if (![16, 24, 32].includes(aesKey.length)) throw new Error(`EFRIS AES key has unsupported length ${aesKey.length}.`);
  const cipher = crypto.createCipheriv(`aes-${aesKey.length * 8}-ecb`, aesKey, null);
  return Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]).toString('base64');
}

function decodeContent(content) {
  if (typeof content !== 'string' || !content) throw new Error('EFRIS returned an empty response content.');
  return Buffer.from(content, 'base64').toString('utf8');
}

function assertEfrisSuccess(response) {
  const state = response?.returnStateInfo || {};
  if (String(state.returnCode || '') !== '00' && String(state.returnMessage || '').toUpperCase() !== 'SUCCESS') {
    if (!state.returnCode && !state.returnMessage) {
      const error = new Error('EFRIS returned no submission status; the invoice outcome is uncertain.');
      error.outcomeUncertain = true;
      throw error;
    }
    throw new Error(`EFRIS rejected the request${state.returnCode ? ` (${state.returnCode})` : ''}: ${state.returnMessage || 'No return message was provided.'}`);
  }
}

async function postEnvelope(envelope, fiscalisationMayHaveStarted = false) {
  if (process.env.PHARMACY_EFRIS_DISABLE_NETWORK === '1') {
    throw new Error('EFRIS network requests are disabled by the test environment.');
  }
  let response;
  try {
    response = await fetch(EFRIS_SANDBOX_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const wrapped = new Error(fiscalisationMayHaveStarted ? `EFRIS sandbox connection outcome is uncertain: ${error.message}` : `EFRIS sandbox connection failed before invoice submission: ${error.message}`);
    wrapped.outcomeUncertain = fiscalisationMayHaveStarted;
    throw wrapped;
  }
  if (!response.ok) {
    const wrapped = new Error(fiscalisationMayHaveStarted ? `EFRIS sandbox returned HTTP ${response.status}; fiscalisation outcome is uncertain.` : `EFRIS sandbox returned HTTP ${response.status} before invoice submission.`);
    wrapped.outcomeUncertain = fiscalisationMayHaveStarted;
    throw wrapped;
  }
  try {
    return await response.json();
  } catch {
    const wrapped = new Error(fiscalisationMayHaveStarted ? 'EFRIS sandbox returned an unreadable response; fiscalisation outcome is uncertain.' : 'EFRIS sandbox returned an unreadable response before invoice submission.');
    wrapped.outcomeUncertain = fiscalisationMayHaveStarted;
    throw wrapped;
  }
}

async function fetchAesKey(privateKey, settings) {
  const envelope = {
    data: { content: '', signature: '', dataDescription: { codeType: '0', encryptCode: '1', zipCode: '0' } },
    globalInfo: buildGlobalInfo('T104', settings),
    returnStateInfo: { returnCode: '', returnMessage: '' },
  };
  const response = await postEnvelope(envelope, false);
  assertEfrisSuccess(response);
  const content = JSON.parse(decodeContent(response.data?.content));
  const encrypted = Buffer.from(String(content.passowrdDes || content.passwordDes || ''), 'base64');
  if (!encrypted.length) throw new Error('EFRIS T104 response did not contain the encrypted symmetric key.');
  const decrypted = privateKey.decrypt(encrypted.toString('binary'), 'RSAES-PKCS1-V1_5');
  let key = Buffer.from(decrypted, 'base64');
  if (![8, 16, 24, 32].includes(key.length)) key = Buffer.from(decrypted, 'binary');
  if (key.length === 8) key = Buffer.concat([key, key]);
  if (![16, 24, 32].includes(key.length)) throw new Error(`EFRIS T104 returned an unsupported AES key length (${key.length}).`);
  return key;
}

export function buildEncryptedEnvelope(content, interfaceCode, settings, privateKey, aesKey) {
  const encrypted = encryptAesEcb(JSON.stringify(content), aesKey);
  return {
    data: { content: encrypted, signature: rsaSign(encrypted, privateKey), dataDescription: { codeType: '1', encryptCode: '2', zipCode: '0' } },
    globalInfo: buildGlobalInfo(interfaceCode, settings),
    returnStateInfo: { returnCode: '', returnMessage: '' },
  };
}

export async function testEfrisConnection(settings) {
  const { privateKey } = readCredentials();
  await fetchAesKey(privateKey, settings);
  return { connected: true, sandbox: true };
}

export async function submitEfrisInvoice(invoice, settings) {
  const { privateKey } = readCredentials();
  const aesKey = await fetchAesKey(privateKey, settings);
  const response = await postEnvelope(buildEncryptedEnvelope(invoice, 'T109', settings, privateKey, aesKey), true);
  assertEfrisSuccess(response);
  const encryptedContent = response.data?.content;
  const desc = response.data?.dataDescription || {};
  let result = response;
  try {
    if (encryptedContent) {
      let responseBytes = Buffer.from(String(encryptedContent), 'base64');
      if (String(desc.zipCode || '0') === '1') responseBytes = zlib.gunzipSync(responseBytes);
      if (String(desc.codeType || '0') === '1') {
        if (String(desc.encryptCode || '0') !== '2') throw new Error('EFRIS returned an unsupported encrypted response format.');
        const decipher = crypto.createDecipheriv(`aes-${aesKey.length * 8}-ecb`, aesKey, null);
        result = { ...response, data: { ...response.data, content: JSON.parse(Buffer.concat([decipher.update(responseBytes), decipher.final()]).toString('utf8')) } };
      } else {
        result = { ...response, data: { ...response.data, content: JSON.parse(responseBytes.toString('utf8')) } };
      }
    } else {
      throw new Error('EFRIS returned no invoice response content.');
    }
    const content = result.data?.content;
    if (!content || typeof content !== 'object' || String(content.basicInformation?.invoiceNo || '') !== String(invoice.basicInformation?.invoiceNo || '')) {
      throw new Error('EFRIS did not return the submitted invoice number in its successful response.');
    }
  } catch (error) {
    error.outcomeUncertain = true;
    throw error;
  }
  return result;
}
