import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Camera,
  CameraOff,
  Check,
  Flashlight,
  ImagePlus,
  RefreshCw,
  RotateCcw,
  Sun,
} from "lucide-react";
import { hapticSuccess, hapticTap } from "@/lib/platform";
import {
  extractYarnColorFromImageData,
  sampleWhiteBalanceFromImageData,
  type RgbaImage,
  type WhiteBalanceGain,
  type YarnColorReading,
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

type PhotoTarget = {
  nx: number;
  ny: number;
};

const CAMERA_SAMPLE_SIZE = 96;
const CAMERA_SAMPLE_INTERVAL_MS = 200;
const PHOTO_MAX_DIMENSION = 1200;

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function photoPatchSize(image: RgbaImage): number {
  return Math.min(
    64,
    Math.max(24, Math.round(Math.min(image.width, image.height) * 0.028)),
  );
}

function extractPhotoColor(
  image: RgbaImage,
  target: PhotoTarget,
  gain: WhiteBalanceGain | null,
): YarnColorReading {
  const cx = target.nx * image.width;
  const cy = target.ny * image.height;
  const patch = photoPatchSize(image);
  return extractYarnColorFromImageData(
    image,
    {
      x: cx - patch / 2,
      y: cy - patch / 2,
      width: patch,
      height: patch,
    },
    gain,
  );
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
 * Phone-only color scanner for one yarn strip. The camera tab reads the center
 * aim box live; the photo tab reads one tapped spot on a shade-card photo and
 * can calibrate the lighting tint from a tap on the white card.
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
  const [result, setResult] = useState<YarnColorReading | null>(null);
  const [photo, setPhoto] = useState<PhotoSource | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [target, setTarget] = useState<PhotoTarget | null>(null);
  const [wbPick, setWbPick] = useState(false);
  const [wbGain, setWbGain] = useState<WhiteBalanceGain | null>(null);
  const photoImageRef = useRef<RgbaImage | null>(null);
  const photoUrlRef = useRef<string | null>(null);
  const loadTokenRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sampleContextRef = useRef<CanvasRenderingContext2D | null>(null);

  const camera = useCameraStream({
    active: open && tab === "camera" && access.ready && scanSupported,
    alternative: "choose a photo instead",
    intervalMs: CAMERA_SAMPLE_INTERVAL_MS,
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
      const next = extractYarnColorFromImageData(frame, {
        x: 0,
        y: 0,
        width: CAMERA_SAMPLE_SIZE,
        height: CAMERA_SAMPLE_SIZE,
      });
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
  const canUse = result !== null && result.sampleCount > 0;

  const openFilePicker = () => {
    fileInputRef.current?.click();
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
      const previous = photoUrlRef.current;
      if (previous) URL.revokeObjectURL(previous);
      photoUrlRef.current = url;
      photoImageRef.current = imageData;
      setPhoto({ url, width, height });
      setPhotoError(null);
      setTarget(null);
      setResult(null);
      setWbPick(false);
      setWbGain(null);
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
    if (next === "photo") {
      const image = photoImageRef.current;
      setResult(
        image && target ? extractPhotoColor(image, target, wbGain) : null,
      );
    } else {
      setResult(null);
    }
  };

  const applyWhiteBalanceTap = (nx: number, ny: number) => {
    const image = photoImageRef.current;
    if (!image) return;
    const gain = sampleWhiteBalanceFromImageData(image, {
      x: nx * image.width,
      y: ny * image.height,
    });
    setWbGain(gain);
    setWbPick(false);
    if (target) setResult(extractPhotoColor(image, target, gain));
    hapticTap();
  };

  const applyTargetTap = (nx: number, ny: number) => {
    const image = photoImageRef.current;
    if (!image) return;
    const next = { nx, ny };
    setTarget(next);
    setResult(extractPhotoColor(image, next, wbGain));
    hapticTap();
  };

  const handlePhotoTap = (nx: number, ny: number) => {
    if (wbPick) applyWhiteBalanceTap(nx, ny);
    else applyTargetTap(nx, ny);
  };

  const handlePhotoPointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!photo) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = clampUnit((event.clientX - rect.left) / rect.width);
    const ny = clampUnit((event.clientY - rect.top) / rect.height);
    handlePhotoTap(nx, ny);
  };

  const handlePhotoKeyActivate = () => {
    if (!photo) return;
    const image = photoImageRef.current;
    if (wbPick) {
      applyWhiteBalanceTap(0.5, 0.5);
    } else if (!target) {
      applyTargetTap(0.5, 0.5);
    } else if (image) {
      setResult(extractPhotoColor(image, target, wbGain));
    }
  };

  const resetLight = () => {
    setWbGain(null);
    setWbPick(false);
    const image = photoImageRef.current;
    if (image && target) setResult(extractPhotoColor(image, target, null));
    hapticTap();
  };

  const useColor = () => {
    if (!result || result.sampleCount === 0) return;
    hapticSuccess();
    onUseColor(result.hex);
  };

  const prompt =
    tab === "camera"
      ? camera.state.status === "ready"
        ? "Point the box at one yarn strip."
        : null
      : !photo
        ? "Choose a photo of the yarn."
        : wbPick
          ? "Tap the white card in the photo."
          : !target
            ? wbGain
              ? "Light balanced. Tap the yarn strip."
              : "Tap the yarn strip in the photo."
            : null;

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
              <span className="yarn-scanner-reticle" />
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
                <button
                  type="button"
                  className="yarn-photo-frame"
                  style={
                    {
                      "--photo-ratio": String(photo.width / photo.height),
                    } as CSSProperties
                  }
                  aria-label="Tap the yarn strip in the photo"
                  onPointerDown={handlePhotoPointerDown}
                  onClick={(event) => {
                    if (event.detail === 0) handlePhotoKeyActivate();
                  }}
                >
                  <img
                    src={photo.url}
                    alt=""
                    className="yarn-photo-image"
                    draggable={false}
                  />
                  {target && (
                    <span
                      className="yarn-photo-target"
                      style={{
                        left: `${target.nx * 100}%`,
                        top: `${target.ny * 100}%`,
                      }}
                      aria-hidden="true"
                    />
                  )}
                </button>
              ) : (
                <div className="camera-scanner-state">
                  <ImagePlus className="size-7" aria-hidden />
                  <h2>Choose a photo</h2>
                  <p>
                    Pick a shade-card photo, then tap the yarn strip to read its
                    color.
                  </p>
                  <Button size="lg" onClick={openFilePicker}>
                    <ImagePlus aria-hidden />
                    Choose photo
                  </Button>
                  {photoError && <p role="alert">{photoError}</p>}
                </div>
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
                <Button
                  type="button"
                  variant={wbPick ? "default" : "outline"}
                  size="sm"
                  aria-pressed={wbPick}
                  onClick={() => setWbPick((value) => !value)}
                >
                  <Sun aria-hidden />
                  Tap white card
                </Button>
                {wbGain && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={resetLight}
                  >
                    <RotateCcw aria-hidden />
                    Reset light
                  </Button>
                )}
                {photoError && <p role="alert">{photoError}</p>}
              </div>
            )}
          </>
        )}

        <footer className="camera-scanner-footer yarn-scanner-footer">
          {result && result.sampleCount > 0 ? (
            <div className="yarn-scanner-result">
              <YarnSwatch
                hex={result.hex}
                rowHeight={44}
                seed="scanner-preview"
                className="yarn-scanner-result-swatch"
              />
              <div className="yarn-scanner-result-meta">
                <span
                  className="yarn-scanner-result-hint"
                  data-quality={result.quality}
                >
                  {result.hint}
                </span>
                <span className="yarn-scanner-result-hex">{result.hex}</span>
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
