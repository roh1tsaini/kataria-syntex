import { useEffect, useRef, useState } from "react";
import { parseQrScanId } from "@kataria-syntex/shared";
import { useCameraStream } from "@/ui/hooks/use-camera-stream";

const MAX_SCAN_WIDTH = 640;
const SCAN_INTERVAL_MS = 120;

type Decoder =
  | { status: "idle" | "loading" | "failed" }
  | { status: "ready"; decode: typeof import("jsqr").default };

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

/** QR login scanning on top of the shared camera stream. */
export function useCameraScanner(
  onCode: (code: string) => void,
  active: boolean,
) {
  const [unrecognized, setUnrecognized] = useState(false);
  const decoder = useRef<Decoder>({ status: "idle" });
  const contextRef = useRef<CanvasRenderingContext2D | null>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    if (active) setUnrecognized(false);
    return () => {
      contextRef.current = null;
    };
  }, [active]);

  const camera = useCameraStream({
    active,
    alternative: "enter the login code",
    intervalMs: SCAN_INTERVAL_MS,
    onFrame(video, region) {
      const current = decoder.current;
      if (current.status === "idle") {
        // The decoder downloads with the first frame; a failure shows the
        // camera error with its retry, which downloads it again.
        decoder.current = { status: "loading" };
        import("jsqr").then(
          ({ default: decode }) => {
            decoder.current = { status: "ready", decode };
          },
          () => {
            decoder.current = { status: "failed" };
          },
        );
        return;
      }
      if (current.status === "failed") {
        decoder.current = { status: "idle" };
        throw new Error("The QR decoder did not load.");
      }
      if (current.status !== "ready") return;
      const { decode } = current;
      const context = (contextRef.current ??= document
        .createElement("canvas")
        .getContext("2d", { willReadFrequently: true }));
      if (!context) throw new Error("No canvas context");
      const { canvas } = context;
      const scale = Math.min(1, MAX_SCAN_WIDTH / region.width);
      const width = Math.max(1, Math.round(region.width * scale));
      const height = Math.max(1, Math.round(region.height * scale));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      context.drawImage(
        video,
        region.x,
        region.y,
        region.width,
        region.height,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const qr = decode(pixels.data, pixels.width, pixels.height);
      const id = qr?.data ? loginRequestId(qr.data) : null;
      if (id) {
        onCodeRef.current(id);
        return "stop";
      }
      if (qr) setUnrecognized(true);
    },
  });

  return {
    videoRef: camera.videoRef,
    guideRef: camera.guideRef,
    state: camera.state,
    unrecognized,
    retry: camera.retry,
  };
}
