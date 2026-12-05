import { literal, object, string } from "zod";
import type { infer as ZodInfer } from "zod";

/**
 * Largest inquiry request body the API accepts. The form checks its encoded
 * payload against this before sending, so a long paste fails with a clear
 * message instead of a rejected request.
 */
export const INQUIRY_MAX_BYTES = 16 * 1024;

/** Shared between the inquiry form (client) and the API route (server). */
export const inquirySchema = object({
  name: string().trim().min(2, "Please share your name.").max(120),
  company: string().trim().max(160).optional().or(literal("")),
  email: string().trim().email("A valid email helps us reply.").max(160),
  phone: string().trim().max(40).optional().or(literal("")),
  country: string().trim().max(80).optional().or(literal("")),
  product: string().trim().max(120).optional().or(literal("")),
  shade: string().trim().max(40).optional().or(literal("")),
  quantity: string().trim().max(120).optional().or(literal("")),
  message: string()
    .trim()
    .min(10, "A few words about the requirement helps us quote faster.")
    .max(4000),
  // Honeypot — accepts anything so bots get a silent fake success;
  // the route discards submissions where this is non-empty.
  website: string().optional(),
});

export type InquiryInput = ZodInfer<typeof inquirySchema>;
