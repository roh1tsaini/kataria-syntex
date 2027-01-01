import type { ComponentProps } from "react";
import { Keyboard, ScanQrCode } from "lucide-react";
import { useCameraScanner } from "@/ui/hooks/use-camera-scanner";
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
import { useCameraAccess } from "@/ui/components/android-permissions";
import { CameraStage } from "@/ui/components/camera-stage";
import { BackButton } from "@/ui/components/icon-button";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import "@/ui/styles/camera-scanner.css";

export function QrScannerDialog({
  open,
  onOpenChange,
  onScan,
  onUseCode,
  finalFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onScan: (id: string) => void;
  onUseCode: () => void;
  finalFocus: ComponentProps<typeof DialogContent>["finalFocus"];
}) {
  const access = useCameraAccess();
  const scanSupported = useCameraScanSupported();
  const camera = useCameraScanner(
    onScan,
    open && access.ready && scanSupported,
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        presentation="fullscreen"
        className="camera-scanner"
        showCloseButton={false}
        finalFocus={finalFocus}
      >
        <header className="camera-scanner-header">
          <BackButton
            label="Back from scanner"
            onClick={() => onOpenChange(false)}
          />
          <DialogTitle>Scan QR code</DialogTitle>
        </header>
        <CameraStage
          camera={camera}
          access={access}
          purpose="scan the sign-in QR code on the other device"
        >
          <p className="camera-scanner-feedback" role="status">
            <ScanQrCode aria-hidden />
            {camera.unrecognized
              ? "This QR isn’t a device login. Scan the code on the other device."
              : "Keep the QR code inside the frame"}
          </p>
        </CameraStage>
        <footer className="camera-scanner-footer">
          <DialogDescription>
            Open the login screen on the other device and point this camera at
            its QR code.
          </DialogDescription>
          <Button variant="outline" size="lg" onClick={onUseCode}>
            <Keyboard aria-hidden />
            Enter code instead
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
