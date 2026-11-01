import type { Env } from "../env";
import type { Identifier } from "../lib/identifier";
import { sendOtpSms, SmsSendError } from "../lib/pingram";
import { sendOwnerMessage } from "../lib/telegram";

export type OtpDeliveryEnv = Pick<
  Env,
  | "PINGRAM_API_KEY"
  | "PINGRAM_FREE_ONLY"
  | "TELEGRAM_ADMIN_ID"
  | "TELEGRAM_BOT_TOKEN"
>;

type SmsOutcome = "accepted" | "unavailable" | "rejected" | "uncertain";

export type OtpDelivery = {
  telegram: boolean;
  sms: SmsOutcome;
  outcome: "delivered" | "uncertain" | "failed";
};

/** Call only after the account/device request has been authorized. */
export async function deliverOtp(
  env: OtpDeliveryEnv,
  identifier: Identifier,
  code: string,
  options: { sms?: boolean } = {},
): Promise<OtpDelivery> {
  if (!/^\d{6}$/.test(code)) throw new Error("invalid_delivery_code");

  // Start the owner receipt before any optional provider work. SMS failure,
  // missing configuration or exhausted credit can never suppress this attempt.
  const owner = sendOwnerMessage(
    env,
    `Kataria Syntex sign-in code\nAccount: ${identifier.value}\nCode: ${code}\nExpires in 5 minutes. Give this only to the approved staff member.`,
  );
  const sms = async (): Promise<SmsOutcome> => {
    if (
      identifier.type !== "phone" ||
      options.sms === false ||
      !env.PINGRAM_API_KEY ||
      env.PINGRAM_FREE_ONLY !== "true"
    ) {
      return "unavailable";
    }
    try {
      await sendOtpSms(env.PINGRAM_API_KEY, identifier.value, code);
      return "accepted";
    } catch (error) {
      if (error instanceof SmsSendError) {
        console.error("otp_sms_delivery", error.code);
        return error.outcome;
      }
      console.error("otp_sms_delivery", "sms_delivery_uncertain");
      return "uncertain";
    }
  };
  const [telegram, smsOutcome] = await Promise.all([owner, sms()]);
  return {
    telegram,
    sms: smsOutcome,
    outcome:
      telegram || smsOutcome === "accepted"
        ? "delivered"
        : smsOutcome === "uncertain"
          ? "uncertain"
          : "failed",
  };
}
