import { useState } from "react";
import { Smartphone } from "lucide-react";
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
        description="Every device signed in to this account. Revoke one you do not recognize."
        action={
          <Button
            size="lg"
            onClick={() => setQrApproveOpen(true)}
            title="Scan the QR code or type the code shown on another device to sign it in as you"
          >
            <Smartphone aria-hidden />
            Approve a device
          </Button>
        }
      />

      <div className="mt-6">
        <DevicesPanel />
      </div>

      <QrApproveDialog open={qrApproveOpen} onOpenChange={setQrApproveOpen} />
    </>
  );
}
