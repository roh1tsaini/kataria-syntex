import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type CSSProperties,
} from "react";
import {
  Camera,
  CameraOff,
  Check,
  Flashlight,
  ImagePlus,
  RefreshCw,
} from "lucide-react";
import { hapticSuccess } from "@/lib/platform";
import {
  YARN_COLOR_ADJUST_DEFAULT,
  YARN_COLOR_ADJUST_LIMITS,
  adjustYarnColor,
  detectYarnColorAuto,
  smoothYarnColorReading,
  type RgbaImage,
  type YarnColorAdjust,
  type YarnColorAutoReading,
  type YarnPreviewMask,
} from "@/lib/yarn-color-extract";
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
import { useCameraStream } from "@/ui/hooks/use-camera-stream";
import {
  CameraAccessPanel,
  CameraSettingsButton,
  useCameraAccess,
  useRetryWhenCameraAllowed,
} from "@/ui/components/android-permissions";
import { BackButton } from "@/ui/components/icon-button";
import { YarnSwatch } from "@/ui/components/yarn-swatch";
import { Button } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import "@/ui/styles/camera-scanner.css";
import "@/ui/styles/yarn-scanner.css";

type ScanTab = "camera" | "photo";

type PhotoSource = {
  url: string;
  width: number;
  height: number;
};

const CAMERA_SAMPLE_SIZE = 120;
const CAMERA_SAMPLE_INTERVAL_MS = 200;
const PHOTO_MAX_DIMENSION = 1200;
const LIGHTNESS_MAX = Math.round(YARN_COLOR_ADJUST_LIMITS.lightness * 100);

function defaultAdjust(): YarnColorAdjust {
  return { ...YARN_COLOR_ADJUST_DEFAULT };
}

function shadeGradient(baseHex: string): string {
  const limit = YARN_COLOR_ADJUST_LIMITS.lightness;
  const low = adjustYarnColor(baseHex, { lightness: -limit });
  const high = adjustYarnColor(baseHex, { lightness: limit });
  return `linear-gradient(to right, ${low}, ${baseHex}, ${high})`;
}

function shadeValueText(value: number): string {
  if (value === 0) return "Normal shade";
  return value > 0 ? `${value}% lighter` : `${Math.abs(value)}% darker`;
}

function loadPhotoElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("photo_load_failed"));
    image.src = url;
  });
}

/**
 * Draws the detected yarn cells over the photo with a soft dim outside and a
 * delicate outline around the detected area. Tokens live in globals.css so
 * the overlay stays theme-invariant over arbitrary photos.
 */
function PhotoMaskOverlay({ mask }: { mask: YarnPreviewMask }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const { width, height, cells } = mask;
    if (width <= 0 || height <= 0 || cells.length < width * height) {
      canvas.width = 0;
      canvas.height = 0;
      return;
    }
    const scale = 2;
    canvas.width = width * scale;
    canvas.height = height * scale;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);
    const styles = getComputedStyle(canvas);
    const dim = styles.getPropertyValue("--yarn-scan-dim").trim();
    const tint = styles.getPropertyValue("--yarn-scan-tint").trim();
    const edge = styles.getPropertyValue("--yarn-scan-edge").trim();
    const isCell = (x: number, y: number): boolean =>
      x >= 0 && y >= 0 && x < width && y < height && cells[y * width + x] === 1;
    if (dim) {
      context.fillStyle = dim;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if (!isCell(x, y)) context.fillRect(x, y, 1, 1);
        }
      }
    }
    if (tint) {
      context.fillStyle = tint;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if (isCell(x, y)) context.fillRect(x, y, 1, 1);
        }
      }
    }
    if (edge) {
      context.strokeStyle = edge;
      context.lineWidth = 0.36;
      context.beginPath();
      const inside = (x: number, y: number): boolean =>
        x >= 0 && y >= 0 && x < width && y < height;
      const maskNeighbors = (x: number, y: number): number => {
        let count = 0;
        if (isCell(x - 1, y)) count += 1;
        if (isCell(x + 1, y)) count += 1;
        if (isCell(x, y - 1)) count += 1;
        if (isCell(x, y + 1)) count += 1;
        return count;
      };
      const edgeVisible = (x: number, y: number): boolean =>
        inside(x, y) && !isCell(x, y) && maskNeighbors(x, y) < 3;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if (!isCell(x, y)) continue;
          if (edgeVisible(x, y - 1)) {
            context.moveTo(x, y);
            context.lineTo(x + 1, y);
          }
          if (edgeVisible(x, y + 1)) {
            context.moveTo(x, y + 1);
            context.lineTo(x + 1, y + 1);
          }
          if (edgeVisible(x - 1, y)) {
            context.moveTo(x, y);
            context.lineTo(x, y + 1);
          }
          if (edgeVisible(x + 1, y)) {
            context.moveTo(x + 1, y);
            context.lineTo(x + 1, y + 1);
          }
        }
      }
      context.stroke();
    }
  }, [mask]);

  return (
    <canvas ref={canvasRef} className="yarn-photo-mask" aria-hidden="true" />
  );
}

/**
 * Phone-only color scanner for one yarn strip. Camera and photo both run the
 * same automatic detector: it finds the yarn region, corrects a visible light
 * cast and returns the body color. One Shade slider starts at the automatic
 * result and adjusts its lightness without changing the stored photo.
 */
export function YarnColorScannerDialog({
  open,
  onOpenChange,
  onUseColor,
  finalFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUseColor: (hex: string) => void;
  finalFocus?: ComponentProps<typeof DialogContent>["finalFocus"];
}) {
  const scanSupported = useCameraScanSupported();
  const access = useCameraAccess();
  const [tab, setTab] = useState<ScanTab>("camera");
  const [result, setResult] = useState<YarnColorAutoReading | null>(null);
  const [photo, setPhoto] = useState<PhotoSource | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [adjust, setAdjust] = useState<YarnColorAdjust>(() => defaultAdjust());
  const photoImageRef = useRef<RgbaImage | null>(null);
  const photoUrlRef = useRef<string | null>(null);
  const loadTokenRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sampleContextRef = useRef<CanvasRenderingContext2D | null>(null);
  const cameraSmoothRef = useRef<YarnColorAutoReading | null>(null);
  const shadeId = useId();

  const camera = useCameraStream({
    active: open && tab === "camera" && access.ready && scanSupported,
    alternative: "choose a photo instead",
    intervalMs: CAMERA_SAMPLE_INTERVAL_MS,
    autoColorControls: true,
    onFrame(video, region, signal) {
      let canvas = sampleCanvasRef.current;
      if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.width = CAMERA_SAMPLE_SIZE;
        canvas.height = CAMERA_SAMPLE_SIZE;
        sampleCanvasRef.current = canvas;
      }
      let context = sampleContextRef.current;
      if (!context) {
        context = canvas.getContext("2d", { willReadFrequently: true });
        sampleContextRef.current = context;
      }
      if (!context) return;
      context.drawImage(
        video,
        region.x,
        region.y,
        region.width,
        region.height,
        0,
        0,
        CAMERA_SAMPLE_SIZE,
        CAMERA_SAMPLE_SIZE,
      );
      if (signal.aborted) return;
      const frame = context.getImageData(
        0,
        0,
        CAMERA_SAMPLE_SIZE,
        CAMERA_SAMPLE_SIZE,
      );
      const raw = detectYarnColorAuto(frame, {
        maxGridSize: CAMERA_SAMPLE_SIZE,
      });
      if (signal.aborted || raw.sampleCount <= 0) return;
      const next = smoothYarnColorReading(cameraSmoothRef.current, raw);
      cameraSmoothRef.current = next;
      if (signal.aborted) return;
      setResult((current) =>
        current && current.hex === next.hex && current.quality === next.quality
          ? current
          : next,
      );
    },
  });
  const blocked =
    camera.state.status === "error" && camera.state.kind === "blocked";
  useRetryWhenCameraAllowed(access, blocked, camera.retry);

  useEffect(() => {
    return () => {
      loadTokenRef.current += 1;
      const url = photoUrlRef.current;
      if (url) URL.revokeObjectURL(url);
      photoUrlRef.current = null;
    };
  }, []);

  if (!scanSupported) return null;

  const stageState = access.ready ? camera.state.status : "permission";
  const baseHex = result && result.sampleCount > 0 ? result.hex : null;
  const adjustedHex = baseHex ? adjustYarnColor(baseHex, adjust) : null;
  const canUse = adjustedHex !== null;
  const gradient = baseHex ? shadeGradient(baseHex) : undefined;

  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  const updateShade = (raw: string) => {
    const steps = Number(raw);
    if (!Number.isFinite(steps)) return;
    setAdjust({ lightness: steps / 100 });
  };

  async function loadPhoto(file: File) {
    const token = ++loadTokenRef.current;
    const url = URL.createObjectURL(file);
    try {
      const image = await loadPhotoElement(url);
      if (token !== loadTokenRef.current) {
        URL.revokeObjectURL(url);
        return;
      }
      if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
        throw new Error("photo_empty");
      }
      const scale = Math.min(
        1,
        PHOTO_MAX_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight),
      );
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("canvas_unavailable");
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, width, height);
      const imageData = context.getImageData(0, 0, width, height);
      if (token !== loadTokenRef.current) {
        URL.revokeObjectURL(url);
        return;
      }
      const reading = detectYarnColorAuto(imageData);
      const previous = photoUrlRef.current;
      if (previous) URL.revokeObjectURL(previous);
      photoUrlRef.current = url;
      photoImageRef.current = imageData;
      setPhoto({ url, width, height });
      setPhotoError(null);
      setResult(reading);
      setAdjust(defaultAdjust());
    } catch {
      if (token === loadTokenRef.current) {
        URL.revokeObjectURL(url);
        setPhotoError("Could not open that photo. Try another one.");
      }
    }
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (file) void loadPhoto(file);
  };

  const switchTab = (next: ScanTab) => {
    if (next === tab) return;
    setTab(next);
    setAdjust(defaultAdjust());
    if (next === "photo") {
      const image = photoImageRef.current;
      setResult(image ? detectYarnColorAuto(image) : null);
    } else {
      cameraSmoothRef.current = null;
      setResult(null);
    }
  };

  const useColor = () => {
    if (!result || result.sampleCount === 0 || !adjustedHex) return;
    hapticSuccess();
    onUseColor(adjustedHex.toLowerCase());
  };

  const prompt =
    tab === "camera"
      ? camera.state.status === "ready"
        ? "Point the box at one yarn strip."
        : null
      : !photo
        ? "Choose a photo of the yarn."
        : null;

  const shadeSteps = Math.round(adjust.lightness * 100);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        presentation="fullscreen"
        className="camera-scanner yarn-scanner"
        showCloseButton={false}
        finalFocus={finalFocus}
      >
        <header className="camera-scanner-header">
          <BackButton
            label="Back from color scanner"
            onClick={() => onOpenChange(false)}
          />
          <DialogTitle>Scan yarn color</DialogTitle>
        </header>
        <DialogDescription className="sr-only">
          Read one yarn strip color from the camera or a photo.
        </DialogDescription>

        <div className="yarn-scanner-tabs">
          <SlidingChoiceGroup
            role="group"
            aria-label="Color source"
            className="segmented-choice"
          >
            {(
              [
                { id: "camera", label: "Camera", icon: Camera },
                { id: "photo", label: "Photo", icon: ImagePlus },
              ] as const
            ).map((option) => {
              const active = tab === option.id;
              const Icon = option.icon;
              return (
                <Button
                  key={option.id}
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={active}
                  data-choice-item=""
                  onClick={() => switchTab(option.id)}
                >
                  <SlidingChoiceIndicator active={active} />
                  <Icon aria-hidden />
                  {option.label}
                </Button>
              );
            })}
          </SlidingChoiceGroup>
        </div>

        {tab === "camera" ? (
          <div
            className="camera-scanner-stage yarn-scanner-stage"
            data-camera-state={stageState}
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
              className="camera-scanner-guide yarn-scanner-guide"
              aria-hidden="true"
            >
              <span className="camera-scanner-corner" data-corner="top-left" />
              <span className="camera-scanner-corner" data-corner="top-right" />
              <span
                className="camera-scanner-corner"
                data-corner="bottom-left"
              />
              <span
                className="camera-scanner-corner"
                data-corner="bottom-right"
              />
            </div>
            {camera.torch.supported && camera.state.status === "ready" && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                shape="circle"
                className="yarn-scanner-torch"
                aria-label={
                  camera.torch.on ? "Turn torch off" : "Turn torch on"
                }
                aria-pressed={camera.torch.on}
                onClick={camera.torch.toggle}
              >
                <Flashlight aria-hidden />
              </Button>
            )}
            {!access.ready && (
              <CameraAccessPanel
                access={access}
                purpose="read the yarn color from a shade card"
              />
            )}
            {access.ready && camera.state.status !== "ready" && (
              <div
                className="camera-scanner-state"
                role={camera.state.status === "error" ? "alert" : "status"}
              >
                {camera.state.status === "starting" ? (
                  <Spinner className="size-6" />
                ) : (
                  <CameraOff className="size-7" aria-hidden />
                )}
                <h2>
                  {camera.state.status === "starting"
                    ? "Starting camera…"
                    : camera.state.title}
                </h2>
                <p>
                  {camera.state.status === "starting"
                    ? "Allow camera access when asked."
                    : camera.state.description}
                </p>
                {blocked && (
                  <CameraSettingsButton
                    access={access}
                    onGranted={camera.retry}
                  />
                )}
                {camera.state.status === "error" && (
                  <Button variant="outline" size="lg" onClick={camera.retry}>
                    <RefreshCw aria-hidden />
                    Try camera again
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="camera-scanner-stage yarn-photo-stage">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={handleFileChange}
              />
              {photo ? (
                <div
                  className="yarn-photo-frame"
                  style={
                    {
                      "--photo-ratio": String(photo.width / photo.height),
                    } as CSSProperties
                  }
                >
                  <img
                    src={photo.url}
                    alt="Yarn color sample"
                    className="yarn-photo-image"
                    draggable={false}
                  />
                  {result && result.mask.width > 0 && (
                    <PhotoMaskOverlay mask={result.mask} />
                  )}
                </div>
              ) : (
                <div className="camera-scanner-state">
                  <ImagePlus className="size-7" aria-hidden />
                  <h2>Choose a photo</h2>
                  <p>
                    Pick or take a shade-card photo and the scanner finds the
                    repeating yarn color automatically.
                  </p>
                  <Button size="lg" onClick={openFilePicker}>
                    <ImagePlus aria-hidden />
                    Choose photo
                  </Button>
                  {photoError && <p role="alert">{photoError}</p>}
                </div>
              )}
              {photo && (
                <p className="yarn-scanner-photo-status" role="status">
                  Auto-detected
                </p>
              )}
            </div>
            {photo && (
              <div className="yarn-scanner-photo-tools">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={openFilePicker}
                >
                  <ImagePlus aria-hidden />
                  Change photo
                </Button>
                {photoError && <p role="alert">{photoError}</p>}
              </div>
            )}
          </>
        )}

        <footer className="camera-scanner-footer yarn-scanner-footer">
          {result && result.sampleCount > 0 && adjustedHex && baseHex ? (
            <div className="yarn-scanner-result">
              <YarnSwatch
                hex={adjustedHex}
                rowHeight={6}
                className="yarn-scanner-result-swatch"
              />
              <div className="yarn-scanner-adjust">
                <div className="yarn-scanner-slider-field">
                  <div className="yarn-scanner-shade-row">
                    <label
                      htmlFor={shadeId}
                      className="yarn-scanner-adjust-label"
                    >
                      Shade
                    </label>
                  </div>
                  <div className="yarn-scanner-slider-wrap">
                    <input
                      id={shadeId}
                      type="range"
                      className="yarn-scanner-slider"
                      min={-LIGHTNESS_MAX}
                      max={LIGHTNESS_MAX}
                      step={1}
                      value={shadeSteps}
                      aria-label="Shade"
                      aria-valuetext={shadeValueText(shadeSteps)}
                      style={
                        {
                          "--slider-track": gradient,
                        } as CSSProperties
                      }
                      onChange={(event) =>
                        updateShade(event.currentTarget.value)
                      }
                    />
                    <div
                      className="yarn-scanner-slider-ends"
                      aria-hidden="true"
                    >
                      <span>Darker</span>
                      <span>Lighter</span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="yarn-scanner-result-meta">
                <span
                  className="yarn-scanner-result-hint"
                  data-quality={result.quality}
                >
                  {result.hint}
                </span>
                <span className="yarn-scanner-result-hex">{adjustedHex}</span>
              </div>
            </div>
          ) : prompt ? (
            <p className="yarn-scanner-prompt">{prompt}</p>
          ) : null}
          <Button
            type="button"
            size="lg"
            className="yarn-scanner-use"
            disabled={!canUse}
            onClick={useColor}
          >
            <Check aria-hidden />
            Use color
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
