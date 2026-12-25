"use client";

import { useEffect, useRef, type RefObject } from "react";

const CONTROLS = "a[href], button, input, select, textarea, [tabindex]";

interface DialogOptions {
  /** Escape calls it, unless `busy`. */
  onClose(): void;
  /** While a request runs the dialog stays open. */
  busy?: boolean;
  /** Takes focus on open. Without it: the element marked data-autofocus, else the first control, else the panel. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Takes focus on close when the opener is gone, for example because its card was deleted. */
  fallbackFocus?: () => HTMLElement | null;
}

/** The open dialogs, the topmost last. Only that one answers the keyboard. */
const openDialogs: symbol[] = [];
let pageOverflow = "";
let leftOpener: HTMLElement | null = null;

/**
 * A menu that opens a dialog is gone before the dialog appears. It names the element that should get focus back
 * here (its trigger); the next dialog takes it.
 */
export function rememberOpener(element: HTMLElement | null): void {
  leftOpener = element;
}

function takeOpener(): HTMLElement | null {
  const left = leftOpener;
  leftOpener = null;
  if (left) return left;
  return document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
}

/** Radios of one group share a single tab stop. */
function sameGroup(a: Element | null, b: Element): boolean {
  return a instanceof HTMLInputElement && b instanceof HTMLInputElement && a.type === "radio" && b.type === "radio" && a.name !== "" && a.name === b.name;
}

/** The controls Tab can reach; of a radio group that is the checked radio, or the first when none is checked. */
function tabStops(panel: HTMLElement): HTMLElement[] {
  const controls = [...panel.querySelectorAll<HTMLElement>(CONTROLS)].filter((element) => element.tabIndex >= 0 && !element.matches(":disabled"));
  return controls.filter((element) => {
    const group = controls.filter((other) => sameGroup(element, other));
    return group.length === 0 || element === (group.find((radio) => radio.matches(":checked")) ?? group[0]);
  });
}

/** Leaves Tab to the browser while there is another stop ahead in the dialog; otherwise goes round, or back in. */
function keepTabInside(event: KeyboardEvent, panel: HTMLElement): void {
  const stops = tabStops(panel);
  const active = document.activeElement;
  const ahead = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  if (panel.contains(active) && stops.some((stop) => !sameGroup(active, stop) && active !== null && (active.compareDocumentPosition(stop) & ahead) !== 0)) return;
  event.preventDefault();
  (stops[event.shiftKey ? stops.length - 1 : 0] ?? panel).focus();
}

/**
 * The one way to make a modal dialog. Spread the result on the panel element: it carries the dialog role and
 * everything the keyboard needs. Focus moves in on open and back to the opener on close, Tab stays inside also
 * when the focused control was disabled, Escape closes only the topmost dialog, and the page behind stays still.
 * Render the component only while the dialog is open.
 */
export function useDialog({ onClose, busy = false, initialFocus, fallbackFocus }: DialogOptions) {
  const panel = useRef<HTMLDivElement>(null);
  const latest = useRef({ onClose, busy, fallbackFocus });

  useEffect(() => {
    latest.current = { onClose, busy, fallbackFocus };
  });

  useEffect(() => {
    const node = panel.current;
    if (!node) return;
    const opener = takeOpener();
    (initialFocus?.current ?? node.querySelector<HTMLElement>("[data-autofocus]") ?? tabStops(node)[0] ?? node).focus();

    const dialog = Symbol("dialog");
    if (openDialogs.length === 0) {
      pageOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    openDialogs.push(dialog);

    const onKey = (event: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== dialog) return;
      if (event.key === "Escape") {
        // A menu or shortcut behind the dialog must not react to the same key.
        event.preventDefault();
        event.stopPropagation();
        if (!latest.current.busy) latest.current.onClose();
      } else if (event.key === "Tab") {
        keepTabInside(event, node);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      openDialogs.splice(openDialogs.indexOf(dialog), 1);
      if (openDialogs.length === 0) document.body.style.overflow = pageOverflow;
      (opener?.isConnected ? opener : latest.current.fallbackFocus?.())?.focus();
    };
  }, [initialFocus]);

  return { ref: panel, role: "dialog", "aria-modal": true, tabIndex: -1 } as const;
}
