"use client";

import { useId, type ReactNode } from "react";

import { useDialog } from "../../_ui/dialog";
import { CloseIcon } from "./icons";

interface DrawerProps {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * Modal side panel for item details (keyboard and focus: useDialog). The backdrop closes it too.
 */
export function Drawer({ open, ...panel }: DrawerProps & { open: boolean }) {
  return open ? <DrawerPanel {...panel} /> : null;
}

function DrawerPanel({ title, subtitle, onClose, children, footer }: DrawerProps) {
  const titleId = useId();
  const dialog = useDialog({ onClose });

  return (
    <div className="admDrawerOverlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <aside {...dialog} aria-labelledby={titleId} className="admDrawer">
        <div className="admDrawerHeader">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button aria-label="Close details" className="admIconBtn" onClick={onClose} type="button"><CloseIcon /></button>
        </div>
        <div className="admDrawerBody">{children}</div>
        {footer && <div className="admDrawerFooter">{footer}</div>}
      </aside>
    </div>
  );
}
