import { useEffect, useRef, useState } from "react";
import { parseQrScanId } from "@kataria-syntex/shared";
import { cameraScanRegion } from "@/ui/lib/camera-frame";

const MAX_SCAN_WIDTH = 640;
const SCAN_INTERVAL_MS = 120;

type CameraState =
  | { status: "starting" }
  | { status: "ready" }
  | { status: "error"; title: string; description: string };

function cameraError(error: unknown): CameraState {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return {
      status: "error",
      title: "Camera access blocked",
      description:
        "Allow camera access in your browser or device settings, then try again.",
    };
  }
  if (name === "NotFoundError") {
    return {
      status: "error",
      title: "No camera found",
      description: "Connect a camera or enter the login code instead.",
    };
  }
  return {
    status: "error",
    title: "Camera unavailable",
    description:
      "Close other apps using the camera and try again, or enter the code.",
  };
}

function loginRequestId(data: string): string | null {
  try {
    const url = new URL(data);
    if (
      !/^https?:$/.test(url.protocol) ||
      !/^\/login\/scan\/[^/]+\/?$/.test(url.pathname)
    )
      return null;
    return parseQrScanId(data);
  } catch {
    return null;
  }
}

export function useCameraScanner(
  onCode: (code: string) => void,
  active: boolean,
) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const guideRef = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<CameraState>({ status: "starting" });
  const [unrecognized, setUnrecognized] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    if (!active) return;
    let stream: MediaStream | null = null;
    let video: HTMLVideoElement | null = null;
    let frame = 0;
    let disposed = false;
    let stopped = false;
    let lastScan = 0;
    let reportedUnrecognized = false;
    setState({ status: "starting" });
    setUnrecognized(false);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    const stop = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
      if (video) {
        video.pause();
        video.srcObject = null;
      }
    };
    const fail = (next: CameraState) => {
      if (disposed || stopped) return;
      stop();
      setState(next);
    };
    const pause = () => {
      if (document.visibilityState !== "hidden") return;
      fail({
        status: "error",
        title: "Camera paused",
        description:
          "The camera stopped while you were away. Try again to continue.",
      });
    };
    document.addEventListener("visibilitychange", pause);

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia || !context) {
        fail({
          status: "error",
          title: "Camera unavailable",
          description:
            "Open the app using a secure connection or enter the login code.",
        });
        return;
      }
      if (document.visibilityState === "hidden") {
        pause();
        return;
      }
      try {
        const { default: decode } = await import("jsqr");
        if (disposed || stopped) return;
        const media = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (disposed || stopped) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        media.getVideoTracks().forEach((track) =>
          track.addEventListener(
            "ended",
            () => {
              fail({
                status: "error",
                title: "Camera stopped",
                description: "Try the camera again or enter the login code.",
              });
            },
            { once: true },
          ),
        );
        video = videoRef.current;
        const preview = video;
        if (!preview) {
          fail(cameraError(null));
          return;
        }
        preview.srcObject = media;
        await preview.play();
        if (disposed || stopped) return;
        setState({ status: "ready" });
        const scan = (time: number) => {
          if (disposed || stopped) return;
          try {
            if (
              time - lastScan >= SCAN_INTERVAL_MS &&
              preview.readyState >= 2
            ) {
              lastScan = time;
              const guide = guideRef.current;
              const region =
                guide &&
                cameraScanRegion(
                  { width: preview.videoWidth, height: preview.videoHeight },
                  preview.getBoundingClientRect(),
                  guide.getBoundingClientRect(),
                );
              if (region) {
                const scale = Math.min(1, MAX_SCAN_WIDTH / region.width);
                canvas.width = Math.max(1, Math.round(region.width * scale));
                canvas.height = Math.max(1, Math.round(region.height * scale));
                context.drawImage(
                  preview,
                  region.x,
                  region.y,
                  region.width,
                  region.height,
                  0,
                  0,
                  canvas.width,
                  canvas.height,
                );
                const pixels = context.getImageData(
                  0,
                  0,
                  canvas.width,
                  canvas.height,
                );
                const qr = decode(pixels.data, pixels.width, pixels.height);
                const id = qr?.data ? loginRequestId(qr.data) : null;
                if (id) {
                  stop();
                  onCodeRef.current(id);
                  return;
                }
                if (qr && !reportedUnrecognized) {
                  reportedUnrecognized = true;
                  setUnrecognized(true);
                }
              }
            }
            frame = requestAnimationFrame(scan);
          } catch (error) {
            fail(cameraError(error));
          }
        };
        frame = requestAnimationFrame(scan);
      } catch (error) {
        fail(cameraError(error));
      }
    }
    void start();
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", pause);
      stop();
    };
  }, [active, attempt]);

  return {
    videoRef,
    guideRef,
    state,
    unrecognized,
    retry: () => setAttempt((value) => value + 1),
  };
}
