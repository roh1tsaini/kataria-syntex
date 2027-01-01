import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import {
  devicePlatformLabel,
  type QrLoginInfo,
} from "@kataria-syntex/shared/devices";
import { TextBar } from "@/ui/components/motion";
import "@/ui/styles/approval-facts.css";

/** Who or what asks to be let in. A value still being read waits as a bar. */
export function ApprovalFacts({
  facts,
}: {
  facts: Record<string, string | undefined>;
}) {
  return (
    <dl className="approval-facts">
      {Object.entries(facts).map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? <TextBar className="w-28" />}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The request behind a sign-in code. It names the device, because a question
 * with the account alone looks the same for your own second device and for a
 * stranger's link.
 */
export function DeviceRequest({ info }: { info: QrLoginInfo | null }) {
  const device =
    info &&
    [
      info.deviceLabel || "Unknown device",
      info.platform && devicePlatformLabel(info.platform),
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <ApprovalFacts
      facts={{
        Device: device ?? undefined,
        "Signs in as": info ? (info.accountName ?? "your account") : undefined,
        Expires: info
          ? info.expiresAt
            ? fmtDateTime(info.expiresAt)
            : "Unknown"
          : undefined,
      }}
    />
  );
}
