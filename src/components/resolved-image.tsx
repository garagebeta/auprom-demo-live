import { useEffect, useState } from "react";
import { isDriveRef } from "@/lib/drive";
import { isLocalRef } from "@/lib/local-photos";
import { isMediaRef, forgetPhotoPreview, resolveMedia } from "@/lib/media";
import { dataUrlToBlob } from "@/lib/zip";

function needsResolve(src: string): boolean {
  return isMediaRef(src) || isDriveRef(src) || isLocalRef(src);
}

export function useResolvedSrc(src: string, nonce = 0): string {
  return useResolvedState(src, nonce).shown;
}

function useResolvedState(src: string, nonce = 0): { shown: string; failed: boolean } {
  const [shown, setShown] = useState(() => (needsResolve(src) ? "" : src));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!needsResolve(src)) {
      setShown(src);
      setFailed(false);
      return;
    }
    let cancel = false;
    setShown("");
    setFailed(false);
    const waits = [1200, 3500, 8000];
    let attempt = 0;
    const pull = () => {
      void resolveMedia(src).then((value) => {
        if (cancel) return;
        if (value && value !== src) {
          setShown(value);
          setFailed(false);
          return;
        }
        const wait = waits[attempt];
        attempt += 1;
        if (wait) window.setTimeout(() => { if (!cancel) pull(); }, wait);
        else setFailed(true);
      });
    };
    pull();
    return () => {
      cancel = true;
    };
  }, [src, nonce]);

  return { shown, failed };
}

export function usePhotoBlob(shown: string): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!shown) {
      setUrl("");
      return;
    }
    if (!shown.startsWith("data:")) {
      setUrl(shown);
      return;
    }
    let next = "";
    try {
      next = URL.createObjectURL(dataUrlToBlob(shown));
    } catch {
      setUrl("bad");
      return;
    }
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [shown]);
  return url;
}

function useDisplaySrc(shown: string): string {
  return usePhotoBlob(shown);
}

function retryLabel(className: string | undefined, text: string, onRetry: () => void) {
  return (
    <button
      type="button"
      className={`${className ?? ""} grid place-items-center bg-surface-2 px-1 text-center text-[11px] leading-tight text-muted`}
      onClick={onRetry}
    >
      {text}
    </button>
  );
}

export function ResolvedImage({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const [nonce, setNonce] = useState(0);
  const { shown, failed } = useResolvedState(src, nonce);
  const display = useDisplaySrc(shown);
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => {
    setImageFailed(false);
  }, [src, shown, nonce]);

  function retry() {
    forgetPhotoPreview(src);
    setImageFailed(false);
    setNonce((value) => value + 1);
  }

  const failText = src.startsWith("local:") ? "ไม่พบรูปในเครื่องนี้" : "โหลดรูปไม่สำเร็จ";
  if (!shown || (shown.startsWith("data:") && !display.startsWith("blob:"))) {
    if (!failed) return <div className={className} aria-hidden />;
    return retryLabel(className, failText, retry);
  }
  if (display === "bad" || imageFailed) return retryLabel(className, failText, retry);
  return (
    <img
      src={display}
      alt={alt}
      className={className}
      onError={() => {
        if (nonce < 2) {
          forgetPhotoPreview(src);
          setNonce((value) => value + 1);
          return;
        }
        setImageFailed(true);
      }}
    />
  );
}