import { readBoundedJson } from "./http-json";

const API_BASE_URL = "https://api.eu.pingram.io";
const REQUEST_TIMEOUT_MS = 5_000;

export class SmsSendError extends Error {
  constructor(
    public readonly outcome: "unavailable" | "rejected" | "uncertain",
    public readonly code: string,
  ) {
    super(code);
    this.name = "SmsSendError";
  }
}

/** The optional SMS adapter. Account credit is provider-controlled, never a local count. */
export async function sendOtpSms(
  apiKey: string,
  phone: string,
  code: string,
): Promise<void> {
  if (!apiKey) throw new SmsSendError("unavailable", "sms_unconfigured");
  if (!/^\+[1-9]\d{7,14}$/.test(phone) || !/^\d{6}$/.test(code)) {
    throw new SmsSendError("rejected", "sms_invalid_request");
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/sms`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        type: "otp",
        to: phone,
        message: `Kataria Syntex code: ${code}. Expires in 5 minutes.`,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: "error",
    });
  } catch {
    // A timeout can happen after acceptance. The caller must not blindly resend.
    throw new SmsSendError("uncertain", "sms_delivery_uncertain");
  }

  if (response.status === 402) {
    await response.body?.cancel().catch(() => undefined);
    throw new SmsSendError("unavailable", "sms_credit_unavailable");
  }
  if (response.status >= 400 && response.status < 500) {
    await response.body?.cancel().catch(() => undefined);
    throw new SmsSendError("rejected", `sms_http_${response.status}`);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new SmsSendError("uncertain", "sms_provider_unavailable");
  }

  let payload: unknown;
  try {
    payload = await readBoundedJson(response);
  } catch {
    throw new SmsSendError("uncertain", "sms_response_uncertain");
  }
  if (typeof payload !== "object" || payload === null) {
    throw new SmsSendError("uncertain", "sms_response_uncertain");
  }
  if (
    "error" in payload &&
    payload.error !== null &&
    payload.error !== undefined
  ) {
    // Do not propagate provider messages: they can contain recipient/code values.
    throw new SmsSendError("rejected", "sms_provider_rejected");
  }
  if (
    !("trackingId" in payload) ||
    typeof payload.trackingId !== "string" ||
    payload.trackingId.length === 0 ||
    payload.trackingId.length > 200 ||
    !("messages" in payload) ||
    !Array.isArray(payload.messages) ||
    payload.messages.length === 0 ||
    payload.messages.length > 20 ||
    !payload.messages.every((message: unknown) => typeof message === "string")
  ) {
    throw new SmsSendError("uncertain", "sms_response_uncertain");
  }
}
