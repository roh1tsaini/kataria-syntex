import { useState } from "react";
import { ScanLine } from "lucide-react";
import { PageHeader } from "@/ui/components/page-header";
import { DevicesPanel } from "@/ui/components/devices-panel";
import { Button } from "@/ui/components/ui/button";
import { QrApproveDialog } from "@/ui/components/qr-approve-dialog";

export function DevicesPage() {
  const [qrApproveOpen, setQrApproveOpen] = useState(false);

  return (
    <>
      <PageHeader
        title="Devices"
        description="Review sign-ins and approve another device."
        action={
          <Button
            shape="capsule"
            className="page-primary-action"
            aria-label="Approve a device"
            onClick={() => setQrApproveOpen(true)}
            title="Scan the QR code or type the code shown on another device to sign it in as you"
          >
            <ScanLine aria-hidden />
            <span>Approve a device</span>
          </Button>
        }
      />

      <div className="mt-(--space-section) max-w-(--content-max)">
        <DevicesPanel />
      </div>

      <QrApproveDialog open={qrApproveOpen} onOpenChange={setQrApproveOpen} />
    </>
  );
}
