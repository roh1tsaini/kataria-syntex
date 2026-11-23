import { useEffect, useRef, useState, type RefObject } from "react";
import {
  CameraOff,
  ChevronLeft,
  CircleCheck,
  Flashlight,
  FlashlightOff,
  Keyboard,
  RefreshCw,
  ScanLine,
  TriangleAlert,
} from "lucide-react";
import { loadScaleReader, type ScaleReader } from "@/lib/scale-reading";
import { useCameraStream } from "@/ui/hooks/use-camera-stream";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Button } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import {
  createReadingLock,
  fitScannedWeight,
  NO_READ_HELP_MS,
  SCAN_INTERVAL_MS,
  type FittedWeight,
  type ScannedReading,
  type WeightUnit,
} from "@/ui/lib/weight-scan";
import "@/ui/styles/camera-scanner.css";

type Engine =
  | { status: "loading" }
  | { status: "ready"; reader: ScaleReader }
  | { status: "failed" };

/** Starts the recognition engine while the dialog is open and disposes it after. */
function useScaleReader(active: boolean) {
  const [engine, setEngine] = useState<Engine>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    let reader: ScaleReader | null = null;
    let cancelled = false;
    setEngine({ status: "loading" });
    loadScaleReader().then(
      (loaded) => {
        if (cancelled) {
          loaded.dispose();
          return;
        }
        reader = loaded;
        setEngine({ status: "ready", reader: loaded });
      },
      () => {
        if (!cancelled) setEngine({ status: "failed" });
      },
    );
    return () => {
      cancelled = true;
      reader?.dispose();
    };
  }, [active, attempt]);
  return { engine, retry: () => setAttempt((value) => value + 1) };
}

export function WeightScanDialog({
  open,
  onOpenChange,
  fieldLabel,
  unit,
  onUse,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The weight field's own label, shown so staff know what they fill. */
  fieldLabel: string;
  unit: WeightUnit;
  onUse: (weight: FittedWeight) => void;
  returnFocus: RefObject<HTMLInputElement | null>;
}) {
  const phone = useFormFactor();
  const { engine, retry: retryEngine } = useScaleReader(open);
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const lockRef = useRef(createReadingLock());
  const lockedRef = useRef(false);
  const lastReadAt = useRef(0);
  const useRefButton = useRef<HTMLButtonElement | null>(null);
  const [live, setLive] = useState<ScannedReading | null>(null);
  const [locked, setLocked] = useState<ScannedReading | null>(null);
  const [needsHelp, setNeedsHelp] = useState(false);

  const camera = useCameraStream({
    active: open,
    alternative: "type the weight",
    intervalMs: SCAN_INTERVAL_MS,
    async onFrame(video, region) {
      const current = engineRef.current;
      if (current.status !== "ready" || lockedRef.current) return;
      let reading: ScannedReading | null = null;
      try {
        const frame = await createImageBitmap(video);
        try {
          const result = await current.reader.read(frame, { region });
          if (result.status === "read") reading = result.reading;
        } finally {
          frame.close();
        }
      } catch {
        // An unusable frame counts as unreadable; the camera keeps going.
      }
      if (lockedRef.current) return;
      const now = performance.now();
      if (reading) lastReadAt.current = now;
      const state = lockRef.current.push(reading, now);
      setLive(state.live);
      setNeedsHelp(now - lastReadAt.current > NO_READ_HELP_MS);
      if (state.locked) {
        lockedRef.current = true;
        video.pause();
        setLocked(state.locked);
      }
    },
  });

  const ready = camera.state.status === "ready" && engine.status === "ready";

  // Start the no-reading timer once both the camera and reader are going.
  useEffect(() => {
    if (!open) return;
    lockRef.current.reset();
    lockedRef.current = false;
    setLive(null);
    setLocked(null);
    setNeedsHelp(false);
  }, [open, camera.state.status]);

  useEffect(() => {
    if (!ready || locked) return;
    lastReadAt.current = performance.now();
    const timer = window.setInterval(() => {
      setNeedsHelp(performance.now() - lastReadAt.current > NO_READ_HELP_MS);
    }, 500);
    return () => window.clearInterval(timer);
  }, [ready, locked]);

  useEffect(() => {
    if (locked) useRefButton.current?.focus();
  }, [locked]);

  const scanAgain = () => {
    lockRef.current.reset();
    lockedRef.current = false;
    lastReadAt.current = performance.now();
    setLive(null);
    setLocked(null);
    setNeedsHelp(false);
    void camera.videoRef.current?.play().catch(() => camera.retry());
  };

  const fitted = locked ? fitScannedWeight(locked, unit) : null;
  const shown = locked ?? live;
  const cameraError = camera.state.status === "error" ? camera.state : null;
  const engineFailed = engine.status === "failed";
  const stageState = cameraError
    ? "error"
    : engineFailed
      ? "error"
      : camera.state.status;
  const hint = locked
    ? "Weight locked"
    : engine.status === "loading"
      ? "Getting the weight reader ready…"
      : live
        ? "Hold steady while the weight settles"
        : "Fit the scale display in the box";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        presentation={phone ? "fullscreen" : "dialog"}
        className="camera-scanner weight-scan"
        showCloseButton={!phone}
        finalFocus={returnFocus}
      >
        <header className="camera-scanner-header">
          {phone && (
            <Button
              variant="outline"
              size="icon"
              shape="circle"
              aria-label="Back from scanner"
              onClick={() => onOpenChange(false)}
            >
              <ChevronLeft className="size-5.5 -translate-x-px" aria-hidden />
            </Button>
          )}
          <div className="weight-scan-heading">
            <DialogTitle>Scan weight</DialogTitle>
            <DialogDescription>For {fieldLabel}</DialogDescription>
          </div>
        </header>
        <div
          className="camera-scanner-stage"
          data-camera-state={stageState}
          data-locked={locked ? "true" : undefined}
        >
          <video
            ref={camera.videoRef}
            playsInline
            muted
            autoPlay
            className="camera-scanner-video"
            aria-label="Live camera preview"
          />
          <div
            ref={camera.guideRef}
            className="camera-scanner-guide"
            data-shape="display"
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
          {camera.torch.supported && camera.state.status === "ready" && (
            <Button
              variant="outline"
              size="icon"
              shape="circle"
              className="camera-scanner-torch"
              aria-label="Torch"
              aria-pressed={camera.torch.on}
              onClick={camera.torch.toggle}
            >
              {camera.torch.on ? (
                <Flashlight aria-hidden />
              ) : (
                <FlashlightOff aria-hidden />
              )}
            </Button>
          )}
          {camera.state.status === "starting" && !engineFailed && (
            <div className="camera-scanner-state" role="status">
              <Spinner className="size-6" />
              <h2>Starting camera…</h2>
              <p>Allow camera access when asked.</p>
            </div>
          )}
          {cameraError ? (
            <div className="camera-scanner-state" role="alert">
              <CameraOff className="size-7" aria-hidden />
              <h2>{cameraError.title}</h2>
              <p>{cameraError.description}</p>
              {cameraError.kind !== "missing" && (
                <Button variant="outline" size="lg" onClick={camera.retry}>
                  <RefreshCw aria-hidden />
                  Try camera again
                </Button>
              )}
            </div>
          ) : (
            engineFailed && (
              <div className="camera-scanner-state" role="alert">
                <TriangleAlert className="size-7" aria-hidden />
                <h2>Weight reader didn’t start</h2>
                <p>
                  Check the connection and try again, or type the weight
                  instead.
                </p>
                <Button variant="outline" size="lg" onClick={retryEngine}>
                  <RefreshCw aria-hidden />
                  Try again
                </Button>
              </div>
            )
          )}
          {camera.state.status === "ready" && !engineFailed && (
            <p className="camera-scanner-feedback">
              {locked ? (
                <CircleCheck aria-hidden />
              ) : engine.status === "loading" ? (
                <Spinner className="size-4" />
              ) : (
                <ScanLine aria-hidden />
              )}
              {hint}
            </p>
          )}
        </div>
        <footer className="camera-scanner-footer weight-scan-footer">
          <div
            className="weight-scan-reading"
            data-locked={locked ? "true" : undefined}
          >
            <span className="weight-scan-value" aria-hidden={!locked}>
              {shown ? shown.text : "–"}
              <span className="weight-scan-unit">kg</span>
            </span>
            <span className="sr-only" role="status">
              {locked ? `Weight locked: ${locked.text} kilograms` : ""}
            </span>
          </div>
          {fitted?.problem && (
            <p className="weight-scan-problem" role="alert">
              <TriangleAlert aria-hidden />
              {fitted.problem}
            </p>
          )}
          {!locked && needsHelp && ready && (
            <div className="weight-scan-help" role="status">
              <h2>Can’t read the display</h2>
              <ul>
                <li>Move closer so the digits fill the box.</li>
                <li>
                  Tilt the camera a little to avoid glare from the lights.
                </li>
                <li>Hold steady for a moment.</li>
              </ul>
            </div>
          )}
          <div className="weight-scan-actions">
            {locked && fitted ? (
              <>
                <Button
                  ref={useRefButton}
                  size="lg"
                  onClick={() => {
                    onUse(fitted);
                    onOpenChange(false);
                  }}
                >
                  Use {fitted.value || locked.text} {unit}
                </Button>
                <Button variant="outline" size="lg" onClick={scanAgain}>
                  <RefreshCw aria-hidden />
                  Scan again
                </Button>
              </>
            ) : (
              <Button
                variant="outline"
                size="lg"
                onClick={() => onOpenChange(false)}
              >
                <Keyboard aria-hidden />
                Type instead
              </Button>
            )}
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
