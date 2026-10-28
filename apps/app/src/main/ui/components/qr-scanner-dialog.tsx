import {
  ArrowLeft,
  CameraOff,
  Keyboard,
  RefreshCw,
  ScanLine,
} from "lucide-react";
import { useCameraScanner } from "@/ui/hooks/use-camera-scanner";
import { Button } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/ui/components/ui/dialog";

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
  const { videoRef, guideRef, state, unrecognized, retry } = useCameraScanner(
    onScan,
    open,
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        presentation="fullscreen"
        className="qr-scanner"
        showCloseButton={false}
        finalFocus={finalFocus}
      >
        <header className="qr-scanner-header">
          <Button
            variant="ghost"
            size="icon-lg"
            shape="circle"
            aria-label="Back from scanner"
            onClick={() => onOpenChange(false)}
          >
            <ArrowLeft aria-hidden />
          </Button>
          <DialogTitle>Scan QR code</DialogTitle>
        </header>
        <div className="qr-scanner-stage" data-camera-state={state.status}>
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className="qr-scanner-video"
            aria-label="Live camera preview"
          />
          <div ref={guideRef} className="qr-scanner-guide" aria-hidden="true">
            <span className="qr-scanner-corner" data-corner="top-left" />
            <span className="qr-scanner-corner" data-corner="top-right" />
            <span className="qr-scanner-corner" data-corner="bottom-left" />
            <span className="qr-scanner-corner" data-corner="bottom-right" />
          </div>
          {state.status !== "ready" && (
            <div
              className="qr-scanner-state"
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
              {state.status === "error" && (
                <Button variant="outline" size="lg" onClick={retry}>
                  <RefreshCw aria-hidden />
                  Try camera again
                </Button>
              )}
            </div>
          )}
          {state.status === "ready" && (
            <p className="qr-scanner-feedback" role="status">
              <ScanLine aria-hidden />
              {unrecognized
                ? "This QR isn’t a device login. Scan the code on the other device."
                : "Keep the QR code inside the frame"}
            </p>
          )}
        </div>
        <footer className="qr-scanner-footer">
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
import type { ComponentProps } from "react";
