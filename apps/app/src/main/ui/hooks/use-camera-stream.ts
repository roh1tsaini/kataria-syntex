import { useCallback, useEffect, useRef, useState } from "react";
import { isCameraScanSupported } from "@/lib/platform";
import { cameraScanRegion, type CameraRegion } from "@/ui/lib/camera-frame";

type CameraState =
  | { status: "starting" }
  | { status: "ready" }
  | {
      status: "error";
      kind: "blocked" | "missing" | "unavailable" | "stopped" | "paused";
      title: string;
      description: string;
    };

type CameraError = Extract<CameraState, { status: "error" }>;

/**
 * Plain-English camera failures. `alternative` names what staff can do without
 * the camera, for example "enter the login code".
 */
function cameraError(error: unknown, alternative: string): CameraError {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return {
      status: "error",
      kind: "blocked",
      title: "Camera access blocked",
      description:
        "Allow camera access in your browser or device settings, then try again.",
    };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return {
      status: "error",
      kind: "missing",
      title: "No camera found",
      description: `Connect a camera or ${alternative} instead.`,
    };
  }
  return {
    status: "error",
    kind: "unavailable",
    title: "Camera unavailable",
    description: `Close other apps using the camera and try again, or ${alternative}.`,
  };
}

/**
 * Handles one sampled frame. Return "stop" to release the camera. A returned
 * promise holds further frames until it settles, so slow readers never pile up.
 */
type CameraFrameHandler = (
  video: HTMLVideoElement,
  region: CameraRegion,
  signal: AbortSignal,
) => void | "stop" | Promise<void | "stop">;

// `torch` is an image-capture extension that the DOM types do not list yet.
function trackCapabilities(
  track: MediaStreamTrack | undefined,
): Record<string, unknown> | null {
  if (typeof track?.getCapabilities !== "function") return null;
  const capabilities: unknown = track.getCapabilities();
  if (typeof capabilities !== "object" || capabilities === null) return null;
  return capabilities as Record<string, unknown>;
}

function torchCapable(track: MediaStreamTrack | undefined): boolean {
  const capabilities = trackCapabilities(track);
  return capabilities?.torch === true;
}

function supportsMode(
  capabilities: Record<string, unknown> | null,
  key: string,
  mode: string,
): boolean {
  const value = capabilities?.[key];
  return Array.isArray(value) && value.includes(mode);
}

/**
 * Best-effort continuous exposure and white balance, requested only when the
 * camera track advertises support. Devices that refuse stay on their defaults.
 */
async function requestAutoColorControls(
  track: MediaStreamTrack | undefined,
): Promise<void> {
  if (!track) return;
  const capabilities = trackCapabilities(track);
  const advanced: Record<string, string>[] = [];
  if (supportsMode(capabilities, "exposureMode", "continuous")) {
    advanced.push({ exposureMode: "continuous" });
  }
  if (supportsMode(capabilities, "whiteBalanceMode", "continuous")) {
    advanced.push({ whiteBalanceMode: "continuous" });
  }
  if (advanced.length === 0) return;
  try {
    await track.applyConstraints({
      advanced,
    } as unknown as MediaTrackConstraints);
  } catch {
    // Keep the camera running with whatever automatic controls it exposes.
  }
}

/**
 * Rear camera preview plus frame sampling inside a guide element. Stops every
 * track on close, unmount, failure, a returned "stop" or when the app is hidden.
 */
export function useCameraStream({
  active,
  alternative,
  intervalMs,
  autoColorControls = false,
  onFrame,
}: {
  active: boolean;
  alternative: string;
  intervalMs: number;
  autoColorControls?: boolean;
  onFrame: CameraFrameHandler;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const guideRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const [state, setState] = useState<CameraState>({ status: "starting" });
  const [attempt, setAttempt] = useState(0);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;
  const alternativeRef = useRef(alternative);
  alternativeRef.current = alternative;

  useEffect(() => {
    if (!active) return;
    let stream: MediaStream | null = null;
    let video: HTMLVideoElement | null = null;
    let timer: number | undefined;
    const scan = new AbortController();
    let stopped = false;
    setState({ status: "starting" });
    setTorchSupported(false);
    setTorchOn(false);

    const onEnded = () =>
      fail({
        status: "error",
        kind: "stopped",
        title: "Camera stopped",
        description: `Try the camera again or ${alternativeRef.current}.`,
      });
    let removeSamplingListeners: (() => void) | undefined;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      scan.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", pause);
      removeSamplingListeners?.();
      stream?.getTracks().forEach((track) => {
        track.removeEventListener("ended", onEnded);
        track.stop();
      });
      stream = null;
      trackRef.current = null;
      if (video) {
        video.pause();
        video.srcObject = null;
        video = null;
      }
    };
    const fail = (next: CameraError) => {
      if (stopped) return;
      stop();
      setTorchSupported(false);
      setState(next);
    };
    const pause = () => {
      if (document.visibilityState !== "hidden") return;
      fail({
        status: "error",
        kind: "paused",
        title: "Camera paused",
        description:
          "The camera stopped while you were away. Try again to continue.",
      });
    };
    document.addEventListener("visibilitychange", pause);

    async function start() {
      // Camera scanning is phone-only: never call getUserMedia on Electron
      // or a wide web viewport, regardless of camera hardware.
      if (!isCameraScanSupported()) {
        fail({
          status: "error",
          kind: "unavailable",
          title: "Camera unavailable",
          description: `Camera scanning works on the phone app only, or ${alternativeRef.current}.`,
        });
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        fail({
          status: "error",
          kind: "unavailable",
          title: "Camera unavailable",
          description: `Open the app using a secure connection or ${alternativeRef.current}.`,
        });
        return;
      }
      if (document.visibilityState === "hidden") {
        pause();
        return;
      }
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (stopped) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        const tracks = media.getVideoTracks();
        const [track] = tracks;
        trackRef.current = track ?? null;
        tracks.forEach((item) =>
          item.addEventListener("ended", onEnded, { once: true }),
        );
        if (autoColorControls) void requestAutoColorControls(track);
        // A dialog that mounts open can defer its popup by a frame, so the
        // preview element may attach just after the stream resolves.
        let candidate = videoRef.current;
        for (let frame = 0; !candidate && !stopped && frame < 30; frame += 1) {
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
          candidate = videoRef.current;
        }
        if (stopped) return;
        if (!candidate) {
          fail(cameraError(null, alternativeRef.current));
          return;
        }
        const preview = candidate;
        video = preview;
        preview.srcObject = media;
        await preview.play();
        if (stopped) return;
        setTorchSupported(torchCapable(track));
        setState({ status: "ready" });
        let busy = false;
        let nextSampleAt = 0;
        function schedule() {
          if (stopped || preview.paused || busy || timer !== undefined) return;
          timer = window.setTimeout(
            () => void sample(),
            Math.max(0, nextSampleAt - performance.now()),
          );
        }
        async function sample() {
          timer = undefined;
          if (stopped || preview.paused) return;
          nextSampleAt = performance.now() + intervalMs;
          busy = true;
          try {
            const guide = guideRef.current;
            if (guide && preview.readyState >= 2) {
              const region = cameraScanRegion(
                { width: preview.videoWidth, height: preview.videoHeight },
                preview.getBoundingClientRect(),
                guide.getBoundingClientRect(),
              );
              if (region) {
                const result = await onFrameRef.current(
                  preview,
                  region,
                  scan.signal,
                );
                if (result === "stop") stop();
              }
            }
          } catch (error) {
            fail(cameraError(error, alternativeRef.current));
          } finally {
            busy = false;
            schedule();
          }
        }
        function pauseSampling() {
          window.clearTimeout(timer);
          timer = undefined;
        }
        preview.addEventListener("playing", schedule);
        preview.addEventListener("pause", pauseSampling);
        removeSamplingListeners = () => {
          preview.removeEventListener("playing", schedule);
          preview.removeEventListener("pause", pauseSampling);
        };
        schedule();
      } catch (error) {
        fail(cameraError(error, alternativeRef.current));
      }
    }
    void start();
    return stop;
  }, [active, attempt, intervalMs, autoColorControls]);

  const toggleTorch = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const next = !torchOn;
    track
      .applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      })
      .then(
        () => {
          if (trackRef.current === track) setTorchOn(next);
        },
        () => {
          if (trackRef.current === track) setTorchSupported(false);
        },
      );
  }, [torchOn]);

  return {
    videoRef,
    guideRef,
    state,
    retry: () => setAttempt((value) => value + 1),
    torch: { supported: torchSupported, on: torchOn, toggle: toggleTorch },
  };
}
