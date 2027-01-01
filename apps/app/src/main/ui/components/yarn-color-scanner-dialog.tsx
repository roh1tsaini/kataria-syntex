import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type CSSProperties,
} from "react";
import { Camera, Check, Flashlight, ImagePlus } from "lucide-react";
import { hapticSuccess } from "@/lib/platform";
import {
  readYarnColor,
  SHADE_LIMIT,
  shadeYarnColor,
  smoothYarnColor,
  type YarnColorReading,
  type YarnMask,
} from "@/lib/yarn-color-extract";
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
import { useCameraStream } from "@/ui/hooks/use-camera-stream";
import { useCameraAccess } from "@/ui/components/android-permissions";
import { CameraStage } from "@/ui/components/camera-stage";
import { BackButton } from "@/ui/components/icon-button";
import { YarnSwatch } from "@/ui/components/yarn-swatch";
import { Button } from "@/ui/components/ui/button";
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

type Photo = {
  url: string;
  ratio: number;
  reading: YarnColorReading | null;
};

const CAMERA_SAMPLE_SIZE = 120;
const CAMERA_SAMPLE_INTERVAL_MS = 200;
const PHOTO_MAX_DIMENSION = 1200;
const SHADE_STEPS = Math.round(SHADE_LIMIT * 100);

function shadeGradient(hex: string): string {
  return `linear-gradient(to right, ${shadeYarnColor(hex, -SHADE_LIMIT)}, ${hex}, ${shadeYarnColor(hex, SHADE_LIMIT)})`;
}

function shadeValueText(value: number): string {
  if (value === 0) return "Normal shade";
  return value > 0 ? `${value}% lighter` : `${Math.abs(value)}% darker`;
}

/** A photo small enough to read, as plain pixels. */
async function photoPixels(url: string): Promise<ImageData> {
  const image = new Image();
  image.src = url;
  await image.decode();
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
  context.imageSmoothingQuality = "high";
  // A cut-out photo reads as if it lay on white paper, never on black.
  context.fillStyle = "white";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height);
  canvas.width = canvas.height = 0;
  return pixels;
}

/**
 * Draws the detected yarn cells over the photo with a soft dim outside and a
 * delicate outline around the detected area. Tokens live in globals.css so
 * the overlay stays theme-invariant over arbitrary photos.
 */
function PhotoMaskOverlay({ mask }: { mask: YarnMask }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const { width, height, cells } = mask;
    const scale = 2;
    canvas.width = width * scale;
    canvas.height = height * scale;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    const styles = getComputedStyle(canvas);
    const token = (name: string) => styles.getPropertyValue(name).trim();
    const dim = token("--yarn-scan-dim");
    const tint = token("--yarn-scan-tint");
    const inside = (x: number, y: number): boolean =>
      x >= 0 && y >= 0 && x < width && y < height;
    const isYarn = (x: number, y: number): boolean =>
      inside(x, y) && cells[y * width + x] === 1;
    // A notch with yarn on three sides is noise, so it gets no line.
    const hasEdge = (x: number, y: number): boolean =>
      inside(x, y) &&
      !isYarn(x, y) &&
      [
        isYarn(x - 1, y),
        isYarn(x + 1, y),
        isYarn(x, y - 1),
        isYarn(x, y + 1),
      ].filter(Boolean).length < 3;
    context.strokeStyle = token("--yarn-scan-edge");
    context.lineWidth = 0.36;
    context.beginPath();
    const line = (x1: number, y1: number, x2: number, y2: number) => {
      context.moveTo(x1, y1);
      context.lineTo(x2, y2);
    };
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const yarn = isYarn(x, y);
        context.fillStyle = yarn ? tint : dim;
        context.fillRect(x, y, 1, 1);
        if (!yarn) continue;
        if (hasEdge(x, y - 1)) line(x, y, x + 1, y);
        if (hasEdge(x, y + 1)) line(x, y + 1, x + 1, y + 1);
        if (hasEdge(x - 1, y)) line(x, y, x, y + 1);
        if (hasEdge(x + 1, y)) line(x + 1, y, x + 1, y + 1);
      }
    }
    context.stroke();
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
  const [live, setLive] = useState<YarnColorReading | null>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  /** Steps of one percent lightness around the automatic color. */
  const [shade, setShade] = useState(0);
  const photoUrlRef = useRef<string | null>(null);
  const loadTokenRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sampleRef = useRef<CanvasRenderingContext2D | null>(null);
  const shadeId = useId();

  const camera = useCameraStream({
    active: open && tab === "camera" && access.ready && scanSupported,
    alternative: "choose a photo instead",
    intervalMs: CAMERA_SAMPLE_INTERVAL_MS,
    autoColorControls: true,
    onFrame(video, region, signal) {
      if (!sampleRef.current) {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = CAMERA_SAMPLE_SIZE;
        sampleRef.current = canvas.getContext("2d", {
          willReadFrequently: true,
        });
      }
      const context = sampleRef.current;
      if (!context) return;
      const { x, y, width, height } = region;
      const size = CAMERA_SAMPLE_SIZE;
      context.drawImage(video, x, y, width, height, 0, 0, size, size);
      const reading = readYarnColor(context.getImageData(0, 0, size, size));
      if (signal.aborted || !reading) return;
      setLive((current) => smoothYarnColor(current, reading));
    },
  });

  useEffect(() => {
    return () => {
      loadTokenRef.current += 1;
      const url = photoUrlRef.current;
      if (url) URL.revokeObjectURL(url);
      photoUrlRef.current = null;
    };
  }, []);

  if (!scanSupported) return null;

  const result = tab === "camera" ? live : (photo?.reading ?? null);
  const shadedHex = result && shadeYarnColor(result.hex, shade / 100);

  const openFilePicker = () => fileInputRef.current?.click();

  async function loadPhoto(file: File) {
    const token = ++loadTokenRef.current;
    const url = URL.createObjectURL(file);
    try {
      const pixels = await photoPixels(url);
      if (token !== loadTokenRef.current) {
        URL.revokeObjectURL(url);
        return;
      }
      const reading = readYarnColor(pixels);
      if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
      photoUrlRef.current = url;
      setPhoto({ url, ratio: pixels.width / pixels.height, reading });
      setPhotoError(null);
      setShade(0);
    } catch {
      URL.revokeObjectURL(url);
      if (token === loadTokenRef.current)
        setPhotoError("Could not open that photo. Try another one.");
    }
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (file) void loadPhoto(file);
  };

  const switchTab = (next: ScanTab) => {
    if (next === tab) return;
    // A photo still opening must not replace the color the camera is reading.
    loadTokenRef.current += 1;
    setTab(next);
    setShade(0);
    setLive(null);
  };

  const useColor = () => {
    if (!shadedHex) return;
    hapticSuccess();
    onUseColor(shadedHex);
  };

  const aiming = tab === "camera" && camera.state.status === "ready";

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
          <DialogTitle>Scan color</DialogTitle>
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
          <CameraStage
            camera={camera}
            access={access}
            purpose="read the yarn color from a shade card"
            className="yarn-scanner-stage"
            guideClassName="yarn-scanner-guide"
          >
            {camera.torch.supported && (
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
          </CameraStage>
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
                      "--photo-ratio": String(photo.ratio),
                    } as CSSProperties
                  }
                >
                  <img
                    src={photo.url}
                    alt="Yarn color sample"
                    className="yarn-photo-image"
                    draggable={false}
                  />
                  {photo.reading && (
                    <PhotoMaskOverlay mask={photo.reading.mask} />
                  )}
                </div>
              ) : (
                <div className="camera-scanner-state">
                  <ImagePlus className="size-7" aria-hidden />
                  <h2>Choose a photo</h2>
                  <p>The yarn and its color are found in the photo.</p>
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
          {shadedHex ? (
            <div className="yarn-scanner-result">
              <YarnSwatch
                hex={shadedHex}
                rowHeight={6}
                className="yarn-scanner-result-swatch"
              />
              <div className="yarn-scanner-adjust">
                <label htmlFor={shadeId} className="yarn-scanner-adjust-label">
                  Shade
                </label>
                <input
                  id={shadeId}
                  type="range"
                  className="yarn-scanner-slider"
                  min={-SHADE_STEPS}
                  max={SHADE_STEPS}
                  value={shade}
                  aria-valuetext={shadeValueText(shade)}
                  style={
                    {
                      "--slider-track": shadeGradient(result.hex),
                    } as CSSProperties
                  }
                  onChange={(event) =>
                    setShade(Number(event.currentTarget.value))
                  }
                />
                <div className="yarn-scanner-slider-ends" aria-hidden="true">
                  <span>Darker</span>
                  <span>Lighter</span>
                </div>
              </div>
              <div className="yarn-scanner-result-meta">
                <span
                  className="yarn-scanner-result-hint"
                  data-quality={result.quality}
                >
                  {result.hint}
                </span>
                <span className="yarn-scanner-result-hex">{shadedHex}</span>
              </div>
            </div>
          ) : aiming ? (
            <p className="yarn-scanner-prompt">
              Point the box at one yarn strip.
            </p>
          ) : null}
          <Button
            type="button"
            size="lg"
            className="yarn-scanner-use"
            disabled={!shadedHex}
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
