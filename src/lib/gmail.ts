import { getCachedGmailToken, reauthenticateForGmail } from './firebase';

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeMimeHeader(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface GmailSendParams {
  to: string;
  subject: string;
  bodyText: string;
  senderName?: string;
}

export interface GmailSendResult {
  messageId: string;
  tokenRefreshed: boolean;
}

export async function sendGmailMessage(params: GmailSendParams): Promise<GmailSendResult> {
  let token = getCachedGmailToken();
  let tokenRefreshed = false;

  if (!token) {
    token = await reauthenticateForGmail();
    tokenRefreshed = true;
  }

  const htmlBody = `
<!DOCTYPE html>
<html lang="pt-BR">
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; background:#f8fafc; margin:0; padding:24px; color:#0f172a;">
  <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; overflow:hidden;">
    <div style="background:#0B4EA2; color:#ffffff; padding:20px 24px;">
      <div style="font-size:12px; letter-spacing:0.06em; opacity:0.85;">GOVERNO DO ESTADO DO RIO DE JANEIRO · FAETEC</div>
      <div style="font-size:18px; font-weight:700; margin-top:4px;">Cota Tecnológica — Decreto nº 50.585/2026</div>
    </div>
    <div style="padding:24px; font-size:14px; line-height:1.6; white-space:pre-line;">
      ${escapeHtml(params.bodyText)}
    </div>
    <div style="background:#f1f5f9; padding:14px 24px; font-size:12px; color:#475569; border-top:1px solid #e2e8f0;">
      Comunicação oficial enviada pelo Sistema de Prestação de Contas da Cota Tecnológica FAETEC.
    </div>
  </div>
</body>
</html>`.trim();

  const safeTo = params.to.replace(/[\r\n]+/g, '').trim();
  const safeSubject = params.subject.replace(/[\r\n]+/g, ' ').trim();
  const boundary = `faetec_cota_${Date.now()}`;
  const rawMime = [
    `To: ${safeTo}`,
    `Subject: ${encodeMimeHeader(safeSubject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    btoa(
      Array.from(new TextEncoder().encode(params.bodyText))
        .map((b) => String.fromCharCode(b))
        .join('')
    ),
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    btoa(
      Array.from(new TextEncoder().encode(htmlBody))
        .map((b) => String.fromCharCode(b))
        .join('')
    ),
    '',
    `--${boundary}--`,
  ].join('\r\n');

  const raw = encodeBase64Url(rawMime);

  const attemptSend = async (bearer: string) =>
    fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${bearer}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
    });

  let response = await attemptSend(token);

  if (response.status === 401 && !tokenRefreshed) {
    token = await reauthenticateForGmail();
    tokenRefreshed = true;
    response = await attemptSend(token);
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    if (response.status === 401 || response.status === 403) {
      throw new Error(
        'Permissão do Gmail expirada ou negada. Clique em tentar novamente para autorizar o envio.'
      );
    }
    throw new Error(`Falha ao enviar e-mail via Gmail (${response.status}): ${errText}`);
  }

  const data = (await response.json()) as { id?: string };
  return {
    messageId: data.id || 'sent',
    tokenRefreshed,
  };
}
