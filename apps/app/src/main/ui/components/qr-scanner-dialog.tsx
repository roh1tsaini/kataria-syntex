import type { ComponentProps } from "react";
import { CameraOff, Keyboard, RefreshCw, ScanQrCode } from "lucide-react";
import { useCameraScanner } from "@/ui/hooks/use-camera-scanner";
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
import {
  CameraAccessPanel,
  CameraSettingsButton,
  useCameraAccess,
  useRetryWhenCameraAllowed,
} from "@/ui/components/android-permissions";
import { BackButton } from "@/ui/components/icon-button";
import { Button } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";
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
  const { videoRef, guideRef, state, unrecognized, retry } = useCameraScanner(
    onScan,
    open && access.ready && scanSupported,
  );
  const blocked = state.status === "error" && state.kind === "blocked";
  useRetryWhenCameraAllowed(access, blocked, retry);
  const stageState = access.ready ? state.status : "permission";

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
        <div className="camera-scanner-stage" data-camera-state={stageState}>
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className="camera-scanner-video"
            aria-label="Live camera preview"
          />
          <div
            ref={guideRef}
            className="camera-scanner-guide"
            aria-hidden="true"
          >
            <span className="camera-scanner-corner" data-corner="top-left" />
            <span className="camera-scanner-corner" data-corner="top-right" />
            <span className="camera-scanner-corner" data-corner="bottom-left" />
            <span
              className="camera-scanner-corner"
              data-corner="bottom-right"
            />
          </div>
          {!access.ready && (
            <CameraAccessPanel
              access={access}
              purpose="scan the sign-in QR code on the other device"
            />
          )}
          {access.ready && state.status !== "ready" && (
            <div
              className="camera-scanner-state"
              role={state.status === "error" ? "alert" : "status"}
            >
              {state.status === "starting" ? (
                <Spinner className="size-6" />
              ) : (
                <CameraOff className="size-7" aria-hidden />
              )}
              <h2>
                {state.status === "starting" ? "Starting camera…" : state.title}
              </h2>
              <p>
                {state.status === "starting"
                  ? "Allow camera access when asked."
                  : state.description}
              </p>
              {blocked && (
                <CameraSettingsButton access={access} onGranted={retry} />
              )}
              {state.status === "error" && (
                <Button variant="outline" size="lg" onClick={retry}>
                  <RefreshCw aria-hidden />
                  Try camera again
                </Button>
              )}
            </div>
          )}
          {state.status === "ready" && (
            <p className="camera-scanner-feedback" role="status">
              <ScanQrCode aria-hidden />
              {unrecognized
                ? "This QR isn’t a device login. Scan the code on the other device."
                : "Keep the QR code inside the frame"}
            </p>
          )}
        </div>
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
