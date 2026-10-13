"use client";

import { useEffect, useRef } from "react";

/**
 * Escape closes the topmost overlay only. Listens in the capture phase and
 * stops the key there, so the device card or gallery underneath stays open.
 *
 * The callback is read through a ref: an inline `onClose` that changes on
 * every render must not re-register the listener — a parent re-rendering in
 * the middle of the key's dispatch would otherwise drop it.
 */
export function useEscape(onEscape: () => void, active = true): void {
  const ref = useRef(onEscape);
  ref.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      ref.current();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [active]);
}
