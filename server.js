import express from 'express';
import cors from 'cors';
import fetch from 'node-fetch';
import crypto from 'crypto';
import dns from 'dns';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Segredos carregados das variáveis de ambiente do Render (NUNCA expostos no front-end!)
const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN || '';
const MP_WEBHOOK_SECRET = process.env.MP_WEBHOOK_SECRET || '';
const DATA_ENCRYPTION_SECRET = process.env.DATA_ENCRYPTION_KEY || process.env.MP_ACCESS_TOKEN || 'geste-dev-fallback-key-change-in-render';

if (!process.env.MP_ACCESS_TOKEN) {
  console.warn('[SECURITY] Defina MP_ACCESS_TOKEN nas variáveis de ambiente do Render para processar pagamentos.');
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

function hashSensitive(plainText) {
  return crypto.createHmac('sha256', ENCRYPTION_KEY).update(String(plainText)).digest('hex');
}

// Forçar HTTPS em produção (Render / domínio próprio)
app.use((req, res, next) => {
  const proto = req.headers['x-forwarded-proto'];
  if (proto && proto !== 'https' && process.env.NODE_ENV === 'production') {
    return res.redirect(301, `https://${req.headers.host}${req.url}`);
  }
  next();
});

app.use(cors());
app.use(express.json());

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

// Proxy seguro para Mercado Pago (injeta o Access Token apenas no servidor)
app.use('/mp-api', async (req, res) => {
  if (!MP_ACCESS_TOKEN) {
    return res.status(503).json({
      message: 'Pagamento temporariamente indisponível: configure MP_ACCESS_TOKEN no servidor Render.'
    });
  }

  const targetUrl = 'https://api.mercadopago.com' + req.url;

  try {
    const fetchOptions = {
      method: req.method,
      headers: {
        'Content-Type': req.headers['content-type'] || 'application/json',
        'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
      }
    };

    if (req.headers['x-idempotency-key']) {
      fetchOptions.headers['X-Idempotency-Key'] = req.headers['x-idempotency-key'];
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const payload = req.body && typeof req.body === 'object' ? JSON.parse(JSON.stringify(req.body)) : req.body;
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
  const url = 'https://cprodutos-controle.onrender.com/ping';
  fetch(url)
    .then(() => console.log(`[Keep-Alive] Ping sent to ${url}`))
    .catch((err) => console.error(`[Keep-Alive] Error:`, err.message));
}, PING_INTERVAL);

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
