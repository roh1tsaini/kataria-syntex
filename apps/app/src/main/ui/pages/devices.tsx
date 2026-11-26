import { useState } from "react";
import { useAuth } from "@kataria-syntex/app-core";
import { ScanLine } from "lucide-react";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { DevicesPanel } from "@/ui/components/devices-panel";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { QrApproveDialog } from "@/ui/components/qr-approve-dialog";

/**
 * The Devices page. The signed-in sessions register keeps its home here; a
 * device's details open in a popup over the list (a floating island on phones).
 */
export function DevicesPage() {
  const [qrApproveOpen, setQrApproveOpen] = useState(false);
  const isOwner = useAuth((s) => s.user?.role === "super_admin");

  return (
    <>
      <PageLayout>
        <PageHeader
          title="Devices"
          description="Review your signed-in devices."
          action={
            isOwner ? (
              <PagePrimaryAction
                onClick={() => setQrApproveOpen(true)}
                icon={<ScanLine aria-hidden />}
                label="Sign in device"
                title="Scan the QR code or type the code shown on another device to sign it in as the owner"
              />
            ) : undefined
          }
        />

        <DevicesPanel />
      </PageLayout>
      {isOwner && (
        <QrApproveDialog open={qrApproveOpen} onOpenChange={setQrApproveOpen} />
      )}
    </>
  );
}
