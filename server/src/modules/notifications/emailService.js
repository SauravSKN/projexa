import net from 'node:net';
import tls from 'node:tls';

function encodeBase64(value) {
  return Buffer.from(String(value), 'utf8').toString('base64');
}

function sanitizeLine(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function readSmtpResponse(socket) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      // Check if last complete line has space after 3-digit code
      for (let i = 0; i < lines.length - 1; i += 1) {
        const line = lines[i];
        if (/^\d{3} /.test(line)) {
          cleanup();
          resolve({ code: Number(line.slice(0, 3)), message: buffer.trim() });
          return;
        }
      }
    };
    const onError = (err) => {
      cleanup();
      reject(err);
    };
    const onTimeout = () => {
      cleanup();
      reject(new Error('SMTP socket timed out.'));
    };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('timeout', onTimeout);
    };
    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('timeout', onTimeout);
  });
}

async function sendSmtpCommand(socket, cmd, expectedCodes) {
  if (cmd !== null) {
    socket.write(`${cmd}\r\n`);
  }
  const res = await readSmtpResponse(socket);
  if (!expectedCodes.includes(res.code)) {
    throw new Error(`SMTP rejected command with status ${res.code}`);
  }
  return res;
}

async function sendViaSmtp({ host, port, secure, user, pass, from, to, subject, text }) {
  const timeoutMs = 10_000;
  let socket = secure
    ? tls.connect({ host, port, servername: host, timeout: timeoutMs })
    : net.connect({ host, port, timeout: timeoutMs });

  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('secureConnect', resolve);
    socket.once('error', reject);
  });

  try {
    await sendSmtpCommand(socket, null, [220]);
    await sendSmtpCommand(socket, `EHLO ${sanitizeLine(host)}`, [250]);

    if (!secure && port === 587) {
      await sendSmtpCommand(socket, 'STARTTLS', [220]);
      socket = tls.connect({ socket, servername: host, timeout: timeoutMs });
      await new Promise((resolve, reject) => {
        socket.once('secureConnect', resolve);
        socket.once('error', reject);
      });
      await sendSmtpCommand(socket, `EHLO ${sanitizeLine(host)}`, [250]);
    }

    if (user && pass) {
      await sendSmtpCommand(socket, 'AUTH LOGIN', [334]);
      await sendSmtpCommand(socket, encodeBase64(user), [334]);
      await sendSmtpCommand(socket, encodeBase64(pass), [235]);
    }

    await sendSmtpCommand(socket, `MAIL FROM:<${sanitizeLine(from)}>`, [250]);
    await sendSmtpCommand(socket, `RCPT TO:<${sanitizeLine(to)}>`, [250, 251]);
    await sendSmtpCommand(socket, 'DATA', [354]);

    const body = [
      `From: ${sanitizeLine(from)}`,
      `To: ${sanitizeLine(to)}`,
      `Subject: ${sanitizeLine(subject)}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      String(text ?? '').replace(/\r?\n\./g, '\r\n..'),
      '.',
    ].join('\r\n');

    await sendSmtpCommand(socket, body, [250]);
    await sendSmtpCommand(socket, 'QUIT', [221]).catch(() => {});
  } finally {
    socket.destroy();
  }
}

export function createEmailService(env = process.env, customTransport = null) {
  const host = (env.SMTP_HOST || '').trim();
  const port = Number(env.SMTP_PORT || 587);
  const secure = env.SMTP_SECURE === 'true' || env.SMTP_SECURE === '1' || port === 465;
  const user = (env.SMTP_USER || '').trim();
  const pass = (env.SMTP_PASS || '').trim();
  const from = (env.SMTP_FROM || user || '').trim();

  function isConfigured() {
    return Boolean(customTransport) || Boolean(host && from);
  }

  function getPublicStatus() {
    return {
      configured: isConfigured(),
      importantOnly: true,
    };
  }

  async function sendImportantEmail({ to, subject, text }) {
    if (!to || !String(to).includes('@')) {
      return { status: 'failed', error: 'Recipient email address is invalid or missing.' };
    }
    if (!isConfigured()) {
      return { status: 'unconfigured', error: 'SMTP email delivery is not configured on the server.' };
    }
    try {
      if (customTransport) {
        await customTransport({ to, from: from || 'noreply@projexa.local', subject, text });
      } else {
        await sendViaSmtp({ host, port, secure, user, pass, from, to, subject, text });
      }
      return { status: 'sent', error: null };
    } catch {
      return { status: 'failed', error: 'Email provider delivery failed.' };
    }
  }

  return {
    isConfigured,
    getPublicStatus,
    sendImportantEmail,
  };
}
