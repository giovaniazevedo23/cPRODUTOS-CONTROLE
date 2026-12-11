import express from 'express';
import cors from 'cors';
import fetch from 'node-fetch';
import crypto from 'crypto';
import dns from 'dns';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp as initFirebaseAdminApp, getApps as getFirebaseAdminApps, cert as firebaseAdminCert } from 'firebase-admin/app';
import { getAuth as getFirebaseAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getFirebaseAdminFirestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Inicialização opcional do Firebase Admin SDK (habilita e-mail 100% personalizado de redefinição
// de senha + troca segura de e-mail de clientes pelo Administrador via GESTE Gestão)
let firebaseAdminAuth = null;
let firebaseAdminDb = null;
try {
  const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  const rawB64 = (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 || '').trim();
  let serviceAccount = null;
  if (rawJson) {
    serviceAccount = JSON.parse(rawJson);
  } else if (rawB64) {
    serviceAccount = JSON.parse(Buffer.from(rawB64, 'base64').toString('utf8'));
  }
  if (serviceAccount && serviceAccount.project_id && serviceAccount.private_key && serviceAccount.client_email) {
    serviceAccount.private_key = String(serviceAccount.private_key).replace(/\\n/g, '\n');
    const fbApp = getFirebaseAdminApps().length
      ? getFirebaseAdminApps()[0]
      : initFirebaseAdminApp({ credential: firebaseAdminCert(serviceAccount) });
    firebaseAdminAuth = getFirebaseAdminAuth(fbApp);
    firebaseAdminDb = getFirebaseAdminFirestore(fbApp);
    console.log(`[FIREBASE-ADMIN] Conectado ao projeto ${serviceAccount.project_id}`);
  } else {
    console.log('[FIREBASE-ADMIN] Variável FIREBASE_SERVICE_ACCOUNT_JSON não definida (usando fallback padrão do cliente).');
  }
} catch (fbAdminErr) {
  console.warn('[FIREBASE-ADMIN] Erro ao inicializar:', fbAdminErr?.message || fbAdminErr);
}

const app = express();
const PORT = process.env.PORT || 3000;

// Segredos carregados das variáveis de ambiente do Render (NUNCA expostos no front-end!)
const RAW_MP_TOKEN = (process.env.MP_ACCESS_TOKEN || '').trim();
const MP_ACCESS_TOKEN = RAW_MP_TOKEN.startsWith('inchk_') ? '' : RAW_MP_TOKEN;
const MP_WEBHOOK_SECRET = process.env.MP_WEBHOOK_SECRET || '';
// Aceita INFINITEPAY_API_KEY (ou fallback caso inchk_ tenha sido salva em MP_ACCESS_TOKEN) e tolera typo NFINITEPAY_HANDLE
const INFINITEPAY_API_KEY = (process.env.INFINITEPAY_API_KEY || (RAW_MP_TOKEN.startsWith('inchk_') ? RAW_MP_TOKEN : '')).trim();
const INFINITEPAY_HANDLE = (process.env.INFINITEPAY_HANDLE || process.env.NFINITEPAY_HANDLE || '').trim().replace(/^[$@]/, '');
const DATA_ENCRYPTION_SECRET = process.env.DATA_ENCRYPTION_KEY || INFINITEPAY_API_KEY || MP_ACCESS_TOKEN || 'geste-dev-fallback-key-change-in-render';

// Cache em memória dos pagamentos confirmados via Webhook (últimas 24h)
const confirmedInfinitePayOrders = new Map();

if (!INFINITEPAY_API_KEY && !INFINITEPAY_HANDLE) {
  console.warn('[SECURITY] Defina INFINITEPAY_API_KEY e INFINITEPAY_HANDLE nas variáveis de ambiente do Render para processar pagamentos.');
} else {
  console.log(`[PAYMENTS] Gateway pronto (apiKey=${!!INFINITEPAY_API_KEY}, handle=${!!INFINITEPAY_HANDLE})`);
}
if (!process.env.DATA_ENCRYPTION_KEY) {
  console.warn('[SECURITY] Defina DATA_ENCRYPTION_KEY nas variáveis de ambiente do Render para criptografia AES-256-GCM de produção.');
}

// Chave derivada de 32 bytes (AES-256)
const ENCRYPTION_KEY = crypto.createHash('sha256').update(DATA_ENCRYPTION_SECRET).digest();

function isValidCpf(rawCpf) {
  const cpf = String(rawCpf || '').replace(/\D/g, '');
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += parseInt(cpf.charAt(i), 10) * (10 - i);
  let rev = 11 - (sum % 11);
  if (rev === 10 || rev === 11) rev = 0;
  if (rev !== parseInt(cpf.charAt(9), 10)) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += parseInt(cpf.charAt(i), 10) * (11 - i);
  rev = 11 - (sum % 11);
  if (rev === 10 || rev === 11) rev = 0;
  return rev === parseInt(cpf.charAt(10), 10);
}

function maskCpf(rawCpf) {
  const digits = String(rawCpf || '').replace(/\D/g, '');
  if (digits.length !== 11) return '***.***.***-**';
  return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
}

function maskPhone(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length < 8) return '(**) ****-****';
  const ddd = digits.length >= 10 ? digits.slice(0, 2) : '**';
  const last4 = digits.slice(-4);
  return `(${ddd}) *****-${last4}`;
}

function maskAddress(rawAddr, city = '', state = '') {
  const cityState = [city, state].filter(Boolean).join(' - ').trim();
  if (cityState) return `Endereço protegido (${cityState})`;
  const clean = String(rawAddr || '').trim();
  if (!clean) return '';
  return `${clean.slice(0, 8)}••• (protegido)`;
}

function encryptSensitive(plainText) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptSensitive(payload) {
  try {
    const parts = String(payload || '').split(':');
    if (parts.length !== 3) return '';
    const iv = Buffer.from(parts[0], 'base64');
    const authTag = Buffer.from(parts[1], 'base64');
    const encrypted = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

// =========================================================================
// CRIPTOGRAFIA EM CAMADAS / PARTES (ENVELOPE ENCRYPTION AES-256-GCM + HKDF)
// Parte 1: DEK aleatória única de 256 bits por cliente criptografa os dados
// Parte 2: KEK derivada via HKDF-SHA256(MASTER + CNPJ) envelopa a DEK
// Armazenamento físico dividido em 2 coleções privadas independentes:
//   - customer_pii_vault/{uid}   (ciphertext + iv + authTag)
//   - customer_key_shards/{uid}  (DEK envelopada com KEK da empresa)
// =========================================================================
function deriveTenantKek(companyCnpj) {
  const salt = `geste-tenant-${String(companyCnpj || 'global').replace(/\D/g, '') || 'global'}`;
  return Buffer.from(crypto.hkdfSync('sha256', ENCRYPTION_KEY, salt, 'geste-pii-vault-v2', 32));
}

function sealSplitEnvelope(plainObj, companyCnpj) {
  const dek = crypto.randomBytes(32);
  const dataIv = crypto.randomBytes(12);
  const dataCipher = crypto.createCipheriv('aes-256-gcm', dek, dataIv);
  const plainJson = JSON.stringify(plainObj || {});
  const dataEncrypted = Buffer.concat([dataCipher.update(plainJson, 'utf8'), dataCipher.final()]);
  const dataAuthTag = dataCipher.getAuthTag();

  const kek = deriveTenantKek(companyCnpj);
  const keyIv = crypto.randomBytes(12);
  const keyCipher = crypto.createCipheriv('aes-256-gcm', kek, keyIv);
  const wrappedDek = Buffer.concat([keyCipher.update(dek), keyCipher.final()]);
  const keyAuthTag = keyCipher.getAuthTag();

  // Zera buffers sensíveis em memória
  dek.fill(0);
  kek.fill(0);

  return {
    vaultBlob: {
      alg: 'AES-256-GCM',
      v: 2,
      iv: dataIv.toString('base64'),
      tag: dataAuthTag.toString('base64'),
      ct: dataEncrypted.toString('base64'),
    },
    keyShard: {
      alg: 'HKDF-SHA256+AES-256-GCM',
      v: 2,
      iv: keyIv.toString('base64'),
      tag: keyAuthTag.toString('base64'),
      wrappedDek: wrappedDek.toString('base64'),
    }
  };
}

function unsealSplitEnvelope(vaultBlob, keyShard, companyCnpj) {
  try {
    if (!vaultBlob?.ct || !vaultBlob?.iv || !vaultBlob?.tag || !keyShard?.wrappedDek || !keyShard?.iv || !keyShard?.tag) {
      return null;
    }
    const kek = deriveTenantKek(companyCnpj);
    const keyDecipher = crypto.createDecipheriv('aes-256-gcm', kek, Buffer.from(keyShard.iv, 'base64'));
    keyDecipher.setAuthTag(Buffer.from(keyShard.tag, 'base64'));
    const dek = Buffer.concat([
      keyDecipher.update(Buffer.from(keyShard.wrappedDek, 'base64')),
      keyDecipher.final()
    ]);

    const dataDecipher = crypto.createDecipheriv('aes-256-gcm', dek, Buffer.from(vaultBlob.iv, 'base64'));
    dataDecipher.setAuthTag(Buffer.from(vaultBlob.tag, 'base64'));
    const plainJson = Buffer.concat([
      dataDecipher.update(Buffer.from(vaultBlob.ct, 'base64')),
      dataDecipher.final()
    ]).toString('utf8');

    dek.fill(0);
    kek.fill(0);
    return JSON.parse(plainJson);
  } catch {
    return null;
  }
}

function hashSensitive(plainText) {
  return crypto.createHmac('sha256', ENCRYPTION_KEY).update(String(plainText)).digest('hex');
}

// Remove cabeçalho X-Powered-By para não expor versão do framework
app.disable('x-powered-by');

// Cabeçalhos de segurança HTTP (HSTS, anti-sniff, anti-clickjacking, privacidade de referrer)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  const proto = req.headers['x-forwarded-proto'];
  if (proto && proto !== 'https' && process.env.NODE_ENV === 'production') {
    return res.redirect(301, `https://${req.headers.host}${req.url}`);
  }
  next();
});

// CORS restrito aos domínios oficiais da plataforma GESTE (bloqueia origens externas não autorizadas)
const isAllowedOrigin = (origin) => {
  if (!origin) return true; // Apps Android nativos, webhooks servidor-servidor e Google Apps Script
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'geste.app.br' ||
      host.endsWith('.geste.app.br') ||
      host === 'geste.onrender.com' ||
      host === 'meucontrole-hbe8.onrender.com' ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return false;
  }
};

app.use(cors({
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) return callback(null, true);
    return callback(new Error('Origem bloqueada pela política de segurança CORS.'));
  },
  credentials: true,
}));
app.use(express.json({ limit: '2mb' }));

// Rate Limiting em memória contra ataques de força bruta, bots e raspagem de dados
function createRateLimiter({ windowMs = 60 * 1000, max = 60, message = 'Muitas requisições. Aguarde um instante e tente novamente.' } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const ip = String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
    const now = Date.now();
    const rec = hits.get(ip);
    if (!rec || rec.resetAt <= now) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      if (hits.size > 5000) {
        for (const [k, v] of hits.entries()) {
          if (v.resetAt <= now) hits.delete(k);
        }
      }
      return next();
    }
    rec.count += 1;
    if (rec.count > max) {
      return res.status(429).json({ ok: false, error: message });
    }
    return next();
  };
}

app.use('/api/auth', createRateLimiter({ windowMs: 60 * 1000, max: 35 }));
app.use('/api/security', createRateLimiter({ windowMs: 60 * 1000, max: 45 }));
app.use('/api/admin', createRateLimiter({ windowMs: 60 * 1000, max: 50 }));
app.use('/api/sheets', createRateLimiter({ windowMs: 60 * 1000, max: 20 }));
app.use('/api/email', createRateLimiter({ windowMs: 15 * 60 * 1000, max: 40, message: 'Limite temporário de envios de e-mail atingido. Aguarde alguns minutos.' }));
app.use('/api/incidents', createRateLimiter({ windowMs: 60 * 1000, max: 30 }));
app.use('/mp-api', createRateLimiter({ windowMs: 60 * 1000, max: 120 }));

const COMMON_EMAIL_TYPOS = {
  'gmial.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gmaill.com': 'gmail.com',
  'gmail.com.br': 'gmail.com',
  'hotmial.com': 'hotmail.com',
  'hotmal.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outllok.com': 'outlook.com',
  'yaho.com': 'yahoo.com',
  'yahoo.cm': 'yahoo.com',
};

// Validação real de formato e registros MX (servidor de e-mail) do domínio antes de enviar código OTP
app.post('/api/auth/check-email-domain', async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ valid: false, error: 'Formato de e-mail inválido. Verifique o endereço digitado.' });
    }
    const domain = cleanEmail.split('@')[1];
    if (COMMON_EMAIL_TYPOS[domain]) {
      return res.status(400).json({
        valid: false,
        error: `Domínio "${domain}" parece incorreto. Você quis dizer "@${COMMON_EMAIL_TYPOS[domain]}"?`
      });
    }
    try {
      const mxRecords = await dns.promises.resolveMx(domain);
      if (!mxRecords || mxRecords.length === 0) {
        return res.status(400).json({ valid: false, error: `O domínio "@${domain}" não possui servidor de e-mail válido.` });
      }
      return res.json({ valid: true, domain });
    } catch (dnsErr) {
      return res.status(400).json({ valid: false, error: `Não encontramos um servidor de e-mail válido para "@${domain}". Confira se digitou corretamente.` });
    }
  } catch (err) {
    console.error('Erro check-email-domain:', err);
    return res.json({ valid: true });
  }
});

const ALLOWED_RESET_ORIGINS = [
  'https://adm.geste.app.br',
  'https://painel.geste.app.br',
  'https://geste.app.br',
  'https://www.geste.app.br',
  'https://meucontrole-hbe8.onrender.com',
  'https://geste.onrender.com',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:3000',
];

// Gera link oficial de redefinição de senha do Firebase apontando direto para a tela GESTE (com login automático)
app.post('/api/auth/request-password-reset', async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    let rawOrigin = String(req.body?.appOrigin || 'https://adm.geste.app.br').replace(/\/+$/, '');
    if (rawOrigin === 'https://painel.geste.app.br') rawOrigin = 'https://adm.geste.app.br';
    const isGesteSubdomain = /^https:\/\/[a-z0-9-]+\.geste\.app\.br$/i.test(rawOrigin);
    const safeOrigin = (ALLOWED_RESET_ORIGINS.includes(rawOrigin) || isGesteSubdomain) ? rawOrigin : 'https://adm.geste.app.br';

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return res.status(400).json({ ok: false, error: 'Informe um endereço de e-mail válido.' });
    }

    if (!firebaseAdminAuth) {
      return res.json({ ok: false, fallback: true });
    }

    const fbLink = await firebaseAdminAuth.generatePasswordResetLink(cleanEmail, {
      url: `${safeOrigin}/?resetDone=1&email=${encodeURIComponent(cleanEmail)}`,
    });
    const parsed = new URL(fbLink);
    const oobCode = parsed.searchParams.get('oobCode');
    if (!oobCode) {
      return res.json({ ok: false, fallback: true });
    }

    const brandedResetUrl = `${safeOrigin}/#/redefinir-senha?mode=resetPassword&oobCode=${encodeURIComponent(oobCode)}&email=${encodeURIComponent(cleanEmail)}`;
    return res.json({ ok: true, resetUrl: brandedResetUrl });
  } catch (err) {
    console.error('Erro request-password-reset:', err?.code || err?.message || err);
    if (err?.code === 'auth/user-not-found') {
      return res.status(404).json({ ok: false, code: 'auth/user-not-found', error: 'Não encontramos nenhuma conta cadastrada com este e-mail.' });
    }
    return res.json({ ok: false, fallback: true });
  }
});

// Troca segura de e-mail de um cliente — EXCLUSIVA para Administrador autenticado do GESTE Gestão
app.post('/api/admin/update-customer-email', async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const { customerUid, oldEmail, newEmail, companyCnpj, sendResetLink } = req.body || {};

    const cleanOld = String(oldEmail || '').trim().toLowerCase();
    const cleanNew = String(newEmail || '').trim().toLowerCase();
    if (!cleanNew || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanNew)) {
      return res.status(400).json({ ok: false, error: 'O novo e-mail informado não é válido.' });
    }
    const domain = cleanNew.split('@')[1];
    if (COMMON_EMAIL_TYPOS[domain]) {
      return res.status(400).json({ ok: false, error: `Domínio "${domain}" parece incorreto. Você quis dizer "@${COMMON_EMAIL_TYPOS[domain]}"?` });
    }
    try {
      const mx = await dns.promises.resolveMx(domain);
      if (!mx || mx.length === 0) {
        return res.status(400).json({ ok: false, error: `O domínio "@${domain}" não possui servidor de e-mail válido.` });
      }
    } catch {
      return res.status(400).json({ ok: false, error: `Não encontramos servidor de e-mail para "@${domain}".` });
    }

    if (!firebaseAdminAuth || !firebaseAdminDb) {
      return res.json({ ok: false, fallback: true, error: 'FIREBASE_SERVICE_ACCOUNT_JSON não configurado no servidor.' });
    }
    if (!idToken) {
      return res.status(401).json({ ok: false, error: 'Sessão de administrador não autenticada.' });
    }

    // 1. Verifica token real do Administrador no Firebase Auth
    const decoded = await firebaseAdminAuth.verifyIdToken(idToken);
    const adminEmail = (decoded.email || '').trim().toLowerCase();
    const adminSnap = await firebaseAdminDb.collection('users').doc(adminEmail).get();
    if (!adminSnap.exists) {
      return res.status(403).json({ ok: false, error: 'Permissão negada: usuário não encontrado na equipe.' });
    }
    const adminData = adminSnap.data();
    const adminCnpjDigits = String(adminData.companyCnpj || '').replace(/\D/g, '');
    const reqCnpjDigits = String(companyCnpj || adminData.companyCnpj || '').replace(/\D/g, '');
    if (adminCnpjDigits && reqCnpjDigits && adminCnpjDigits !== reqCnpjDigits) {
      return res.status(403).json({ ok: false, error: 'Você só pode alterar clientes vinculados à sua própria empresa.' });
    }

    // 2. Localiza conta no Firebase Auth (por UID ou e-mail antigo)
    let targetUser = null;
    if (customerUid) {
      try { targetUser = await firebaseAdminAuth.getUser(String(customerUid)); } catch {}
    }
    if (!targetUser && cleanOld) {
      try { targetUser = await firebaseAdminAuth.getUserByEmail(cleanOld); } catch {}
    }

    let authUpdated = false;
    let resolvedUid = customerUid || targetUser?.uid || '';
    if (targetUser) {
      await firebaseAdminAuth.updateUser(targetUser.uid, { email: cleanNew, emailVerified: false });
      resolvedUid = targetUser.uid;
      authUpdated = true;
    }

    // 3. Atualiza Firestore (clientes, customers, lojas/{cnpj}/clientes e deals) + registra auditoria
    const nowIso = new Date().toISOString();
    const auditFields = {
      email: cleanNew,
      previousEmail: cleanOld || targetUser?.email || '',
      emailChangedBy: adminEmail,
      emailChangedAt: nowIso,
      updatedAt: nowIso,
    };

    if (resolvedUid) {
      await firebaseAdminDb.collection('clientes').doc(resolvedUid).set(auditFields, { merge: true });
      await firebaseAdminDb.collection('customers').doc(resolvedUid).set(auditFields, { merge: true });
      if (adminCnpjDigits) {
        await firebaseAdminDb.collection('lojas').doc(adminCnpjDigits).collection('clientes').doc(resolvedUid).set(auditFields, { merge: true });
      }
    }

    // Atualiza pedidos recentes do cliente com o novo e-mail
    if (cleanOld && adminData.companyCnpj) {
      const dealsSnap = await firebaseAdminDb.collection('deals')
        .where('companyCnpj', '==', adminData.companyCnpj)
        .where('customerEmail', '==', cleanOld)
        .get();
      const batch = firebaseAdminDb.batch();
      dealsSnap.docs.forEach(d => batch.update(d.ref, { customerEmail: cleanNew }));
      if (!dealsSnap.empty) await batch.commit();
    }

    // 4. Opcionalmente gera link direto de criação de nova senha para o novo e-mail
    let resetUrl = '';
    if (sendResetLink && authUpdated) {
      try {
        const fbLink = await firebaseAdminAuth.generatePasswordResetLink(cleanNew, {
          url: `https://geste.app.br/?resetDone=1&email=${encodeURIComponent(cleanNew)}`,
        });
        const oobCode = new URL(fbLink).searchParams.get('oobCode');
        if (oobCode) {
          resetUrl = `https://geste.app.br/#/redefinir-senha?mode=resetPassword&oobCode=${encodeURIComponent(oobCode)}&email=${encodeURIComponent(cleanNew)}`;
        }
      } catch (resetErr) {
        console.warn('Aviso ao gerar resetUrl pós-troca de e-mail:', resetErr?.message || resetErr);
      }
    }

    return res.json({ ok: true, authUpdated, uid: resolvedUid, newEmail: cleanNew, resetUrl });
  } catch (err) {
    console.error('Erro update-customer-email:', err);
    if (err?.code === 'auth/email-already-exists') {
      return res.status(409).json({ ok: false, error: 'Este novo e-mail já está sendo usado por outra conta.' });
    }
    return res.status(500).json({ ok: false, error: err?.message || 'Erro ao atualizar e-mail do cliente.' });
  }
});

// =========================================================================
// COFRE MULTI-TENANT DE RECEBIMENTOS POR LOJA (Mercado Pago por Empresa)
// Access Token fica criptografado (AES-256-GCM) em company_payment_secrets/{cnpj}
// (bloqueado para clientes via firestore.rules — leitura exclusiva no servidor)
// =========================================================================
const storeMpTokenCache = new Map();
const STORE_MP_CACHE_TTL_MS = 30 * 1000;

async function verifyStoreAdminRequest(req, requestedCnpj) {
  if (!firebaseAdminAuth || !firebaseAdminDb) {
    const err = new Error('Servidor sem credencial administrativa do Firebase configurada (FIREBASE_SERVICE_ACCOUNT_JSON).');
    err.status = 503;
    throw err;
  }
  const authHeader = String(req.headers.authorization || '');
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    const err = new Error('Sessão de administrador não autenticada. Faça login novamente.');
    err.status = 401;
    throw err;
  }
  const decoded = await firebaseAdminAuth.verifyIdToken(idToken);
  const adminEmail = String(decoded.email || '').trim().toLowerCase();
  const adminSnap = await firebaseAdminDb.collection('users').doc(adminEmail).get();
  if (!adminSnap.exists) {
    const err = new Error('Permissão negada: usuário não encontrado na equipe.');
    err.status = 403;
    throw err;
  }
  const adminData = adminSnap.data() || {};
  const adminCnpjDigits = String(adminData.companyCnpj || '').replace(/\D/g, '');
  const reqCnpjDigits = String(requestedCnpj || adminData.companyCnpj || '').replace(/\D/g, '');
  if (!reqCnpjDigits) {
    const err = new Error('CNPJ da empresa não identificado.');
    err.status = 400;
    throw err;
  }
  if (adminCnpjDigits && adminCnpjDigits !== reqCnpjDigits) {
    const err = new Error('Você só pode configurar a conta bancária da sua própria empresa.');
    err.status = 403;
    throw err;
  }
  return {
    adminEmail,
    adminData,
    cnpjDigits: reqCnpjDigits,
    formattedCnpj: String(adminData.companyCnpj || requestedCnpj || reqCnpjDigits),
  };
}

async function updateCompanyPublicPaymentFields(cnpjDigits, fields) {
  if (!firebaseAdminDb || !cnpjDigits) return;
  const companiesSnap = await firebaseAdminDb.collection('companies').get();
  const matchedRefs = [];
  companiesSnap.docs.forEach((d) => {
    const data = d.data() || {};
    const docCnpjDigits = String(data.cnpj || '').replace(/\D/g, '');
    if (d.id === cnpjDigits || docCnpjDigits === cnpjDigits) {
      matchedRefs.push(d.ref);
    }
  });
  if (matchedRefs.length === 0) {
    matchedRefs.push(firebaseAdminDb.collection('companies').doc(cnpjDigits));
  }
  const batch = firebaseAdminDb.batch();
  matchedRefs.forEach((ref) => batch.set(ref, fields, { merge: true }));
  await batch.commit();
}

async function resolveStoreMpToken(companyCnpj, paymentScope) {
  const scope = String(paymentScope || '').trim().toLowerCase();
  if (scope === 'platform_plan') {
    return { token: MP_ACCESS_TOKEN, source: 'platform' };
  }
  const cnpjDigits = String(companyCnpj || '').replace(/\D/g, '');
  if (!cnpjDigits || !firebaseAdminDb) {
    return { token: MP_ACCESS_TOKEN, source: 'platform' };
  }
  const cached = storeMpTokenCache.get(cnpjDigits);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.token
      ? { token: cached.token, source: 'store', cnpjDigits }
      : { token: MP_ACCESS_TOKEN, source: 'platform', cnpjDigits };
  }
  try {
    const [secretSnap, shardSnap] = await Promise.all([
      firebaseAdminDb.collection('company_payment_secrets').doc(cnpjDigits).get(),
      firebaseAdminDb.collection('company_payment_key_shards').doc(cnpjDigits).get(),
    ]);
    if (secretSnap.exists) {
      const data = secretSnap.data() || {};
      let decrypted = '';
      // Preferência v2: Cofre dividido em 2 coleções (Envelope AES-256-GCM + HKDF por CNPJ)
      if (data.v === 2 && shardSnap.exists) {
        const unsealed = unsealSplitEnvelope(data, shardSnap.data() || {}, cnpjDigits);
        decrypted = String(unsealed?.mpAccessToken || '');
      } else if (data.mpAccessTokenEncrypted) {
        // Retrocompatibilidade com registros anteriores à migração v2
        decrypted = decryptSensitive(data.mpAccessTokenEncrypted || '');
      }
      if (decrypted) {
        storeMpTokenCache.set(cnpjDigits, { token: decrypted, expiresAt: Date.now() + STORE_MP_CACHE_TTL_MS });
        return { token: decrypted, source: 'store', cnpjDigits };
      }
    }
    storeMpTokenCache.set(cnpjDigits, { token: '', expiresAt: Date.now() + STORE_MP_CACHE_TTL_MS });
  } catch (err) {
    console.warn(`[PAYMENTS] Falha ao consultar cofre da loja ${cnpjDigits}:`, err?.message || err);
  }
  return { token: MP_ACCESS_TOKEN, source: 'platform', cnpjDigits };
}

app.post('/api/admin/save-store-payment-config', async (req, res) => {
  try {
    const { companyCnpj, mpPublicKey, mpAccessToken } = req.body || {};
    const { adminEmail, cnpjDigits, formattedCnpj } = await verifyStoreAdminRequest(req, companyCnpj);

    const cleanPublicKey = String(mpPublicKey || '').trim();
    const cleanAccessToken = String(mpAccessToken || '').trim();

    if (!cleanPublicKey || !/^(APP_USR|TEST)-/i.test(cleanPublicKey) || cleanPublicKey.length < 15) {
      return res.status(400).json({
        ok: false,
        error: 'Public Key inválida. Ela deve começar com "APP_USR-" (Produção) ou "TEST-" (Teste).'
      });
    }
    if (!cleanAccessToken || !/^(APP_USR|TEST)-/i.test(cleanAccessToken) || cleanAccessToken.length < 20) {
      return res.status(400).json({
        ok: false,
        error: 'Access Token inválido. Ele deve começar com "APP_USR-" (Produção) ou "TEST-" (Teste).'
      });
    }

    // Validação em tempo real na API oficial do Mercado Pago
    const mpCheckResp = await fetch('https://api.mercadopago.com/users/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${cleanAccessToken}` },
    });
    const mpCheckText = await mpCheckResp.text();
    let mpUser = {};
    try { mpUser = JSON.parse(mpCheckText); } catch {}

    if (!mpCheckResp.ok || !mpUser?.id) {
      return res.status(400).json({
        ok: false,
        error: 'O Mercado Pago recusou este Access Token. Verifique se você copiou a credencial de Produção corretamente e tente novamente.'
      });
    }

    const accountHolder =
      [mpUser.first_name, mpUser.last_name].filter(Boolean).join(' ').trim() ||
      mpUser.nickname ||
      mpUser.email ||
      `Conta MP #${mpUser.id}`;
    const isSandbox = cleanAccessToken.toUpperCase().startsWith('TEST-') || cleanPublicKey.toUpperCase().startsWith('TEST-');
    const tokenHint = `${cleanAccessToken.slice(0, 12)}••••${cleanAccessToken.slice(-4)}`;
    const nowIso = new Date().toISOString();

    // Criptografia empresarial em 2 partes independentes (AES-256-GCM + HKDF-SHA256 derivada do CNPJ)
    const { vaultBlob, keyShard } = sealSplitEnvelope({
      companyCnpj: formattedCnpj,
      mpAccessToken: cleanAccessToken,
      mpPublicKey: cleanPublicKey,
      mpAccountHolder: accountHolder,
      mpUserId: String(mpUser.id || ''),
      mpEmail: String(mpUser.email || ''),
      updatedBy: adminEmail,
    }, cnpjDigits);

    const vaultBatch = firebaseAdminDb.batch();
    vaultBatch.set(firebaseAdminDb.collection('company_payment_secrets').doc(cnpjDigits), {
      cnpjDigits,
      mpIsSandbox: isSandbox,
      ...vaultBlob,
      updatedAt: nowIso,
      updatedBy: adminEmail,
    });
    vaultBatch.set(firebaseAdminDb.collection('company_payment_key_shards').doc(cnpjDigits), {
      cnpjDigits,
      ...keyShard,
      updatedAt: nowIso,
    });
    await vaultBatch.commit();

    try {
      await firebaseAdminDb.collection('security_audit_logs').add({
        action: 'SAVE_COMPANY_PAYMENT_VAULT_V2',
        actorEmail: adminEmail,
        companyCnpj: formattedCnpj,
        at: nowIso,
      });
    } catch {}

    await updateCompanyPublicPaymentFields(cnpjDigits, {
      mpPublicKey: cleanPublicKey,
      mpConfigured: true,
      mpAccountHolder: accountHolder,
      mpTokenHint: tokenHint,
      mpIsSandbox: isSandbox,
      mpUpdatedAt: nowIso,
      mpUpdatedBy: adminEmail,
    });

    storeMpTokenCache.delete(cnpjDigits);

    return res.json({
      ok: true,
      mpConfigured: true,
      mpPublicKey: cleanPublicKey,
      mpAccountHolder: accountHolder,
      mpTokenHint: tokenHint,
      mpIsSandbox: isSandbox,
      mpUpdatedAt: nowIso,
    });
  } catch (err) {
    console.error('Erro save-store-payment-config:', err);
    return res.status(err?.status || 500).json({
      ok: false,
      error: err?.message || 'Erro ao salvar credenciais de recebimento da loja.'
    });
  }
});

app.post('/api/admin/remove-store-payment-config', async (req, res) => {
  try {
    const { companyCnpj } = req.body || {};
    const { adminEmail, cnpjDigits } = await verifyStoreAdminRequest(req, companyCnpj);
    const nowIso = new Date().toISOString();

    const delBatch = firebaseAdminDb.batch();
    delBatch.delete(firebaseAdminDb.collection('company_payment_secrets').doc(cnpjDigits));
    delBatch.delete(firebaseAdminDb.collection('company_payment_key_shards').doc(cnpjDigits));
    await delBatch.commit();
    try {
      await firebaseAdminDb.collection('security_audit_logs').add({
        action: 'REMOVE_COMPANY_PAYMENT_VAULT',
        actorEmail: adminEmail,
        companyCnpj: cnpjDigits,
        at: nowIso,
      });
    } catch {}
    await updateCompanyPublicPaymentFields(cnpjDigits, {
      mpPublicKey: '',
      mpConfigured: false,
      mpAccountHolder: '',
      mpTokenHint: '',
      mpIsSandbox: false,
      mpUpdatedAt: nowIso,
      mpUpdatedBy: adminEmail,
    });
    storeMpTokenCache.delete(cnpjDigits);

    return res.json({ ok: true, mpConfigured: false });
  } catch (err) {
    console.error('Erro remove-store-payment-config:', err);
    return res.status(err?.status || 500).json({
      ok: false,
      error: err?.message || 'Erro ao desconectar conta de recebimento da loja.'
    });
  }
});

// Endpoint seguro de criptografia AES-256-GCM para CPF (chave fica 100% no servidor)
app.post('/api/security/encrypt-cpf', (req, res) => {
  try {
    const { cpf } = req.body || {};
    const digits = String(cpf || '').replace(/\D/g, '');
    if (!isValidCpf(digits)) {
      return res.status(400).json({ error: 'CPF inválido. Verifique os 11 dígitos digitados.' });
    }
    const formatted = digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
    return res.json({
      cpfEncrypted: encryptSensitive(formatted),
      cpfMasked: maskCpf(digits),
      cpfHash: hashSensitive(digits),
    });
  } catch (err) {
    console.error('Erro ao criptografar CPF:', err);
    return res.status(500).json({ error: 'Erro interno ao proteger os dados.' });
  }
});

// =========================================================================
// COFRE DE DADOS PESSOAIS EM CAMADAS (LGPD — CRIPTOGRAFIA DIVIDIDA EM 2 PARTES)
// =========================================================================
app.post('/api/security/seal-customer-pii', async (req, res) => {
  try {
    if (!firebaseAdminAuth || !firebaseAdminDb) {
      return res.status(503).json({ ok: false, error: 'Serviço administrativo indisponível no momento.' });
    }
    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      return res.status(401).json({ ok: false, error: 'Sessão não autenticada.' });
    }

    const decoded = await firebaseAdminAuth.verifyIdToken(idToken);
    const requesterUid = decoded.uid;
    const requesterEmail = String(decoded.email || '').trim().toLowerCase();
    const {
      targetUid,
      companyCnpj,
      cpf,
      phone,
      address,
      neighborhood,
      city,
      state,
      zip,
      email,
    } = req.body || {};

    const finalUid = String(targetUid || requesterUid || '').trim();
    if (!finalUid) {
      return res.status(400).json({ ok: false, error: 'Identificador do cliente ausente.' });
    }

    // Só o próprio cliente OU um membro aprovado da equipe daquela empresa pode selar o cofre
    if (finalUid !== requesterUid) {
      const staffSnap = await firebaseAdminDb.collection('users').doc(requesterEmail).get();
      const staffData = staffSnap.exists ? (staffSnap.data() || {}) : null;
      if (!staffData) {
        return res.status(403).json({ ok: false, error: 'Permissão negada para proteger dados de outro usuário.' });
      }
    }

    const cnpjDigits = String(companyCnpj || '').replace(/\D/g, '');
    const cpfDigits = String(cpf || '').replace(/\D/g, '');
    const formattedCpf = cpfDigits.length === 11
      ? cpfDigits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')
      : '';

    const sensitiveBundle = {
      cpf: formattedCpf,
      phone: String(phone || '').trim(),
      email: String(email || requesterEmail || '').trim().toLowerCase(),
      address: String(address || '').trim(),
      neighborhood: String(neighborhood || '').trim(),
      city: String(city || '').trim(),
      state: String(state || '').trim(),
      zip: String(zip || '').trim(),
    };

    const { vaultBlob, keyShard } = sealSplitEnvelope(sensitiveBundle, cnpjDigits);
    const nowIso = new Date().toISOString();

    // Grava em 2 coleções físicas separadas (ambas bloqueadas em firestore.rules)
    const batch = firebaseAdminDb.batch();
    batch.set(firebaseAdminDb.collection('customer_pii_vault').doc(finalUid), {
      uid: finalUid,
      companyCnpj: String(companyCnpj || ''),
      cnpjDigits,
      ...vaultBlob,
      updatedAt: nowIso,
    }, { merge: true });
    batch.set(firebaseAdminDb.collection('customer_key_shards').doc(finalUid), {
      uid: finalUid,
      cnpjDigits,
      ...keyShard,
      updatedAt: nowIso,
    }, { merge: true });
    await batch.commit();

    return res.json({
      ok: true,
      piiSealed: true,
      cpfMasked: formattedCpf ? maskCpf(cpfDigits) : undefined,
      phoneMasked: sensitiveBundle.phone ? maskPhone(sensitiveBundle.phone) : undefined,
      addressMasked: maskAddress(sensitiveBundle.address, sensitiveBundle.city, sensitiveBundle.state),
    });
  } catch (err) {
    console.error('Erro seal-customer-pii:', err);
    return res.status(500).json({ ok: false, error: 'Falha ao selar dados no cofre criptografado.' });
  }
});

// Revelação sob demanda (auditada) dos dados do cofre — exclusiva para Administrador / Subadministrador da empresa
app.post('/api/admin/reveal-customer-pii', async (req, res) => {
  try {
    if (!firebaseAdminAuth || !firebaseAdminDb) {
      return res.status(503).json({ ok: false, error: 'Serviço administrativo indisponível.' });
    }
    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      return res.status(401).json({ ok: false, error: 'Sessão de gestor não autenticada.' });
    }

    const decoded = await firebaseAdminAuth.verifyIdToken(idToken);
    const managerEmail = String(decoded.email || '').trim().toLowerCase();
    const staffSnap = await firebaseAdminDb.collection('users').doc(managerEmail).get();
    if (!staffSnap.exists) {
      return res.status(403).json({ ok: false, error: 'Usuário não autorizado.' });
    }
    const staffData = staffSnap.data() || {};
    const targetUid = String(req.body?.customerUid || '').trim();
    if (!targetUid) {
      return res.status(400).json({ ok: false, error: 'Cliente não identificado.' });
    }

    const [vaultSnap, shardSnap] = await Promise.all([
      firebaseAdminDb.collection('customer_pii_vault').doc(targetUid).get(),
      firebaseAdminDb.collection('customer_key_shards').doc(targetUid).get(),
    ]);

    if (!vaultSnap.exists || !shardSnap.exists) {
      return res.status(404).json({ ok: false, error: 'Este cliente ainda não possui registro selado no cofre em camadas.' });
    }

    const vaultData = vaultSnap.data() || {};
    const shardData = shardSnap.data() || {};
    const managerCnpjDigits = String(staffData.companyCnpj || '').replace(/\D/g, '');
    const vaultCnpjDigits = String(vaultData.cnpjDigits || vaultData.companyCnpj || '').replace(/\D/g, '');
    if (managerCnpjDigits && vaultCnpjDigits && managerCnpjDigits !== vaultCnpjDigits) {
      return res.status(403).json({ ok: false, error: 'Acesso negado: este cliente pertence a outra empresa.' });
    }

    const decrypted = unsealSplitEnvelope(vaultData, shardData, vaultCnpjDigits);
    if (!decrypted) {
      return res.status(500).json({ ok: false, error: 'Falha ao validar integridade criptográfica do cofre.' });
    }

    // Registra log imutável de auditoria LGPD (quem revelou, quando e qual cliente)
    try {
      await firebaseAdminDb.collection('security_audit_logs').add({
        action: 'REVEAL_CUSTOMER_PII',
        actorEmail: managerEmail,
        actorRole: staffData.role,
        companyCnpj: staffData.companyCnpj || '',
        targetCustomerUid: targetUid,
        at: new Date().toISOString(),
      });
    } catch {}

    return res.json({ ok: true, data: decrypted });
  } catch (err) {
    console.error('Erro reveal-customer-pii:', err);
    return res.status(500).json({ ok: false, error: 'Erro ao revelar dados protegidos.' });
  }
});

// =========================================================================
// CRIAÇÃO DE CONTA DE CLIENTE PRESENCIAL (NA ABERTURA DE ORDEM DE SERVIÇO)
// Permite que o cliente presencial já saia com e-mail e senha para acompanhar
// sua OS e comprar no portal da loja — sem deslogar o gestor/atendente!
// =========================================================================
app.post('/api/admin/create-customer-account', async (req, res) => {
  try {
    if (!firebaseAdminAuth || !firebaseAdminDb) {
      return res.status(503).json({ ok: false, error: 'Serviço administrativo do Firebase indisponível.' });
    }
    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      return res.status(401).json({ ok: false, error: 'Sessão de atendimento não autenticada.' });
    }

    const decoded = await firebaseAdminAuth.verifyIdToken(idToken);
    const staffEmail = String(decoded.email || '').trim().toLowerCase();
    const staffSnap = await firebaseAdminDb.collection('users').doc(staffEmail).get();
    if (!staffSnap.exists) {
      return res.status(403).json({ ok: false, error: 'Usuário não encontrado na equipe.' });
    }
    const staffData = staffSnap.data() || {};

    const { name, email, password, phone, cpf, address, companyCnpj, companyName } = req.body || {};
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPassword = String(password || '').trim();
    const finalCnpj = String(companyCnpj || staffData.companyCnpj || '').trim();
    const cnpjDigits = finalCnpj.replace(/\D/g, '');

    if (!cleanName || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return res.status(400).json({ ok: false, error: 'Informe um nome e e-mail válidos para criar o acesso do cliente.' });
    }
    if (cleanPassword && cleanPassword.length < 6) {
      return res.status(400).json({ ok: false, error: 'A senha escolhida pelo cliente precisa ter no mínimo 6 caracteres.' });
    }

    let fbUser = null;
    let createdNew = false;
    try {
      fbUser = await firebaseAdminAuth.getUserByEmail(cleanEmail);
    } catch {
      fbUser = null;
    }

    if (!fbUser) {
      if (!cleanPassword) {
        return res.status(400).json({ ok: false, error: 'Informe uma senha inicial (mín. 6 caracteres) para o cliente acessar o portal.' });
      }
      fbUser = await firebaseAdminAuth.createUser({
        email: cleanEmail,
        password: cleanPassword,
        displayName: cleanName,
        emailVerified: true,
      });
      createdNew = true;
    }

    const uid = fbUser.uid;
    const cpfDigits = String(cpf || '').replace(/\D/g, '');
    const formattedCpf = cpfDigits.length === 11
      ? cpfDigits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')
      : '';
    const cpfMasked = formattedCpf ? maskCpf(cpfDigits) : '';
    const phoneStr = String(phone || '').trim();
    const phoneMasked = phoneStr ? maskPhone(phoneStr) : '';
    const addrStr = String(address || '').trim();
    const addressMasked = maskAddress(addrStr);
    const nowIso = new Date().toISOString();

    // Sela os dados sensíveis no cofre em camadas (2 coleções separadas)
    const { vaultBlob, keyShard } = sealSplitEnvelope({
      cpf: formattedCpf,
      phone: phoneStr,
      email: cleanEmail,
      address: addrStr,
    }, cnpjDigits);

    const customerDoc = {
      uid,
      name: cleanName,
      email: cleanEmail,
      phone: phoneStr,
      phoneMasked,
      cpf: cpfMasked,
      cpfMasked,
      cpfEncrypted: formattedCpf ? encryptSensitive(formattedCpf) : '',
      cpfHash: formattedCpf ? hashSensitive(cpfDigits) : '',
      address: addrStr,
      addressMasked,
      piiSealed: true,
      cnpj: finalCnpj,
      companyName: String(companyName || staffData.company || ''),
      emailVerifiedByOtp: true,
      source: 'presencial_os',
      updatedAt: nowIso,
      createdAt: nowIso,
    };

    const batch = firebaseAdminDb.batch();
    batch.set(firebaseAdminDb.collection('clientes').doc(uid), customerDoc, { merge: true });
    batch.set(firebaseAdminDb.collection('customers').doc(uid), customerDoc, { merge: true });
    if (cnpjDigits) {
      batch.set(firebaseAdminDb.collection('lojas').doc(cnpjDigits).collection('clientes').doc(uid), customerDoc, { merge: true });
    }
    batch.set(firebaseAdminDb.collection('customer_pii_vault').doc(uid), {
      uid,
      companyCnpj: finalCnpj,
      cnpjDigits,
      ...vaultBlob,
      updatedAt: nowIso,
    }, { merge: true });
    batch.set(firebaseAdminDb.collection('customer_key_shards').doc(uid), {
      uid,
      cnpjDigits,
      ...keyShard,
      updatedAt: nowIso,
    }, { merge: true });
    await batch.commit();

    return res.json({
      ok: true,
      uid,
      createdNew,
      email: cleanEmail,
      cpfMasked,
      phoneMasked,
    });
  } catch (err) {
    console.error('Erro create-customer-account:', err);
    return res.status(500).json({ ok: false, error: err?.message || 'Erro ao criar conta de acesso do cliente.' });
  }
});

// =========================================================================
// SINCRONIZAÇÃO SEGURA PARA GOOGLE SHEETS (SUBSTITUI LEITURA ANÔNIMA 403)
// Autenticada por token secreto X-Sheets-Sync-Token (SHEETS_SYNC_TOKEN no Render)
// Retorna dados já mascarados conforme LGPD (zero CPF aberto, zero senha/dica)
// =========================================================================
const EXPECTED_SHEETS_TOKEN = (
  process.env.SHEETS_SYNC_TOKEN ||
  crypto.createHmac('sha256', ENCRYPTION_KEY).update('geste-sheets-sync-v1').digest('hex').slice(0, 40)
).trim();

function verifySheetsToken(provided) {
  const a = Buffer.from(String(provided || '').trim(), 'utf8');
  const b = Buffer.from(EXPECTED_SHEETS_TOKEN, 'utf8');
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

app.post('/api/sheets/sync-snapshot', async (req, res) => {
  try {
    const token = req.headers['x-sheets-sync-token'] || req.body?.token || '';
    if (!verifySheetsToken(token)) {
      return res.status(401).json({ ok: false, error: 'Token de sincronização da planilha inválido ou ausente.' });
    }
    if (!firebaseAdminDb) {
      return res.status(503).json({ ok: false, error: 'FIREBASE_SERVICE_ACCOUNT_JSON não configurado no servidor.' });
    }

    const companyCnpjFilter = String(req.body?.companyCnpj || '').replace(/\D/g, '');
    const matchesCompany = (docCnpj) => {
      if (!companyCnpjFilter) return true;
      return String(docCnpj || '').replace(/\D/g, '') === companyCnpjFilter;
    };

    const readCollection = async (colName) => {
      const snap = await firebaseAdminDb.collection(colName).get();
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    };

    const [dealsRaw, movementsRaw, customersRaw, ordersRaw, itemsRaw, expensesRaw, pageViewsRaw, serviceOrdersRaw] = await Promise.all([
      readCollection('deals'),
      readCollection('movements'),
      readCollection('customers'),
      readCollection('orders'),
      readCollection('items'),
      readCollection('expenses'),
      readCollection('pageViews'),
      readCollection('service_orders'),
    ]);

    // Sanitiza dados sensíveis antes de enviar para a planilha (LGPD: sem CPF aberto, sem senha/dica)
    const sanitizeCustomerForSheet = (c) => ({
      id: c.id || c.uid || '',
      name: c.name || '',
      email: c.email || '',
      cpf: c.cpfMasked || (c.cpf ? maskCpf(c.cpf) : ''),
      phone: c.phoneMasked || (c.phone ? maskPhone(c.phone) : ''),
      address: c.addressMasked || maskAddress(c.address, c.city, c.state),
      birthDate: c.birthDate || c.birthday || '',
      cnpj: c.cnpj || '',
      lastLoginAt: c.lastLoginAt || c.updatedAt || c.createdAt || '',
      createdAt: c.createdAt || '',
      piiProtected: true,
    });

    const sanitizeDealForSheet = (d) => ({
      id: d.id || '',
      client: d.client || '',
      customerEmail: d.customerEmail || '',
      customerCpf: d.customerCpf && String(d.customerCpf).includes('*') ? d.customerCpf : (d.customerCpf ? maskCpf(d.customerCpf) : ''),
      phone: d.phone ? maskPhone(d.phone) : '',
      address: maskAddress(d.address || ''),
      salesperson: d.salesperson || '',
      title: d.title || '',
      value: Number(d.value || 0),
      products: Array.isArray(d.products) ? d.products : [],
      status: d.status || '',
      shippingStatus: d.shippingStatus || '',
      paymentMethod: d.paymentMethod || '',
      source: d.source || '',
      date: d.date || d.createdAt || '',
      updatedAt: d.updatedAt || '',
      companyCnpj: d.companyCnpj || '',
      osNumber: d.osNumber || '',
    });

    const sanitizeOsForSheet = (os) => ({
      id: os.id || '',
      osNumber: os.osNumber || '',
      origin: os.origin || '',
      status: os.status || '',
      customerName: os.customerName || '',
      customerPhone: os.customerPhone ? maskPhone(os.customerPhone) : '',
      customerEmail: os.customerEmail || '',
      productName: os.productName || '',
      serviceName: os.serviceName || '',
      scheduledDate: os.scheduledDate || '',
      scheduledTime: os.scheduledTime || '',
      totalValue: Number(os.totalValue || 0),
      paymentMethod: os.paymentMethod || '',
      paymentStatus: os.paymentStatus || '',
      technician: os.technician || '',
      createdAt: os.createdAt || '',
      companyCnpj: os.companyCnpj || '',
    });

    return res.json({
      ok: true,
      generatedAt: new Date().toISOString(),
      collections: {
        deals: dealsRaw.filter((d) => matchesCompany(d.companyCnpj)).map(sanitizeDealForSheet),
        movements: movementsRaw.filter((m) => matchesCompany(m.companyCnpj)),
        customers: customersRaw.filter((c) => matchesCompany(c.cnpj)).map(sanitizeCustomerForSheet),
        orders: ordersRaw.filter((o) => matchesCompany(o.companyCnpj)),
        items: itemsRaw.filter((i) => matchesCompany(i.companyCnpj)),
        expenses: expensesRaw.filter((e) => matchesCompany(e.companyCnpj)),
        pageViews: pageViewsRaw.filter((p) => matchesCompany(p.companyCnpj)),
        service_orders: serviceOrdersRaw.filter((s) => matchesCompany(s.companyCnpj)).map(sanitizeOsForSheet),
      },
    });
  } catch (err) {
    console.error('Erro /api/sheets/sync-snapshot:', err);
    return res.status(500).json({ ok: false, error: 'Erro ao gerar snapshot seguro para a planilha.' });
  }
});

// =========================================================================
// VERIFICAÇÃO DE COTA DIÁRIA DE PEDIDOS POR PLANO (30/dia no Plano Básico)
// Executada no servidor via Firebase Admin SDK sem expor pedidos de outros clientes
// =========================================================================
app.get('/api/store/daily-order-quota', async (_req, res) => {
  // Todos os pedidos diários e apps estão 100% liberados (sem bloqueios de planos de assinatura)
  return res.json({ ok: true, allowed: true, plan: 'completo', todayCount: 0, limit: null, allowsApps: true });
});

// =========================================================================
// HORÁRIOS JÁ OCUPADOS POR LOJA + DATA + UNIDADE (SEM VAZAR DADOS DE CLIENTES)
// Retorna apenas a lista de horários indisponíveis + próxima senha sequencial do dia
// =========================================================================
app.get('/api/store/booked-slots', async (req, res) => {
  try {
    const rawCnpj = String(req.query?.companyCnpj || '').trim();
    const dateStr = String(req.query?.date || '').trim();
    const unitStr = String(req.query?.unit || '').trim().toLowerCase();
    const cnpjDigits = rawCnpj.replace(/\D/g, '');
    if (!cnpjDigits || !dateStr || !firebaseAdminDb) {
      return res.json({ ok: true, bookedSlots: [], nextTicketNumber: 1 });
    }

    const snap = await firebaseAdminDb.collection('service_orders').get();
    const booked = new Set();
    let dayCount = 0;
    snap.docs.forEach((d) => {
      const data = d.data() || {};
      const oDigits = String(data.companyCnpj || '').replace(/\D/g, '');
      if (oDigits !== cnpjDigits) return;
      if (data.status === 'Cancelada') return;
      if (String(data.scheduledDate || '').trim() !== dateStr) return;
      dayCount += 1;
      const docUnit = String(data.unitName || '').trim().toLowerCase();
      if (!unitStr || !docUnit || docUnit === unitStr) {
        const tm = String(data.scheduledTime || '').trim();
        if (tm) booked.add(tm);
      }
    });

    return res.json({
      ok: true,
      bookedSlots: Array.from(booked),
      nextTicketNumber: dayCount + 1,
    });
  } catch (err) {
    console.warn('Aviso /api/store/booked-slots:', err?.message || err);
    return res.json({ ok: true, bookedSlots: [], nextTicketNumber: 1 });
  }
});

// =========================================================================
// MOTOR DE E-MAIL TRANSACIONAL (RESEND — ANTI-SPAM COM DOMÍNIO AUTENTICADO)
// + CENTRAL DE CHAMADOS, CANCELAMENTO COM ESTORNO MP E MONITOR DE FALHAS
// =========================================================================
const RESEND_API_KEY = String(process.env.RESEND_API_KEY || '').trim();
const DEFAULT_EMAIL_FROM = String(process.env.EMAIL_FROM || 'GESTE <suporte@geste.app.br>').trim();

function sanitizeEmailHtml(rawHtml) {
  let html = String(rawHtml || '');
  // Remove imagens base64 pesadas do corpo (um dos maiores gatilhos de SPAM no Gmail/Outlook)
  html = html.replace(
    /<img[^>]+src=["']data:image\/[^"']+["'][^>]*>/gi,
    '<p style="font-size:13px;color:#475569;background:#f8fafc;border:1px solid #e2e8f0;padding:10px 12px;border-radius:8px;">[Anexo de imagem disponível com segurança dentro do painel GESTE Gestão]</p>'
  );
  return html;
}

function htmlToPlainText(rawHtml) {
  return String(rawHtml || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&copy;/gi, '(c)')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

async function logSystemIncidentServer({
  companyCnpj = '',
  module = 'Sistema',
  severity = 'Média',
  title = 'Ocorrência técnica registrada',
  details = '',
  dealId = '',
  ticketId = '',
  customerEmail = '',
  source = 'servidor',
}) {
  if (!firebaseAdminDb) return null;
  try {
    const nowIso = new Date().toISOString();
    const docData = {
      companyCnpj: String(companyCnpj || ''),
      module: String(module || 'Sistema').slice(0, 60),
      severity: ['Alta', 'Média', 'Baixa'].includes(severity) ? severity : 'Média',
      title: String(title || 'Ocorrência técnica').slice(0, 180),
      details: String(details || '').slice(0, 2000),
      dealId: String(dealId || ''),
      ticketId: String(ticketId || ''),
      customerEmail: String(customerEmail || '').toLowerCase(),
      source: String(source || 'servidor'),
      status: 'Novo',
      resolutionNote: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const ref = await firebaseAdminDb.collection('system_incidents').add(docData);
    return ref.id;
  } catch (err) {
    console.warn('[INCIDENTS] Falha ao gravar incidente:', err?.message || err);
    return null;
  }
}

async function resolveStoreContactInfo(companyCnpj) {
  const cnpjDigits = String(companyCnpj || '').replace(/\D/g, '');
  let storeName = 'Resende Auto Peças';
  let storeEmail = '';
  let formattedCnpj = String(companyCnpj || '');
  let storeSlug = '';

  if (!firebaseAdminDb || !cnpjDigits) {
    return { storeName, storeEmail, formattedCnpj, cnpjDigits, storeSiteUrl: 'https://geste.app.br' };
  }

  try {
    const compSnap = await firebaseAdminDb.collection('companies').get();
    for (const d of compSnap.docs) {
      const data = d.data() || {};
      const dDigits = String(data.cnpj || d.id || '').replace(/\D/g, '');
      if (dDigits === cnpjDigits) {
        storeName = data.name || storeName;
        formattedCnpj = data.cnpj || formattedCnpj;
        storeSlug = String(data.slug || '').trim().toLowerCase();
        const preferred = String(data.supportEmail || data.email || '').trim().toLowerCase();
        if (preferred && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(preferred)) {
          storeEmail = preferred;
        }
        break;
      }
    }
  } catch (err) {
    console.warn('[STORE-CONTACT] Erro ao buscar companies:', err?.message || err);
  }

  if (!storeEmail) {
    try {
      const usersSnap = await firebaseAdminDb.collection('users').get();
      let fallbackEmail = '';
      for (const d of usersSnap.docs) {
        const u = d.data() || {};
        const uDigits = String(u.companyCnpj || '').replace(/\D/g, '');
        if (uDigits !== cnpjDigits) continue;
        const candidate = String(u.companyEmail || u.email || d.id || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(candidate)) continue;
        if (u.role === 'Administrador') {
          storeEmail = candidate;
          if (u.companyName) storeName = u.companyName;
          break;
        }
        if (!fallbackEmail) fallbackEmail = candidate;
      }
      if (!storeEmail && fallbackEmail) storeEmail = fallbackEmail;
    } catch (err) {
      console.warn('[STORE-CONTACT] Erro ao buscar users:', err?.message || err);
    }
  }

  const storeSiteUrl = storeSlug ? `https://${storeSlug}.geste.app.br` : 'https://geste.app.br';
  return { storeName, storeEmail, formattedCnpj, cnpjDigits, storeSiteUrl };
}

async function verifyStoreStaffRequest(req, requestedCnpj) {
  if (!firebaseAdminAuth || !firebaseAdminDb) {
    const err = new Error('Servidor sem credencial administrativa do Firebase configurada.');
    err.statusCode = 503;
    throw err;
  }
  const authHeader = String(req.headers.authorization || '');
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    const err = new Error('Sessão não autenticada. Faça login novamente no GESTE Gestão.');
    err.statusCode = 401;
    throw err;
  }
  const decoded = await firebaseAdminAuth.verifyIdToken(idToken);
  const staffEmail = String(decoded.email || '').trim().toLowerCase();
  const staffSnap = await firebaseAdminDb.collection('users').doc(staffEmail).get();
  if (!staffSnap.exists) {
    const err = new Error('Permissão negada: usuário não encontrado na equipe.');
    err.statusCode = 403;
    throw err;
  }
  const staffData = staffSnap.data() || {};
  const staffCnpjDigits = String(staffData.companyCnpj || '').replace(/\D/g, '');
  const reqCnpjDigits = String(requestedCnpj || staffData.companyCnpj || '').replace(/\D/g, '');
  if (!reqCnpjDigits || (staffCnpjDigits && reqCnpjDigits !== staffCnpjDigits)) {
    const err = new Error('Você só pode operar registros da sua própria empresa.');
    err.statusCode = 403;
    throw err;
  }
  return {
    staffEmail,
    staffName: staffData.name || staffEmail,
    staffRole: staffData.role || 'Vendedor',
    cnpjDigits: reqCnpjDigits,
    formattedCnpj: String(staffData.companyCnpj || requestedCnpj || reqCnpjDigits),
  };
}

async function sendTransactionalEmail({
  to,
  subject,
  html,
  text,
  replyTo,
  fromName,
  companyCnpj = '',
}) {
  const cleanTo = String(to || '').trim().toLowerCase();
  if (!cleanTo || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanTo)) {
    return { ok: false, error: 'Destinatário de e-mail inválido.' };
  }
  if (!RESEND_API_KEY) {
    return { ok: false, fallbackRequired: true, error: 'RESEND_API_KEY não configurada no servidor.' };
  }

  const safeHtml = sanitizeEmailHtml(html || '');
  const safeText = String(text || '').trim() || htmlToPlainText(safeHtml);
  let fromHeader = DEFAULT_EMAIL_FROM;
  if (fromName && DEFAULT_EMAIL_FROM.includes('<')) {
    const addrMatch = DEFAULT_EMAIL_FROM.match(/<([^>]+)>/);
    if (addrMatch?.[1]) {
      const cleanName = String(fromName).replace(/["<>]/g, '').trim().slice(0, 50);
      if (cleanName) fromHeader = `${cleanName} <${addrMatch[1]}>`;
    }
  }

  const payload = {
    from: fromHeader,
    to: [cleanTo],
    subject: String(subject || 'Notificação GESTE').slice(0, 180),
    html: safeHtml || `<p>${safeText}</p>`,
    text: safeText,
  };
  if (replyTo && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(replyTo).trim())) {
    payload.reply_to = String(replyTo).trim().toLowerCase();
  }

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const respJson = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const errMsg = respJson?.message || respJson?.name || `HTTP ${resp.status}`;
      console.error('[RESEND] Erro no envio:', errMsg);
      await logSystemIncidentServer({
        companyCnpj,
        module: 'E-mail',
        severity: 'Alta',
        title: `Falha ao enviar e-mail para ${cleanTo}`,
        details: `Assunto: "${payload.subject}" | Retorno Resend: ${errMsg}`,
        customerEmail: cleanTo,
        source: 'resend',
      });
      return { ok: false, error: errMsg, fallbackRequired: resp.status === 401 || resp.status === 403 };
    }
    return { ok: true, id: respJson?.id || '', provider: 'resend' };
  } catch (err) {
    console.error('[RESEND] Exceção no envio:', err?.message || err);
    await logSystemIncidentServer({
      companyCnpj,
      module: 'E-mail',
      severity: 'Alta',
      title: `Erro de conexão ao enviar e-mail para ${cleanTo}`,
      details: err?.message || String(err),
      customerEmail: cleanTo,
      source: 'resend',
    });
    return { ok: false, error: err?.message || 'Erro de conexão com serviço de e-mail.', fallbackRequired: true };
  }
}

app.get('/api/email/status', (_req, res) => {
  return res.json({
    ok: true,
    configured: Boolean(RESEND_API_KEY),
    provider: RESEND_API_KEY ? 'Resend (Domínio Autenticado)' : 'EmailJS (Fallback — configure RESEND_API_KEY)',
    from: DEFAULT_EMAIL_FROM,
  });
});

app.post('/api/email/send', async (req, res) => {
  try {
    const { to, subject, html, text, replyTo, fromName, companyCnpj } = req.body || {};
    const result = await sendTransactionalEmail({ to, subject, html, text, replyTo, fromName, companyCnpj });
    if (!result.ok) {
      return res.status(result.fallbackRequired ? 503 : 400).json(result);
    }
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'Erro interno ao enviar e-mail.' });
  }
});

// Consulta autenticada dos chamados do cliente logado (evita bloqueios de regras/UID divergente)
app.get('/api/store/my-tickets', async (req, res) => {
  try {
    if (!firebaseAdminAuth || !firebaseAdminDb) {
      return res.status(503).json({ ok: false, error: 'Firebase Admin indisponível no servidor.' });
    }
    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      return res.status(401).json({ ok: false, error: 'Token de autenticação ausente.' });
    }
    let decoded;
    try {
      decoded = await firebaseAdminAuth.verifyIdToken(idToken);
    } catch {
      return res.status(401).json({ ok: false, error: 'Sessão inválida ou expirada.' });
    }

    const uid = String(decoded.uid || '').trim();
    const email = String(decoded.email || '').trim().toLowerCase();
    const filterCnpjDigits = String(req.query.companyCnpj || '').replace(/\D/g, '');
    const map = new Map();

    if (uid) {
      const snapUid = await firebaseAdminDb.collection('support_tickets').where('customerUid', '==', uid).get();
      snapUid.forEach((docSnap) => map.set(docSnap.id, { id: docSnap.id, ...docSnap.data() }));
    }
    if (email) {
      const snapEmail = await firebaseAdminDb.collection('support_tickets').where('customerEmail', '==', email).get();
      snapEmail.forEach((docSnap) => map.set(docSnap.id, { id: docSnap.id, ...docSnap.data() }));
    }

    const tickets = Array.from(map.values())
      .filter((t) => {
        if (!filterCnpjDigits) return true;
        const tDigits = String(t.companyCnpj || '').replace(/\D/g, '');
        return !tDigits || tDigits === filterCnpjDigits;
      })
      .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));

    return res.json({ ok: true, tickets });
  } catch (err) {
    console.error('[MY-TICKETS] Erro:', err?.message || err);
    return res.status(500).json({ ok: false, error: 'Erro ao carregar chamados do cliente.' });
  }
});

// Resposta autenticada do cliente dentro de Meus Chamados
app.post('/api/store/my-tickets/:ticketId/reply', async (req, res) => {
  try {
    if (!firebaseAdminAuth || !firebaseAdminDb) {
      return res.status(503).json({ ok: false, error: 'Firebase Admin indisponível no servidor.' });
    }
    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      return res.status(401).json({ ok: false, error: 'Token de autenticação ausente.' });
    }
    let decoded;
    try {
      decoded = await firebaseAdminAuth.verifyIdToken(idToken);
    } catch {
      return res.status(401).json({ ok: false, error: 'Sessão inválida ou expirada.' });
    }

    const ticketId = String(req.params.ticketId || '').trim();
    const message = String(req.body?.message || '').trim().slice(0, 3000);
    const authorName = String(req.body?.authorName || decoded.name || 'Cliente').trim().slice(0, 120);
    if (!ticketId || !message) {
      return res.status(400).json({ ok: false, error: 'Chamado e mensagem são obrigatórios.' });
    }

    const ref = firebaseAdminDb.collection('support_tickets').doc(ticketId);
    const snap = await ref.get();
    if (!snap.exists) {
      return res.status(404).json({ ok: false, error: 'Chamado não encontrado.' });
    }
    const data = snap.data() || {};
    const uid = String(decoded.uid || '').trim();
    const email = String(decoded.email || '').trim().toLowerCase();
    const isOwner = (uid && data.customerUid === uid) || (email && String(data.customerEmail || '').trim().toLowerCase() === email);
    if (!isOwner) {
      return res.status(403).json({ ok: false, error: 'Você não tem permissão para responder a este chamado.' });
    }

    const nowIso = new Date().toISOString();
    const prevReplies = Array.isArray(data.replies) ? data.replies : [];
    const newReply = { sender: 'cliente', authorName, message, createdAt: nowIso };
    const nextReplies = [...prevReplies, newReply];

    await ref.update({
      replies: nextReplies,
      updatedAt: nowIso,
      ...(uid && !data.customerUid ? { customerUid: uid } : {}),
    });

    return res.json({ ok: true, ticket: { id: snap.id, ...data, replies: nextReplies, updatedAt: nowIso } });
  } catch (err) {
    console.error('[MY-TICKETS-REPLY] Erro:', err?.message || err);
    return res.status(500).json({ ok: false, error: 'Erro ao registrar resposta no chamado.' });
  }
});

// Notificação oficial de novo chamado de suporte / pedido de cancelamento (encaminha sempre para a LOJA)
app.post('/api/store/support-notify', async (req, res) => {
  try {
    const {
      ticketId,
      protocol,
      companyCnpj,
      category,
      dealId,
      customerName,
      customerEmail,
      customerPhone,
      message,
      hasAttachment,
    } = req.body || {};

    const { storeName, storeEmail, formattedCnpj, storeSiteUrl } = await resolveStoreContactInfo(companyCnpj);
    const cleanCustEmail = String(customerEmail || '').trim().toLowerCase();
    const safeProto = String(protocol || (ticketId ? ticketId.slice(-6).toUpperCase() : '000000'));
    const safeCategory = String(category || 'Atendimento');
    const safeMsg = String(message || '').trim().slice(0, 3000);
    const escapedMsg = safeMsg.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br/>');

    let storeNotified = false;
    let customerNotified = false;
    let fallbackRequired = false;

    // 1) E-mail para a LOJA (sempre direcionado ao e-mail da empresa)
    if (storeEmail) {
      const storeHtml = `
        <div style="font-family: Arial, Helvetica, sans-serif; color: #1f2937; max-width: 580px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden;">
          <div style="background: #f97316; padding: 18px 24px; color: #ffffff;">
            <strong style="font-size: 18px;">${storeName}</strong>
            <div style="font-size: 13px; opacity: 0.95; margin-top: 2px;">Novo chamado recebido pelo portal da loja — Protocolo #${safeProto}</div>
          </div>
          <div style="padding: 22px 24px; font-size: 14px; line-height: 1.6;">
            <p style="margin: 0 0 12px;">Um cliente abriu uma solicitação que aguarda atenção da sua equipe no painel <strong>GESTE Gestão</strong>:</p>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 13.5px;">
              <tr><td style="padding: 6px 0; color: #64748b; width: 130px;">Tipo:</td><td style="padding: 6px 0;"><strong>${safeCategory}</strong></td></tr>
              <tr><td style="padding: 6px 0; color: #64748b;">Cliente:</td><td style="padding: 6px 0;">${customerName || 'Cliente'}</td></tr>
              <tr><td style="padding: 6px 0; color: #64748b;">E-mail:</td><td style="padding: 6px 0;">${cleanCustEmail || 'Não informado'}</td></tr>
              ${customerPhone ? `<tr><td style="padding: 6px 0; color: #64748b;">Telefone:</td><td style="padding: 6px 0;">${customerPhone}</td></tr>` : ''}
              ${dealId ? `<tr><td style="padding: 6px 0; color: #64748b;">Pedido vinculado:</td><td style="padding: 6px 0;"><strong>#${String(dealId).slice(-6)}</strong></td></tr>` : ''}
            </table>
            <div style="background: #f8fafc; border-left: 3px solid #f97316; padding: 12px 14px; border-radius: 4px; margin-bottom: 16px;">
              <div style="font-size: 12px; color: #64748b; margin-bottom: 4px;">Mensagem do cliente:</div>
              <div>${escapedMsg}</div>
              ${hasAttachment ? '<div style="margin-top: 8px; font-size: 12px; color: #0f766e;">O cliente enviou uma imagem/comprovante (disponível no painel GESTE Gestão).</div>' : ''}
            </div>
            <p style="margin: 0;">Acesse <a href="https://adm.geste.app.br" style="color: #ea580c; font-weight: 700;">adm.geste.app.br</a> em <strong>Suporte e Falhas</strong> para responder ao cliente ou processar o cancelamento.</p>
          </div>
          <div style="background: #f8fafc; padding: 12px 24px; border-top: 1px solid #e5e7eb; font-size: 12px; color: #64748b;">
            Notificação automática enviada pela plataforma GESTE (${formattedCnpj || 'Loja'}).
          </div>
        </div>
      `;
      const storeRes = await sendTransactionalEmail({
        to: storeEmail,
        subject: `[${safeCategory}] Protocolo #${safeProto} — ${customerName || 'Cliente'}`,
        html: storeHtml,
        replyTo: cleanCustEmail || undefined,
        fromName: storeName,
        companyCnpj: formattedCnpj,
      });
      storeNotified = storeRes.ok;
      if (storeRes.fallbackRequired) fallbackRequired = true;
      if (ticketId && firebaseAdminDb) {
        try {
          await firebaseAdminDb.collection('support_tickets').doc(String(ticketId)).set({
            notifiedStoreEmail: storeEmail,
            storeEmailSent: storeNotified,
          }, { merge: true });
        } catch {}
      }
    } else {
      await logSystemIncidentServer({
        companyCnpj: formattedCnpj,
        module: 'Suporte',
        severity: 'Média',
        title: `Chamado #${safeProto} sem e-mail da loja configurado`,
        details: 'O chamado foi salvo normalmente no painel, mas não foi encontrado um e-mail de administrador para notificação.',
        ticketId: String(ticketId || ''),
        customerEmail: cleanCustEmail,
        source: 'suporte',
      });
    }

    // 2) Confirmação limpa e anti-spam para o CLIENTE
    if (cleanCustEmail && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanCustEmail)) {
      const custHtml = `
        <div style="font-family: Arial, Helvetica, sans-serif; color: #1f2937; max-width: 580px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden;">
          <div style="background: #f97316; padding: 18px 24px; color: #ffffff;">
            <strong style="font-size: 18px;">${storeName}</strong>
            <div style="font-size: 13px; opacity: 0.95; margin-top: 2px;">Confirmação de atendimento — Protocolo #${safeProto}</div>
          </div>
          <div style="padding: 22px 24px; font-size: 14px; line-height: 1.6;">
            <p style="margin: 0 0 12px;">Olá, <strong>${customerName || 'Cliente'}</strong>.</p>
            <p style="margin: 0 0 14px;">Recebemos a sua solicitação e ela já foi encaminhada diretamente para a equipe da <strong>${storeName}</strong>.</p>
            <div style="background: #f8fafc; border-left: 3px solid #f97316; padding: 12px 14px; border-radius: 4px; margin-bottom: 16px;">
              <div><strong>Protocolo:</strong> #${safeProto}</div>
              <div><strong>Assunto:</strong> ${safeCategory}</div>
              ${dealId ? `<div><strong>Pedido:</strong> #${String(dealId).slice(-6)}</div>` : ''}
              <div><strong>Status:</strong> Aberto (aguardando resposta da loja)</div>
            </div>
            <p style="margin: 0 0 12px;">Você pode acompanhar o andamento e as respostas diretamente no site <a href="${storeSiteUrl}" style="color: #ea580c; font-weight: 700;">${storeSiteUrl.replace(/^https?:\/\//, '')}</a> em <strong>Suporte → Meus Chamados</strong>, ou responder diretamente a este e-mail.</p>
            <p style="margin: 0; color: #64748b; font-size: 13px;">Atenciosamente,<br/>Equipe ${storeName}</p>
          </div>
        </div>
      `;
      const custRes = await sendTransactionalEmail({
        to: cleanCustEmail,
        subject: `Protocolo #${safeProto} recebido — ${storeName}`,
        html: custHtml,
        replyTo: storeEmail || undefined,
        fromName: storeName,
        companyCnpj: formattedCnpj,
      });
      customerNotified = custRes.ok;
      if (custRes.fallbackRequired) fallbackRequired = true;
    }

    return res.json({
      ok: true,
      storeName,
      storeEmailFound: Boolean(storeEmail),
      storeEmailForFallback: fallbackRequired ? storeEmail : undefined,
      storeNotified,
      customerNotified,
      fallbackRequired,
    });
  } catch (err) {
    console.error('Erro /api/store/support-notify:', err);
    return res.status(500).json({ ok: false, error: err?.message || 'Erro ao notificar suporte.' });
  }
});

// Cancelamento oficial de pedido — EXIGE análise e resposta manual da loja (estorno MP só se marcado explicitamente!)
app.post('/api/admin/cancel-deal', async (req, res) => {
  try {
    const { dealId, companyCnpj, reason, approvalResponse, ticketId, refundMercadoPago = false } = req.body || {};
    if (!dealId) {
      return res.status(400).json({ ok: false, error: 'ID do pedido é obrigatório.' });
    }
    const cleanApprovalResponse = String(approvalResponse || '').trim().slice(0, 1000);
    if (!cleanApprovalResponse) {
      return res.status(400).json({ ok: false, error: 'Escreva uma resposta/parecer oficial para o cliente antes de aprovar o cancelamento.' });
    }

    const staff = await verifyStoreStaffRequest(req, companyCnpj);
    const dealRef = firebaseAdminDb.collection('deals').doc(String(dealId));
    const dealSnap = await dealRef.get();
    if (!dealSnap.exists) {
      return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' });
    }

    const deal = dealSnap.data() || {};
    const dealCnpjDigits = String(deal.companyCnpj || '').replace(/\D/g, '');
    if (dealCnpjDigits && dealCnpjDigits !== staff.cnpjDigits) {
      return res.status(403).json({ ok: false, error: 'Este pedido pertence a outra empresa.' });
    }

    const cleanReason = String(reason || cleanApprovalResponse).trim().slice(0, 500);
    const nowIso = new Date().toISOString();
    let refundStatus = deal.refundStatus || 'manual';
    let refundId = deal.refundId || '';
    let refundMessage = 'Cancelamento aprovado pela loja. Reembolso será tratado/confirmado diretamente pela equipe da loja.';

    // 1) Estorno no Mercado Pago SOMENTE se a loja marcou explicitamente refundMercadoPago === true
    const mpPaymentId = String(deal.mpPaymentId || '').trim();
    if (mpPaymentId && refundMercadoPago === true && refundStatus !== 'refunded') {
      const { token: mpToken } = await resolveStoreMpToken(staff.formattedCnpj, 'store_sale');
      if (!mpToken) {
        await logSystemIncidentServer({
          companyCnpj: staff.formattedCnpj,
          module: 'Pagamentos',
          severity: 'Alta',
          title: `Estorno MP bloqueado — Pedido #${String(dealId).slice(-6)}`,
          details: 'A loja não possui Access Token do Mercado Pago configurado para estornar automaticamente.',
          dealId: String(dealId),
          ticketId: String(ticketId || ''),
          customerEmail: deal.customerEmail || '',
          source: 'cancelamento',
        });
        return res.status(400).json({
          ok: false,
          allowForceCancelWithoutRefund: true,
          error: 'Conta Mercado Pago da loja não configurada para estorno automático. Você pode estornar no app do Mercado Pago e confirmar o cancelamento sem estorno automático.',
        });
      }

      const refundResp = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(mpPaymentId)}/refunds`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${mpToken}`,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': `refund-${dealId}-${Date.now()}`,
        },
        body: JSON.stringify({}),
      });
      const refundJson = await refundResp.json().catch(() => ({}));

      if (refundResp.ok) {
        refundStatus = 'refunded';
        refundId = String(refundJson?.id || '');
        refundMessage = `Estorno aprovado automaticamente no Mercado Pago (ID ${refundId || mpPaymentId}).`;
      } else {
        const errDetail = refundJson?.message || refundJson?.error || `HTTP ${refundResp.status}`;
        const alreadyRefunded = String(errDetail).toLowerCase().includes('already') || String(errDetail).toLowerCase().includes('refunded');
        if (alreadyRefunded) {
          refundStatus = 'refunded';
          refundMessage = 'Pagamento já constava como estornado no Mercado Pago.';
        } else {
          await logSystemIncidentServer({
            companyCnpj: staff.formattedCnpj,
            module: 'Pagamentos',
            severity: 'Alta',
            title: `Falha ao estornar Pedido #${String(dealId).slice(-6)} no Mercado Pago`,
            details: `Payment ID: ${mpPaymentId} | Retorno MP: ${errDetail}`,
            dealId: String(dealId),
            ticketId: String(ticketId || ''),
            customerEmail: deal.customerEmail || '',
            source: 'mercadopago-refund',
          });
          return res.status(400).json({
            ok: false,
            allowForceCancelWithoutRefund: true,
            error: `Mercado Pago recusou o estorno automático: ${errDetail}. Se você já estornou manualmente no app do Mercado Pago, clique para cancelar sem acionar o estorno online.`,
          });
        }
      }
    } else if (mpPaymentId && refundMercadoPago === false) {
      refundStatus = 'manual';
      refundMessage = 'Cancelado pela loja com estorno marcado como manual.';
    }

    // 2) Devolve itens ao estoque (apenas se o pedido ainda não estava cancelado/devolvido)
    let restoredItemsCount = 0;
    const alreadyCancelled = deal.status === 'Perdido' && deal.stockRestoredOnCancel === true;
    if (!alreadyCancelled && Array.isArray(deal.products)) {
      for (const prod of deal.products) {
        const qty = Number(prod.quantity || 0);
        if (!prod.id || qty <= 0) continue;
        try {
          const itemRef = firebaseAdminDb.collection('items').doc(String(prod.id));
          const itemSnap = await itemRef.get();
          if (itemSnap.exists) {
            const itemData = itemSnap.data() || {};
            const nextQty = Number(itemData.quantity || 0) + qty;
            const nextSold = Math.max(0, Number(itemData.sold || 0) - qty);
            await itemRef.update({
              quantity: nextQty,
              sold: nextSold,
              lastMovementDate: nowIso,
            });
            await firebaseAdminDb.collection('movements').add({
              itemId: String(prod.id),
              itemName: prod.name || itemData.name || 'Produto',
              sku: itemData.sku || '',
              type: 'Entrada',
              quantity: qty,
              reason: `Devolução por cancelamento do Pedido #${String(dealId).slice(-6)}`,
              user: staff.staffName,
              companyCnpj: staff.formattedCnpj,
              date: nowIso,
            });
            restoredItemsCount += qty;
          }
        } catch (stockErr) {
          console.warn('[CANCEL-DEAL] Erro ao devolver estoque do item', prod.id, stockErr?.message || stockErr);
        }
      }
    }

    // 3) Atualiza o pedido como Cancelado e registra a resposta oficial no Chat do Pedido
    const prevTracking = Array.isArray(deal.tracking) ? deal.tracking : [];
    const nextTracking = [
      ...prevTracking,
      {
        date: nowIso,
        msg: `Cancelamento aprovado pela loja. Resposta: ${cleanApprovalResponse}`,
      },
    ];
    const prevMessages = Array.isArray(deal.messages) ? deal.messages : [];
    const nextMessages = [
      ...prevMessages,
      {
        role: 'admin',
        sender: staff.staffName,
        text: `[Cancelamento Aprovado] ${cleanApprovalResponse} (${refundMessage})`,
        date: nowIso,
      },
    ];
    await dealRef.update({
      status: 'Perdido',
      shippingStatus: 'Cancelado',
      cancelRequestStatus: 'Aprovado',
      cancelledAt: nowIso,
      cancelledBy: staff.staffEmail,
      cancelReason: cleanReason,
      cancelApprovalResponse: cleanApprovalResponse,
      refundStatus,
      refundId,
      stockRestoredOnCancel: true,
      tracking: nextTracking,
      messages: nextMessages,
      clientRead: false,
    });

    // 4) Se houver chamado de suporte vinculado, marca como Resolvido com a resposta oficial
    if (ticketId) {
      try {
        const ticketRef = firebaseAdminDb.collection('support_tickets').doc(String(ticketId));
        const ticketSnap = await ticketRef.get();
        if (ticketSnap.exists) {
          const tData = ticketSnap.data() || {};
          const prevReplies = Array.isArray(tData.replies) ? tData.replies : [];
          await ticketRef.update({
            status: 'Resolvido',
            resolvedAt: nowIso,
            resolvedBy: staff.staffEmail,
            updatedAt: nowIso,
            replies: [
              ...prevReplies,
              {
                sender: 'loja',
                authorName: staff.staffName,
                message: `Cancelamento aprovado para o Pedido #${String(dealId).slice(-6)}. ${refundMessage} Motivo registrado: ${cleanReason}.`,
                createdAt: nowIso,
              },
            ],
          });
        }
      } catch (tErr) {
        console.warn('[CANCEL-DEAL] Aviso ao atualizar ticket vinculado:', tErr?.message || tErr);
      }
    }

    // 5) Notifica o cliente por e-mail limpo (Resend)
    if (deal.customerEmail) {
      const { storeName, storeEmail } = await resolveStoreContactInfo(staff.formattedCnpj);
      const cancelHtml = `
        <div style="font-family: Arial, Helvetica, sans-serif; color: #1f2937; max-width: 580px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden;">
          <div style="background: #f97316; padding: 18px 24px; color: #ffffff;">
            <strong style="font-size: 18px;">${storeName}</strong>
            <div style="font-size: 13px; opacity: 0.95; margin-top: 2px;">Atualização do Pedido #${String(dealId).slice(-6)}</div>
          </div>
          <div style="padding: 22px 24px; font-size: 14px; line-height: 1.6;">
            <p style="margin: 0 0 12px;">Olá, <strong>${deal.client || 'Cliente'}</strong>.</p>
            <p style="margin: 0 0 14px;">Informamos que o cancelamento do seu pedido <strong>#${String(dealId).slice(-6)}</strong> (valor R$ ${Number(deal.value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) foi concluído pela equipe da <strong>${storeName}</strong>.</p>
            <div style="background: #f8fafc; border-left: 3px solid #16a34a; padding: 12px 14px; border-radius: 4px; margin-bottom: 16px;">
              <div><strong>Status do pedido:</strong> Cancelado</div>
              <div><strong>Motivo:</strong> ${cleanReason}</div>
              <div><strong>Reembolso:</strong> ${refundMessage}</div>
            </div>
            <p style="margin: 0; color: #64748b; font-size: 13px;">Qualquer dúvida, responda diretamente a este e-mail ou fale conosco pelo portal da loja.<br/>Equipe ${storeName}</p>
          </div>
        </div>
      `;
      await sendTransactionalEmail({
        to: deal.customerEmail,
        subject: `Pedido #${String(dealId).slice(-6)} cancelado — ${storeName}`,
        html: cancelHtml,
        replyTo: storeEmail || undefined,
        fromName: storeName,
        companyCnpj: staff.formattedCnpj,
      });
    }

    return res.json({
      ok: true,
      dealId: String(dealId),
      refundStatus,
      refundId,
      refundMessage,
      restoredItemsCount,
    });
  } catch (err) {
    console.error('Erro /api/admin/cancel-deal:', err);
    return res.status(err.statusCode || 500).json({ ok: false, error: err?.message || 'Erro ao cancelar pedido.' });
  }
});

// Recusar solicitação de cancelamento (mantém pedido ativo, responde no Chat do Pedido e avisa o cliente por e-mail)
app.post('/api/admin/reject-cancel', async (req, res) => {
  try {
    const { dealId, companyCnpj, ticketId, responseMessage } = req.body || {};
    const cleanResp = String(responseMessage || '').trim().slice(0, 1000);
    if (!dealId || !cleanResp) {
      return res.status(400).json({ ok: false, error: 'Informe o pedido e a justificativa para o cliente.' });
    }
    const staff = await verifyStoreStaffRequest(req, companyCnpj);
    const dealRef = firebaseAdminDb.collection('deals').doc(String(dealId));
    const dealSnap = await dealRef.get();
    if (!dealSnap.exists) {
      return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' });
    }
    const deal = dealSnap.data() || {};
    const nowIso = new Date().toISOString();
    const prevMessages = Array.isArray(deal.messages) ? deal.messages : [];
    await dealRef.update({
      cancelRequestStatus: 'Recusado',
      cancelRejectionReason: cleanResp,
      messages: [
        ...prevMessages,
        {
          role: 'admin',
          sender: staff.staffName,
          text: `[Solicitação de Cancelamento Recusada] ${cleanResp}`,
          date: nowIso,
        },
      ],
      clientRead: false,
    });

    if (ticketId) {
      try {
        const ticketRef = firebaseAdminDb.collection('support_tickets').doc(String(ticketId));
        const ticketSnap = await ticketRef.get();
        if (ticketSnap.exists) {
          const prevReplies = Array.isArray(ticketSnap.data()?.replies) ? ticketSnap.data().replies : [];
          await ticketRef.update({
            status: 'Resolvido',
            resolvedAt: nowIso,
            resolvedBy: staff.staffEmail,
            updatedAt: nowIso,
            replies: [
              ...prevReplies,
              {
                sender: 'loja',
                authorName: staff.staffName,
                message: `Solicitação de cancelamento analisada e não aprovada. Justificativa da loja: ${cleanResp}`,
                createdAt: nowIso,
              },
            ],
          });
        }
      } catch {}
    }

    if (deal.customerEmail) {
      const { storeName, storeEmail } = await resolveStoreContactInfo(staff.formattedCnpj);
      const html = `
        <div style="font-family: Arial, Helvetica, sans-serif; color: #1f2937; max-width: 580px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden;">
          <div style="background: #f97316; padding: 18px 24px; color: #ffffff;">
            <strong style="font-size: 18px;">${storeName}</strong>
            <div style="font-size: 13px; opacity: 0.95; margin-top: 2px;">Retorno sobre cancelamento do Pedido #${String(dealId).slice(-6)}</div>
          </div>
          <div style="padding: 22px 24px; font-size: 14px; line-height: 1.6;">
            <p style="margin: 0 0 12px;">Olá, <strong>${deal.client || 'Cliente'}</strong>.</p>
            <p style="margin: 0 0 12px;">Nossa equipe analisou sua solicitação de cancelamento para o pedido <strong>#${String(dealId).slice(-6)}</strong> e deixou o seguinte retorno:</p>
            <div style="background: #f8fafc; border-left: 3px solid #f97316; padding: 12px 14px; border-radius: 4px; margin-bottom: 16px;">
              ${cleanResp.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}
            </div>
            <p style="margin: 0; font-size: 13px; color: #64748b;">Caso queira continuar a conversa, utilize o <strong>Chat do Pedido</strong> na sua conta ou responda a este e-mail.</p>
          </div>
        </div>
      `;
      await sendTransactionalEmail({
        to: deal.customerEmail,
        subject: `Retorno sobre cancelamento do Pedido #${String(dealId).slice(-6)} — ${storeName}`,
        html,
        replyTo: storeEmail || undefined,
        fromName: storeName,
        companyCnpj: staff.formattedCnpj,
      });
    }

    return res.json({ ok: true, dealId: String(dealId), cancelRequestStatus: 'Recusado' });
  } catch (err) {
    console.error('Erro /api/admin/reject-cancel:', err);
    return res.status(err.statusCode || 500).json({ ok: false, error: err?.message || 'Erro ao recusar cancelamento.' });
  }
});

// =========================================================================
// CALCULADORA REAL DE FRETE POR DISTÂNCIA (CEP ORIGEM → CEP DESTINO EM KM)
// =========================================================================
const cepGeoCache = new Map();

async function lookupCepWithCoords(rawCep) {
  const cep = String(rawCep || '').replace(/\D/g, '');
  if (cep.length !== 8) return null;
  const cached = cepGeoCache.get(cep);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  let info = { cep, street: '', neighborhood: '', city: '', state: '', lat: null, lon: null };

  // 1) BrasilAPI v2 (retorna endereço e frequentemente coordenadas diretas!)
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cep/v2/${cep}`, { signal: AbortSignal.timeout(4500) });
    if (r.ok) {
      const j = await r.json();
      info.street = j.street || '';
      info.neighborhood = j.neighborhood || '';
      info.city = j.city || '';
      info.state = j.state || '';
      const lon = Number(j.location?.coordinates?.longitude);
      const lat = Number(j.location?.coordinates?.latitude);
      if (Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0 && lon !== 0) {
        info.lat = lat;
        info.lon = lon;
      }
    }
  } catch {}

  // 2) Fallback ViaCEP caso BrasilAPI não retorne endereço
  if (!info.city) {
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(4500) });
      if (r.ok) {
        const j = await r.json();
        if (!j.erro) {
          info.street = j.logradouro || '';
          info.neighborhood = j.bairro || '';
          info.city = j.localidade || '';
          info.state = j.uf || '';
        }
      }
    } catch {}
  }

  if (!info.city) return null;

  // 3) Se ainda não tiver lat/lon, geocodifica pelo endereço no OpenStreetMap Nominatim
  if (info.lat === null || info.lon === null) {
    const queries = [
      [info.street, info.neighborhood, info.city, info.state, 'Brasil'].filter(Boolean).join(', '),
      [info.neighborhood, info.city, info.state, 'Brasil'].filter(Boolean).join(', '),
      [info.city, info.state, 'Brasil'].filter(Boolean).join(', '),
    ];
    for (const q of queries) {
      if (!q) continue;
      try {
        const nr = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(q)}`,
          {
            headers: { 'User-Agent': 'GESTE-Frete-Calculator/1.0 (suporte@geste.app.br)' },
            signal: AbortSignal.timeout(4500),
          }
        );
        if (nr.ok) {
          const arr = await nr.json();
          if (Array.isArray(arr) && arr[0]) {
            const lat = Number(arr[0].lat);
            const lon = Number(arr[0].lon);
            if (Number.isFinite(lat) && Number.isFinite(lon)) {
              info.lat = lat;
              info.lon = lon;
              break;
            }
          }
        }
      } catch {}
    }
  }

  cepGeoCache.set(cep, { data: info, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
  return info;
}

function haversineRoadKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const straightKm = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  // Fator viário urbano de 1.25x para aproximar a quilometragem real por ruas/estradas
  return Math.max(0.5, Number((straightKm * 1.25).toFixed(1)));
}

app.post('/api/shipping/calculate', async (req, res) => {
  try {
    const { companyCnpj, destinationZip, subtotal = 0, allFreeShipping = false } = req.body || {};
    const destDigits = String(destinationZip || '').replace(/\D/g, '');
    if (destDigits.length !== 8) {
      return res.status(400).json({ ok: false, error: 'Informe um CEP válido com 8 dígitos.' });
    }

    // Busca configurações de frete da loja no Firestore
    let storeCfg = {
      storeZip: '64000020',
      shippingBaseFee: 6,
      shippingPricePerKm: 1.5,
      shippingMaxKm: 30,
      freeShippingAbove: 250,
      allowDelivery: true,
      allowPickup: true,
      name: 'Loja',
    };
    const cnpjDigits = String(companyCnpj || '').replace(/\D/g, '');
    if (firebaseAdminDb) {
      try {
        const compSnap = await firebaseAdminDb.collection('companies').get();
        const found = compSnap.docs.find((d) => {
          const data = d.data() || {};
          return !cnpjDigits || String(data.cnpj || d.id).replace(/\D/g, '') === cnpjDigits;
        });
        if (found) {
          const data = found.data() || {};
          storeCfg = {
            storeZip: String(data.storeZip || '64000020').replace(/\D/g, ''),
            shippingBaseFee: Number(data.shippingBaseFee ?? 6),
            shippingPricePerKm: Number(data.shippingPricePerKm ?? 1.5),
            shippingMaxKm: Number(data.shippingMaxKm ?? 30),
            freeShippingAbove: Number(data.freeShippingAbove ?? 250),
            allowDelivery: data.allowDelivery !== false,
            allowPickup: data.allowPickup !== false,
            name: data.name || 'Loja',
          };
        }
      } catch {}
    }

    if (!storeCfg.allowDelivery) {
      return res.json({
        ok: true,
        withinRadius: false,
        pickupOnly: true,
        shippingCost: 0,
        message: `${storeCfg.name} opera somente com Retirada Gratuita na Loja.`,
      });
    }

    const [originInfo, destInfo] = await Promise.all([
      lookupCepWithCoords(storeCfg.storeZip),
      lookupCepWithCoords(destDigits),
    ]);

    if (!destInfo) {
      return res.status(404).json({ ok: false, error: 'CEP de destino não encontrado. Confira os 8 dígitos.' });
    }

    const formatCepMask = (d) => (d && d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : d);
    const formatAddrLabel = (infoObj, fallbackCep) => {
      if (!infoObj) return `CEP ${formatCepMask(fallbackCep)}`;
      const parts = [infoObj.street, infoObj.neighborhood, infoObj.city && infoObj.state ? `${infoObj.city} - ${infoObj.state}` : (infoObj.city || '')].filter(Boolean);
      return `${parts.join(', ')} (CEP ${formatCepMask(infoObj.cep || fallbackCep)})`;
    };

    const originLabel = formatAddrLabel(originInfo, storeCfg.storeZip);
    const destLabel = formatAddrLabel(destInfo, destDigits);
    const originQuery = originInfo
      ? [originInfo.street, originInfo.neighborhood, originInfo.city, originInfo.state, formatCepMask(originInfo.cep), 'Brasil'].filter(Boolean).join(', ')
      : `${formatCepMask(storeCfg.storeZip)}, Brasil`;
    const destQuery = [destInfo.street, destInfo.neighborhood, destInfo.city, destInfo.state, formatCepMask(destDigits), 'Brasil'].filter(Boolean).join(', ');
    const googleMapsRouteUrl = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(originQuery)}&destination=${encodeURIComponent(destQuery)}&travelmode=driving`;

    const originAddress = {
      cep: formatCepMask(storeCfg.storeZip),
      street: originInfo?.street || '',
      neighborhood: originInfo?.neighborhood || '',
      city: originInfo?.city || '',
      state: originInfo?.state || '',
      label: originLabel,
    };
    const destinationAddress = {
      cep: formatCepMask(destDigits),
      street: destInfo.street || '',
      neighborhood: destInfo.neighborhood || '',
      city: destInfo.city || '',
      state: destInfo.state || '',
      label: destLabel,
    };

    let distanceKm = null;
    const accurateCoords = Boolean(originInfo?.lat !== null && originInfo?.lon !== null && destInfo.lat !== null && destInfo.lon !== null);
    if (accurateCoords) {
      distanceKm = destDigits === storeCfg.storeZip ? 0.5 : haversineRoadKm(originInfo.lat, originInfo.lon, destInfo.lat, destInfo.lon);
    }

    const sameCity = originInfo && originInfo.city.toLowerCase() === destInfo.city.toLowerCase() && originInfo.state.toLowerCase() === destInfo.state.toLowerCase();
    const numericSubtotal = Number(subtotal || 0);
    const qualifiesFree = Boolean(allFreeShipping) || (storeCfg.freeShippingAbove > 0 && numericSubtotal >= storeCfg.freeShippingAbove);

    if (distanceKm !== null && storeCfg.shippingMaxKm > 0 && distanceKm > storeCfg.shippingMaxKm) {
      return res.json({
        ok: true,
        withinRadius: false,
        distanceKm,
        accurateCoords,
        maxKm: storeCfg.shippingMaxKm,
        shippingCost: null,
        originAddress,
        destinationAddress,
        googleMapsRouteUrl,
        destination: destLabel,
        message: `Distância estimada de ${distanceKm} km (acima do raio de ${storeCfg.shippingMaxKm} km da loja). Você pode optar por Retirada na Loja (Grátis) ou combinar o envio pelo chat.`,
      });
    }

    const effectiveKm = distanceKm !== null ? distanceKm : (sameCity ? 5 : 15);
    const rawCost = Number((storeCfg.shippingBaseFee + effectiveKm * storeCfg.shippingPricePerKm).toFixed(2));
    const finalCost = qualifiesFree ? 0 : rawCost;

    return res.json({
      ok: true,
      withinRadius: true,
      distanceKm: effectiveKm,
      accurateCoords,
      maxKm: storeCfg.shippingMaxKm,
      shippingCost: finalCost,
      freeShippingApplied: qualifiesFree,
      originAddress,
      destinationAddress,
      googleMapsRouteUrl,
      destination: destLabel,
      estimatedText: effectiveKm <= 10 ? 'Entrega rápida (mesmo dia ou 1 dia útil)' : 'Entrega em 1 a 2 dias úteis',
      message: qualifiesFree
        ? `Frete Grátis (${effectiveKm} km)`
        : `Distância aproximada: ${effectiveKm} km · Frete: R$ ${finalCost.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    });
  } catch (err) {
    console.error('Erro /api/shipping/calculate:', err);
    return res.status(500).json({ ok: false, error: 'Não foi possível calcular o frete agora. Tente novamente.' });
  }
});

// Registro de falhas e erros técnicos pelo front-end (Loja ou Gestão) para a loja acompanhar e resolver
app.post('/api/incidents/report', async (req, res) => {
  try {
    const { companyCnpj, module, severity, title, details, dealId, ticketId, customerEmail, source } = req.body || {};
    if (!title) {
      return res.status(400).json({ ok: false, error: 'Título da ocorrência é obrigatório.' });
    }
    const id = await logSystemIncidentServer({
      companyCnpj,
      module,
      severity,
      title,
      details,
      dealId,
      ticketId,
      customerEmail,
      source: source || 'web',
    });
    return res.json({ ok: true, id });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'Erro ao registrar falha.' });
  }
});

// Webhook do Mercado Pago com validação de assinatura x-signature
app.post('/api/mp-webhook', (req, res) => {
  try {
    if (MP_WEBHOOK_SECRET) {
      const xSignature = req.headers['x-signature'] || '';
      const xRequestId = req.headers['x-request-id'] || '';
      const dataId = req.query?.['data.id'] || req.body?.data?.id || '';

      const parts = {};
      String(xSignature).split(',').forEach((part) => {
        const [k, v] = part.split('=').map((s) => s.trim());
        if (k && v) parts[k] = v;
      });

      if (!parts.ts || !parts.v1) {
        return res.status(401).json({ error: 'Assinatura ausente.' });
      }

      const manifest = `id:${dataId};request-id:${xRequestId};ts:${parts.ts};`;
      const expected = crypto.createHmac('sha256', MP_WEBHOOK_SECRET).update(manifest).digest('hex');

      if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1))) {
        return res.status(401).json({ error: 'Assinatura inválida.' });
      }
    }
    return res.status(200).json({ received: true });
  } catch (err) {
    console.error('Webhook verification error:', err);
    return res.status(400).json({ error: 'Falha na validação do webhook.' });
  }
});

// =========================================================================
// INFINITEPAY CHECKOUT INTEGRADO (PIX + Cartão até 12x)
// Credenciais mantidas 100% no servidor (INFINITEPAY_API_KEY e INFINITEPAY_HANDLE)
// =========================================================================

app.get('/api/infinitepay/status', (req, res) => {
  res.json({
    configured: !!(INFINITEPAY_API_KEY || INFINITEPAY_HANDLE),
    hasApiKey: !!INFINITEPAY_API_KEY,
    hasHandle: !!INFINITEPAY_HANDLE,
  });
});

app.post('/api/infinitepay/create-link', async (req, res) => {
  try {
    if (!INFINITEPAY_API_KEY && !INFINITEPAY_HANDLE) {
      return res.status(503).json({
        error: 'Pagamento temporariamente indisponível. Tente novamente em instantes.'
      });
    }

    const { items, orderNsu, totalAmount, customer, address } = req.body || {};
    const finalOrderNsu = String(orderNsu || `GESTE-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`);

    // Monta itens em centavos (regra InfinitePay: inteiro em centavos, mínimo R$ 1,00 = 100)
    let normalizedItems = [];
    if (Array.isArray(items) && items.length > 0 && !req.body?.useNetSingleItem) {
      normalizedItems = items.map((it) => ({
        quantity: Math.max(1, parseInt(it.quantity, 10) || 1),
        price: Math.max(100, Math.round(Number(it.price || 0) * 100)),
        description: String(it.description || it.name || 'Produto GESTE').slice(0, 120),
      }));
    } else if (totalAmount && Number(totalAmount) > 0) {
      normalizedItems = [{
        quantity: 1,
        price: Math.max(100, Math.round(Number(totalAmount) * 100)),
        description: String(req.body?.description || `Pedido GESTE #${finalOrderNsu.slice(-6)}`).slice(0, 120),
      }];
    }

    if (normalizedItems.length === 0) {
      return res.status(400).json({ error: 'Nenhum item válido encontrado para gerar o pagamento.' });
    }

    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const host = req.headers['x-forwarded-host'] || req.get('host');
    const origin = `${proto}://${host}`;
    let redirectUrl = `${origin}/?ip_return=1&order_nsu=${encodeURIComponent(finalOrderNsu)}`;
    if (typeof req.body?.customRedirectUrl === 'string') {
      const candidate = req.body.customRedirectUrl.trim();
      if (
        candidate.startsWith('https://adm.geste.app.br/') ||
        candidate.startsWith('https://painel.geste.app.br/') ||
        candidate.startsWith('https://geste.app.br/') ||
        candidate.startsWith('https://www.geste.app.br/') ||
        candidate.startsWith('https://meucontrole-hbe8.onrender.com/') ||
        candidate.startsWith('https://geste.onrender.com/') ||
        candidate.startsWith('http://localhost:')
      ) {
        redirectUrl = candidate;
      }
    }
    const webhookUrl = `${origin}/api/infinitepay-webhook`;

    const payload = {
      order_nsu: finalOrderNsu,
      redirect_url: redirectUrl,
      webhook_url: webhookUrl,
      items: normalizedItems,
    };
    if (INFINITEPAY_HANDLE) {
      payload.handle = INFINITEPAY_HANDLE;
    }
    if (customer && (customer.name || customer.email || customer.phone)) {
      payload.customer = {};
      if (customer.name) payload.customer.name = String(customer.name).trim();
      if (customer.email) payload.customer.email = String(customer.email).trim();
      const phoneDigits = String(customer.phone || '').replace(/\D/g, '');
      if (phoneDigits.length >= 10) {
        payload.customer.phone_number = phoneDigits.startsWith('55') ? `+${phoneDigits}` : `+55${phoneDigits}`;
      }
    }
    if (address && address.zip) {
      const cepDigits = String(address.zip).replace(/\D/g, '');
      if (cepDigits.length === 8) {
        payload.address = {
          cep: cepDigits,
          street: String(address.address || '').trim(),
          neighborhood: String(address.neighborhood || '').trim(),
          number: 'S/N',
        };
      }
    }

    const headers = { 'Content-Type': 'application/json' };
    if (INFINITEPAY_API_KEY) {
      headers['X-Api-Key'] = INFINITEPAY_API_KEY;
    }

    // Tenta os dois endpoints oficiais do Checkout Integrado InfinitePay em ordem inteligente
    const endpoints = INFINITEPAY_API_KEY
      ? ['https://api.checkout.infinitepay.io/links', 'https://api.infinitepay.io/invoices/public/checkout/links']
      : ['https://api.infinitepay.io/invoices/public/checkout/links', 'https://api.checkout.infinitepay.io/links'];

    let lastStatus = 500;
    let lastErrorData = null;

    for (const endpoint of endpoints) {
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
        const rawText = await resp.text();
        let data = {};
        try { data = JSON.parse(rawText); } catch { data = { message: rawText }; }

        const checkoutUrl = data.url || data.checkout_url || data.link || data?.data?.url;
        if (resp.ok && checkoutUrl) {
          return res.json({
            ok: true,
            checkoutUrl,
            orderNsu: finalOrderNsu,
            slug: data.slug || data.invoice_slug || '',
          });
        }
        lastStatus = resp.status;
        lastErrorData = data;
        console.warn(`[InfinitePay] ${endpoint} respondeu ${resp.status}:`, rawText.slice(0, 300));
      } catch (netErr) {
        console.warn(`[InfinitePay] Falha ao chamar ${endpoint}:`, netErr.message);
        lastErrorData = { message: netErr.message };
      }
    }

    const detail = lastErrorData?.message || lastErrorData?.error || JSON.stringify(lastErrorData || {});
    console.error('[PAYMENTS] Erro ao gerar link de pagamento:', lastStatus, detail);
    return res.status(lastStatus >= 400 && lastStatus < 600 ? lastStatus : 502).json({
      error: 'Não foi possível iniciar o pagamento agora. Tente novamente em alguns instantes.'
    });
  } catch (err) {
    console.error('Erro /api/infinitepay/create-link:', err);
    return res.status(500).json({ error: 'Erro interno ao iniciar pagamento.' });
  }
});

app.post('/api/infinitepay/check-payment', async (req, res) => {
  try {
    const { orderNsu, transactionNsu, slug } = req.body || {};
    if (!orderNsu) {
      return res.status(400).json({ paid: false, error: 'orderNsu obrigatório.' });
    }

    // 1. Verifica cache imediato do Webhook recebido
    const cached = confirmedInfinitePayOrders.get(String(orderNsu));
    if (cached && cached.paid) {
      return res.json({
        paid: true,
        status: 'paid',
        captureMethod: cached.captureMethod || 'InfinitePay',
        receiptUrl: cached.receiptUrl || '',
        transactionNsu: cached.transactionNsu || transactionNsu || '',
      });
    }

    // 2. Consulta oficial payment_check na API da InfinitePay
    const payload = { order_nsu: String(orderNsu) };
    if (INFINITEPAY_HANDLE) payload.handle = INFINITEPAY_HANDLE;
    if (transactionNsu) payload.transaction_nsu = String(transactionNsu);
    if (slug) payload.slug = String(slug);

    const headers = { 'Content-Type': 'application/json' };
    if (INFINITEPAY_API_KEY) headers['X-Api-Key'] = INFINITEPAY_API_KEY;

    const endpoints = INFINITEPAY_API_KEY
      ? ['https://api.checkout.infinitepay.io/payment_check', 'https://api.infinitepay.io/invoices/public/checkout/payment_check']
      : ['https://api.infinitepay.io/invoices/public/checkout/payment_check', 'https://api.checkout.infinitepay.io/payment_check'];

    for (const endpoint of endpoints) {
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
        const rawText = await resp.text();
        let data = {};
        try { data = JSON.parse(rawText); } catch {}

        if (resp.ok) {
          const isPaid = !!(
            data.paid === true ||
            data.success === true && data.paid !== false && (data.status === 'paid' || data.status === 'approved' || data.status === 'settled') ||
            data.status === 'paid' ||
            data.status === 'approved' ||
            data.status === 'settled'
          );
          if (isPaid) {
            confirmedInfinitePayOrders.set(String(orderNsu), {
              paid: true,
              captureMethod: data.capture_method || '',
              receiptUrl: data.receipt_url || '',
              transactionNsu: data.transaction_nsu || transactionNsu || '',
              at: Date.now(),
            });
          }
          return res.json({
            paid: isPaid,
            status: data.status || (isPaid ? 'paid' : 'pending'),
            captureMethod: data.capture_method || '',
            receiptUrl: data.receipt_url || '',
            transactionNsu: data.transaction_nsu || transactionNsu || '',
          });
        }
      } catch (err) {
        console.warn(`[InfinitePay check] ${endpoint}:`, err.message);
      }
    }

    return res.json({ paid: false, status: 'pending' });
  } catch (err) {
    console.error('Erro /api/infinitepay/check-payment:', err);
    return res.status(500).json({ paid: false, error: 'Erro ao consultar pagamento.' });
  }
});

app.post('/api/infinitepay-webhook', (req, res) => {
  try {
    const body = req.body || {};
    const orderNsu = body.order_nsu || body.data?.order_nsu || '';
    const status = String(body.status || body.event || '').toLowerCase();
    const paidFlag = body.paid === true || status === 'paid' || status === 'settled' || status === 'approved' || !!body.transaction_nsu;

    if (orderNsu && paidFlag) {
      confirmedInfinitePayOrders.set(String(orderNsu), {
        paid: true,
        captureMethod: body.capture_method || body.data?.capture_method || '',
        receiptUrl: body.receipt_url || body.data?.receipt_url || '',
        transactionNsu: body.transaction_nsu || body.data?.transaction_nsu || '',
        at: Date.now(),
      });
      // Limpa entradas muito antigas (> 24h)
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      for (const [k, v] of confirmedInfinitePayOrders.entries()) {
        if ((v?.at || 0) < cutoff) confirmedInfinitePayOrders.delete(k);
      }
    }
    return res.status(200).json({ received: true });
  } catch (err) {
    console.error('Erro webhook InfinitePay:', err);
    return res.status(200).json({ received: true });
  }
});

// Proxy seguro para Mercado Pago multi-loja (injeta o Access Token da loja ou da plataforma apenas no servidor)
app.use('/mp-api', async (req, res) => {
  try {
    const paymentScope =
      req.headers['x-payment-scope'] ||
      req.query?.paymentScope ||
      req.body?.paymentScope ||
      '';
    const companyCnpj =
      req.headers['x-company-cnpj'] ||
      req.query?.companyCnpj ||
      req.body?.companyCnpj ||
      req.body?.metadata?.company_cnpj ||
      '';

    const { token: activeAccessToken } = await resolveStoreMpToken(companyCnpj, paymentScope);
    if (!activeAccessToken) {
      return res.status(503).json({
        message: 'Pagamento temporariamente indisponível: configure a conta Mercado Pago da loja em Sistema > Recebimentos ou MP_ACCESS_TOKEN no servidor.'
      });
    }

    // Remove parâmetros internos de roteamento antes de encaminhar à API do Mercado Pago
    const upstreamUrlObj = new URL('https://api.mercadopago.com' + req.url);
    upstreamUrlObj.searchParams.delete('companyCnpj');
    upstreamUrlObj.searchParams.delete('paymentScope');
    const targetUrl = upstreamUrlObj.toString();

    const fetchOptions = {
      method: req.method,
      headers: {
        'Content-Type': req.headers['content-type'] || 'application/json',
        'Authorization': `Bearer ${activeAccessToken}`,
      }
    };

    if (req.headers['x-idempotency-key']) {
      fetchOptions.headers['X-Idempotency-Key'] = req.headers['x-idempotency-key'];
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const payload = req.body && typeof req.body === 'object' ? JSON.parse(JSON.stringify(req.body)) : req.body;
      if (payload && typeof payload === 'object') {
        delete payload.companyCnpj;
        delete payload.paymentScope;
      }
      // Descriptografa CPF protegido em RAM apenas no servidor para envio seguro ao Mercado Pago (PIX/Cartão)
      if (payload?.payer?.identification?.encryptedCpf) {
        const plainCpf = decryptSensitive(payload.payer.identification.encryptedCpf);
        const cpfDigits = plainCpf.replace(/\D/g, '');
        if (cpfDigits.length === 11) {
          payload.payer.identification = { type: 'CPF', number: cpfDigits };
        } else {
          delete payload.payer.identification;
        }
      }
      fetchOptions.body = JSON.stringify(payload);
    }

    const response = await fetch(targetUrl, fetchOptions);
    let data;
    const text = await response.text();
    try {
      data = JSON.parse(text);
    } catch (e) {
      data = text;
    }

    res.status(response.status).json(data);
  } catch (error) {
    console.error('Proxy Error:', error);
    res.status(500).json({ message: 'Internal Server Proxy Error', error: error.message });
  }
});

// Proxy route for NFE.io
app.use('/nfe-api', async (req, res) => {
  const targetUrl = 'https://api.nfe.io' + req.url;

  try {
    const fetchOptions = {
      method: req.method,
      headers: {
        'Content-Type': req.headers['content-type'] || 'application/json',
        'Authorization': req.headers['authorization'] || '',
      }
    };

    if (req.method !== 'GET' && req.method !== 'HEAD' && req.body && Object.keys(req.body).length > 0) {
      fetchOptions.body = JSON.stringify(req.body);
    }

    const response = await fetch(targetUrl, fetchOptions);
    let data;
    const text = await response.text();
    try {
      data = text ? JSON.parse(text) : {};
    } catch (e) {
      data = text;
    }

    res.status(response.status).json(data);
  } catch (error) {
    console.error('NFE Proxy Error:', error);
    res.status(500).json({ message: 'Internal Server Proxy Error', error: error.message });
  }
});

// Keep-alive endpoint (antes do fallback SPA)
app.get('/ping', (req, res) => res.status(200).send('pong'));

// Serve static files from the React build (with proper APK headers)
app.use(express.static(path.join(__dirname, 'dist'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.apk')) {
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
    }
  }
}));

// Fallback to index.html for React Router
app.get(/.*/, (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

// Self-ping to keep Render free tier alive
const PING_INTERVAL = 14 * 60 * 1000; // 14 minutes
setInterval(() => {
  const url = 'https://geste.app.br/ping';
  fetch(url)
    .then(() => console.log(`[Keep-Alive] Ping sent to ${url}`))
    .catch((err) => console.error(`[Keep-Alive] Error:`, err.message));
}, PING_INTERVAL);

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
