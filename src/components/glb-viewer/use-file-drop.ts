"use client";

import { useRef, useState, type DragEvent } from "react";

/** Drag-and-drop of files onto an element, with a flicker-free "dragging" flag. */
export function useFileDrop(onFile: (file: File) => void) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  const handlers = {
    onDragEnter(e: DragEvent) {
      if (!e.dataTransfer.types.includes("Files")) return; // ignore card drags, text, …
      e.preventDefault();
      depth.current++;
      setDragging(true);
    },
    onDragOver(e: DragEvent) {
      if (e.dataTransfer.types.includes("Files")) e.preventDefault();
    },
    onDragLeave(e: DragEvent) {
      e.preventDefault();
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    },
    onDrop(e: DragEvent) {
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      const file = e.dataTransfer.files[0];
      if (file) onFile(file);
    },
  };

  return { dragging, handlers };
}
