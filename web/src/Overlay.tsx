import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Puts a pop-up box at the top of the page. Left where it's written, an animated
 * panel around it traps it, and whatever comes after paints over its buttons.
 */
export function Overlay({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}
