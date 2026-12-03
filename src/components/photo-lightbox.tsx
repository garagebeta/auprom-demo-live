import { Minus, Plus, X, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePhotoBlob, useResolvedSrc } from "@/components/resolved-image";
import { resolveMedia } from "@/lib/media";
import { dataUrlToBlob } from "@/lib/zip";

export function openPhotoInNewTab(src: string) {
  if (!src) return;
  if (src.startsWith("data:")) {
    const url = URL.createObjectURL(dataUrlToBlob(src));
    window.open(url, "_blank", "noopener");
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  window.open(src, "_blank", "noopener");
}

export function openStoredInNewTab(src: string) {
  void resolveMedia(src).then((value) => openPhotoInNewTab(value || src));
}

function centerPhoto(
  stageW: number,
  stageH: number,
  imageW: number,
  imageH: number,
  zoom: number,
  panX: number,
  panY: number,
) {
  if (stageW <= 0 || stageH <= 0 || imageW <= 0 || imageH <= 0) {
    return { width: 0, height: 0, left: 0, top: 0 };
  }
  const fit = Math.min(stageW / imageW, stageH / imageH);
  const width = imageW * fit * zoom;
  const height = imageH * fit * zoom;
  return {
    width,
    height,
    left: (stageW - width) / 2 + panX,
    top: (stageH - height) / 2 + panY,
  };
}

export function PhotoLightbox({
  open,
  src,
  alt,
  onClose,
  children,
}: {
  open: boolean;
  src: string;
  alt: string;
  onClose: () => void;
  children?: ReactNode;
}) {
  const resolved = useResolvedSrc(open ? src : "");
  const shown = usePhotoBlob(resolved);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; scale: number } | null>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  useEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
    setNatural({ w: 0, h: 0 });
  }, [src, open]);

  useEffect(() => {
    if (!shown) return;
    const image = new Image();
    image.onload = () => setNatural({ w: image.naturalWidth, h: image.naturalHeight });
    image.src = shown;
  }, [shown]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    const node = stageRef.current;
    if (!open || !node) return;
    const measure = () => setStage({ w: node.clientWidth, h: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      setScale((value) => Math.min(4, Math.max(1, value + (event.deltaY < 0 ? 0.25 : -0.25))));
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      node.removeEventListener("wheel", onWheel);
    };
  }, [open, shown]);

  if (!open) return null;

  function zoom(next: number) {
    const value = Math.min(4, Math.max(1, next));
    setScale(value);
    if (value === 1) setPan({ x: 0, y: 0 });
  }

  const box = centerPhoto(stage.w, stage.h, natural.w, natural.h, scale, pan.x, pan.y);

  return (
    <div className="fixed inset-0 z-50 grid grid-rows-[auto_minmax(0,1fr)_auto] bg-black/92 text-white">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <p className="truncate text-sm">{alt}</p>
        <div className="flex shrink-0 gap-1">
          <button type="button" className="rounded-lg p-2 hover:bg-white/10" onClick={() => zoom(scale - 0.5)} aria-label="ซูมออก">
            <Minus className="size-5" />
          </button>
          <button type="button" className="rounded-lg p-2 hover:bg-white/10" onClick={() => zoom(scale + 0.5)} aria-label="ซูมเข้า">
            <Plus className="size-5" />
          </button>
          <button
            type="button"
            className="flex items-center gap-1 rounded-lg px-2 py-2 text-sm hover:bg-white/10 disabled:opacity-40"
            disabled={!shown}
            onClick={() => openPhotoInNewTab(shown)}
          >
            <ExternalLink className="size-4" />
            เปิดแท็บใหม่
          </button>
          <button type="button" className="rounded-lg p-2 hover:bg-white/10" onClick={onClose} aria-label="ปิด">
            <X className="size-5" />
          </button>
        </div>
      </div>
      <div
        ref={stageRef}
        className="relative overflow-hidden touch-none"
        onDoubleClick={() => zoom(scale > 1 ? 1 : 2)}
        onPointerDown={(event) => {
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          if (pointers.current.size === 1) drag.current = { x: event.clientX, y: event.clientY, px: pan.x, py: pan.y };
          if (pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()];
            pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale };
          }
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const prev = pointers.current.get(event.pointerId);
          if (!prev) return;
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          if (pointers.current.size === 2 && pinch.current) {
            const [a, b] = [...pointers.current.values()];
            const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
            zoom(pinch.current.scale * (dist / pinch.current.dist));
            return;
          }
          if (scale > 1 && drag.current && pointers.current.size === 1) {
            setPan({
              x: drag.current.px + event.clientX - drag.current.x,
              y: drag.current.py + event.clientY - drag.current.y,
            });
          }
        }}
        onPointerUp={(event) => {
          pointers.current.delete(event.pointerId);
          if (pointers.current.size < 2) pinch.current = null;
          if (pointers.current.size === 0) drag.current = null;
        }}
      >
        {shown && box.width > 0 ? (
          <img
            src={shown}
            alt={alt}
            draggable={false}
            className="absolute select-none"
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
          />
        ) : (
          <p className="grid h-full place-items-center text-sm text-white/70">กำลังเปิดรูปที่โหลดไว้…</p>
        )}
      </div>
      {children ? <div className="flex flex-wrap justify-center gap-2 px-3 py-3">{children}</div> : null}
    </div>
  );
}
