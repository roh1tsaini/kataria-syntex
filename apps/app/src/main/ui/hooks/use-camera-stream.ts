import { useCallback, useEffect, useRef, useState } from "react";
import { cameraScanRegion, type CameraRegion } from "@/ui/lib/camera-frame";

export type CameraState =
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
 * the camera, for example "enter the login code" or "type the weight".
 */
export function cameraError(error: unknown, alternative: string): CameraError {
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
export type CameraFrameHandler = (
  video: HTMLVideoElement,
  region: CameraRegion,
) => void | "stop" | Promise<void | "stop">;

// `torch` is an image-capture extension that the DOM types do not list yet.
function torchCapable(track: MediaStreamTrack | undefined): boolean {
  if (typeof track?.getCapabilities !== "function") return false;
  const capabilities: unknown = track.getCapabilities();
  return (
    typeof capabilities === "object" &&
    capabilities !== null &&
    "torch" in capabilities &&
    capabilities.torch === true
  );
}

/**
 * Rear camera preview plus frame sampling inside a guide element. Stops every
 * track on close, unmount, failure, a returned "stop" or when the app is hidden.
 */
export function useCameraStream({
  active,
  alternative,
  intervalMs,
  onFrame,
}: {
  active: boolean;
  alternative: string;
  intervalMs: number;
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
    let frame = 0;
    let disposed = false;
    let stopped = false;
    let busy = false;
    let lastSample = 0;
    setState({ status: "starting" });
    setTorchSupported(false);
    setTorchOn(false);

    const stop = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
      trackRef.current = null;
      if (video) {
        video.pause();
        video.srcObject = null;
      }
    };
    const fail = (next: CameraError) => {
      if (disposed || stopped) return;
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
        if (disposed || stopped) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        const [track] = media.getVideoTracks();
        trackRef.current = track ?? null;
        media.getVideoTracks().forEach((item) =>
          item.addEventListener(
            "ended",
            () =>
              fail({
                status: "error",
                kind: "stopped",
                title: "Camera stopped",
                description: `Try the camera again or ${alternativeRef.current}.`,
              }),
            { once: true },
          ),
        );
        video = videoRef.current;
        const preview = video;
        if (!preview) {
          fail(cameraError(null, alternativeRef.current));
          return;
        }
        preview.srcObject = media;
        await preview.play();
        if (disposed || stopped) return;
        setTorchSupported(torchCapable(track));
        setState({ status: "ready" });
        const sample = (time: number) => {
          if (disposed || stopped) return;
          frame = requestAnimationFrame(sample);
          if (busy || time - lastSample < intervalMs || preview.readyState < 2)
            return;
          const guide = guideRef.current;
          const region =
            guide &&
            cameraScanRegion(
              { width: preview.videoWidth, height: preview.videoHeight },
              preview.getBoundingClientRect(),
              guide.getBoundingClientRect(),
            );
          if (!region) return;
          lastSample = time;
          const settle = (result: void | "stop") => {
            busy = false;
            if (result === "stop" && !disposed) stop();
          };
          try {
            const result = onFrameRef.current(preview, region);
            if (result instanceof Promise) {
              busy = true;
              result.then(settle, (error: unknown) => {
                busy = false;
                fail(cameraError(error, alternativeRef.current));
              });
            } else settle(result);
          } catch (error) {
            fail(cameraError(error, alternativeRef.current));
          }
        };
        frame = requestAnimationFrame(sample);
      } catch (error) {
        fail(cameraError(error, alternativeRef.current));
      }
    }
    void start();
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", pause);
      stop();
    };
  }, [active, attempt, intervalMs]);

  const toggleTorch = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const next = !torchOn;
    track
      .applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      })
      .then(
        () => setTorchOn(next),
        () => setTorchSupported(false),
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
