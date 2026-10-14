export type ProviderTransport = (request: Request) => Promise<Response>;
const productionTransport: ProviderTransport = request => fetch(request);

export interface MailEnv {
  RESEND_API_KEY: string;
  RESEND_FROM_EMAIL: string;
  RESEND_FROM_NAME: string;
  PROVIDER_TRANSPORT?: ProviderTransport;
}

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
}

export type EmailDeliveryResult =
  | { ok: true; providerId: string }
  | { ok: false; retryable: boolean; code: "configuration" | "invalid_message" | "unavailable" | "rejected" };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      default: return "&#39;";
    }
  });
}

function validAddress(value: string): boolean {
  return value.length <= 254 && /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/u.test(value) && !/[\r\n\u0000]/u.test(value);
}

export async function sendEmail(env: MailEnv, message: EmailMessage): Promise<EmailDeliveryResult> {
  if (!env.RESEND_API_KEY || /[\r\n]/u.test(env.RESEND_API_KEY) || !validAddress(env.RESEND_FROM_EMAIL) ||
    !env.RESEND_FROM_NAME?.trim() || /[\r\n<>"\u0000]/u.test(env.RESEND_FROM_NAME)) {
    return { ok: false, retryable: false, code: "configuration" };
  }
  if (!validAddress(message.to) || !message.subject || message.subject.length > 200 || /[\r\n\u0000]/u.test(message.subject) ||
    !message.html || !message.text || message.html.length + message.text.length > 256_000 ||
    !/^[a-zA-Z0-9:_.-]{1,256}$/u.test(message.idempotencyKey)) {
    return { ok: false, retryable: false, code: "invalid_message" };
  }
  try {
    const response = await (env.PROVIDER_TRANSPORT ?? productionTransport)(new Request("https://api.resend.com/emails", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": message.idempotencyKey,
      },
      body: JSON.stringify({
        from: `${env.RESEND_FROM_NAME} <${env.RESEND_FROM_EMAIL}>`,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
    }));
    if (!response.ok) {
      await response.body?.cancel();
      return response.status === 429 || response.status >= 500 || response.status === 408
        ? { ok: false, retryable: true, code: "unavailable" }
        : { ok: false, retryable: false, code: "rejected" };
    }
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || !("id" in payload) || typeof payload.id !== "string" || !payload.id) {
      return { ok: false, retryable: true, code: "unavailable" };
    }
    return { ok: true, providerId: payload.id };
  } catch {
    return { ok: false, retryable: true, code: "unavailable" };
  }
}
