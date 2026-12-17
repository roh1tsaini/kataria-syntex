import { useEffect, useId, useRef, useState, type RefObject } from "react";
import {
  CameraOff,
  CircleCheck,
  Flashlight,
  FlashlightOff,
  Keyboard,
  RefreshCw,
  ScanLine,
  TriangleAlert,
} from "lucide-react";
import { hapticSuccess, hapticWarning } from "@/lib/platform";
import { loadScaleReader, type ScaleReader } from "@/lib/scale-reading";
import { useCameraStream } from "@/ui/hooks/use-camera-stream";
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
import {
  CameraAccessPanel,
  CameraSettingsButton,
  useCameraAccess,
  useRetryWhenCameraAllowed,
} from "@/ui/components/android-permissions";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { BackButton } from "@/ui/components/icon-button";
import { Button } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import {
  createFrameCapture,
  createReadingLock,
  fitScannedWeight,
  guideCropBox,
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
  dismissFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The weight field's own label, shown so staff know what they fill. */
  fieldLabel: string;
  unit: WeightUnit;
  onUse: (weight: FittedWeight) => void;
  /** Where focus lands after Use or Type instead: the weight input. */
  returnFocus: RefObject<HTMLInputElement | null>;
  /** Where focus lands after Back, Close or Escape: the Scan button. */
  dismissFocus?: RefObject<HTMLElement | null>;
}) {
  const phone = useFormFactor();
  const scanSupported = useCameraScanSupported();
  const helpTitleId = useId();
  const { engine, retry: retryEngine } = useScaleReader(open && scanSupported);
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const unitRef = useRef(unit);
  unitRef.current = unit;
  const [readingLock] = useState(createReadingLock);
  const lockedRef = useRef(false);
  const lastReadAt = useRef(0);
  const useRefButton = useRef<HTMLButtonElement | null>(null);
  const [live, setLive] = useState<ScannedReading | null>(null);
  const [locked, setLocked] = useState<ScannedReading | null>(null);
  const [needsHelp, setNeedsHelp] = useState(false);
  // Use and Type instead continue in the field; dismissing returns to Scan.
  const continueInField = useRef(false);
  const close = (inField: boolean) => {
    continueInField.current = inField;
    onOpenChange(false);
  };

  // One capture helper per scanner, so a browser that cannot crop in one step
  // is not asked again on every frame.
  const [frameCapture] = useState(() =>
    createFrameCapture<ImageBitmap>({
      createBitmap: (source, box) =>
        box
          ? createImageBitmap(source, box.x, box.y, box.width, box.height)
          : createImageBitmap(source),
    }),
  );

  const access = useCameraAccess();
  const camera = useCameraStream({
    active: open && access.ready && scanSupported,
    alternative: "type the weight",
    intervalMs: SCAN_INTERVAL_MS,
    async onFrame(video, region, signal) {
      const current = engineRef.current;
      if (current.status !== "ready" || lockedRef.current) return;
      let reading: ScannedReading | null = null;
      try {
        const box = guideCropBox(
          { width: video.videoWidth, height: video.videoHeight },
          region,
        );
        const grabbed = await frameCapture.capture(video, box);
        try {
          if (signal.aborted) return;
          // A cropped frame carries no region; the reader crops whole frames.
          const result = grabbed.cropped
            ? await current.reader.read(grabbed.frame, { transfer: true })
            : await current.reader.read(grabbed.frame, {
                region,
                transfer: true,
              });
          if (result.status === "read") reading = result.reading;
        } finally {
          // A frame handed to the reader is detached already, and closing a
          // detached bitmap does nothing, so this only frees an unused frame.
          grabbed.frame.close();
        }
      } catch {
        // An unusable frame counts as unreadable; the camera keeps going.
      }
      if (signal.aborted || lockedRef.current) return;
      const now = performance.now();
      if (reading) lastReadAt.current = now;
      const state = readingLock.push(reading, now);
      setLive((previous) =>
        previous?.text === state.live?.text ? previous : state.live,
      );
      setNeedsHelp(now - lastReadAt.current > NO_READ_HELP_MS);
      if (state.locked) {
        lockedRef.current = true;
        video.pause();
        setLocked(state.locked);
        if (fitScannedWeight(state.locked, unitRef.current).problem) {
          hapticWarning();
        } else {
          hapticSuccess();
        }
      }
    },
  });

  const ready =
    open && camera.state.status === "ready" && engine.status === "ready";

  // Start the no-reading timer once both the camera and reader are going.
  useEffect(() => {
    if (!open) return;
    continueInField.current = false;
    readingLock.reset();
    lockedRef.current = false;
    setLive(null);
    setLocked(null);
    setNeedsHelp(false);
  }, [open, camera.state.status, readingLock]);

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
    const current = engineRef.current;
    if (current.status === "ready") current.reader.reset?.();
    readingLock.reset();
    lockedRef.current = false;
    lastReadAt.current = performance.now();
    setLive(null);
    setLocked(null);
    setNeedsHelp(false);
    void camera.videoRef.current?.play().catch(() => camera.retry());
  };

  useRetryWhenCameraAllowed(
    access,
    camera.state.status === "error" && camera.state.kind === "blocked",
    camera.retry,
  );

  const fitted = locked ? fitScannedWeight(locked, unit) : null;
  const shown = locked ?? live;
  // Until Android grants the camera, its access panel is the only recovery.
  const cameraError =
    access.ready && camera.state.status === "error" ? camera.state : null;
  const engineFailed = engine.status === "failed";
  const stageState = !access.ready
    ? "permission"
    : cameraError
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

  // Camera scanning is phone-only. On PC and Electron the scan buttons never
  // render, so this is a defensive fallback: no camera or reader starts, and
  // the dialog shows plain manual guidance instead.
  if (!scanSupported) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          presentation={phone ? "fullscreen" : "dialog"}
          className="camera-scanner weight-scan"
          showCloseButton={!phone}
          finalFocus={() =>
            (continueInField.current ? null : dismissFocus?.current) ??
            returnFocus.current ??
            true
          }
        >
          <header className="camera-scanner-header">
            {phone && (
              <BackButton
                label="Back from scanner"
                onClick={() => close(false)}
              />
            )}
            <div className="weight-scan-heading">
              <DialogTitle>Scan weight</DialogTitle>
              <DialogDescription>For {fieldLabel}</DialogDescription>
            </div>
            {phone && <span aria-hidden="true" />}
          </header>
          <div className="camera-scanner-stage" data-camera-state="error">
            <div className="camera-scanner-state" role="alert">
              <Keyboard className="size-7" aria-hidden />
              <h2>Type the weight instead</h2>
              <p>Camera scanning is only available on the phone app.</p>
            </div>
          </div>
          <footer className="camera-scanner-footer weight-scan-footer">
            <div className="weight-scan-actions">
              <Button variant="outline" size="lg" onClick={() => close(true)}>
                <Keyboard aria-hidden />
                Type instead
              </Button>
            </div>
          </footer>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        presentation={phone ? "fullscreen" : "dialog"}
        className="camera-scanner weight-scan"
        showCloseButton={!phone}
        finalFocus={() =>
          (continueInField.current ? null : dismissFocus?.current) ??
          returnFocus.current ??
          true
        }
      >
        <header className="camera-scanner-header">
          {phone && (
            <BackButton
              label="Back from scanner"
              onClick={() => close(false)}
            />
          )}
          <div className="weight-scan-heading">
            <DialogTitle>Scan weight</DialogTitle>
            <DialogDescription>For {fieldLabel}</DialogDescription>
          </div>
          {phone && <span aria-hidden="true" />}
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
          {!access.ready && (
            <CameraAccessPanel
              access={access}
              purpose="read the weight from the scale display"
            />
          )}
          {access.ready &&
            camera.state.status === "starting" &&
            !engineFailed && (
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
              {cameraError.kind === "blocked" && (
                <CameraSettingsButton
                  access={access}
                  onGranted={camera.retry}
                />
              )}
              {cameraError.kind !== "missing" && (
                <Button variant="outline" size="lg" onClick={camera.retry}>
                  <RefreshCw aria-hidden />
                  Try camera again
                </Button>
              )}
            </div>
          ) : (
            access.ready &&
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
          {/* Static tips, not a live region: the reading capsule below owns
              the announcements, so a screen reader is never asked to repeat
              these three lines on every step of the scan. */}
          {!locked && needsHelp && ready && (
            <section className="weight-scan-help" aria-labelledby={helpTitleId}>
              <h2 id={helpTitleId}>Can’t read the display</h2>
              <ul>
                <li>Move closer so the digits fill the box.</li>
                <li>
                  Tilt the camera a little to avoid glare from the lights.
                </li>
                <li>Hold steady for a moment.</li>
              </ul>
            </section>
          )}
          {camera.state.status === "ready" && !engineFailed && (
            <p className="camera-scanner-feedback">
              {locked ? (
                <CircleCheck aria-hidden />
              ) : engine.status === "loading" ? (
                <Spinner />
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
            <span
              className="weight-scan-value"
              aria-hidden={!locked}
              // A long reading shrinks to stay on one line instead of widening
              // the footer; an ordinary six-digit reading keeps --text-page.
              style={{
                fontSize: `clamp(calc(var(--text-body) / var(--text-scale)), calc(100cqi / ${((shown?.text.length ?? 1) + 4) * 0.7}), var(--text-page))`,
              }}
            >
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
          <div className="weight-scan-actions">
            {locked && fitted ? (
              <>
                <Button
                  ref={useRefButton}
                  size="lg"
                  onClick={() => {
                    onUse(fitted);
                    close(true);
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
              <Button variant="outline" size="lg" onClick={() => close(true)}>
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
