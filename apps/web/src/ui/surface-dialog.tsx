import type { PropsWithChildren, ReactNode } from "react";
import { Modal } from "@heroui/react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";

export function SurfaceDialog({ open, onClose, title, description, icon, children, footer, busy = false, kind = "modal", className = "" }: PropsWithChildren<{
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  icon?: ReactNode;
  footer?: ReactNode;
  busy?: boolean;
  kind?: "modal" | "drawer";
  className?: string;
}>) {
  return <Modal isOpen={open} onOpenChange={value => { if (!value && !busy) onClose(); }}>
    <Modal.Backdrop className="dashboard-overlay-backdrop" isDismissable={!busy} isKeyboardDismissDisabled={busy}>
      <Modal.Container placement="center" className={`dashboard-overlay-container dashboard-overlay-container--${kind}`}>
        <Modal.Dialog className={`dashboard-dialog dashboard-dialog--${kind} ${className}`}>
          <Modal.Header className="dashboard-dialog-header">
            {icon && <span className="dashboard-dialog-icon" aria-hidden="true">{icon}</span>}
            <div><Modal.Heading>{title}</Modal.Heading>{description && <p className="dashboard-dialog-description">{description}</p>}</div>
            <Modal.CloseTrigger aria-label={`${title} penceresini kapat`} isDisabled={busy}><HugeiconsIcon icon={Cancel01Icon} size={20} aria-hidden="true" /></Modal.CloseTrigger>
          </Modal.Header>
          <Modal.Body className="dashboard-dialog-body">{children}</Modal.Body>
          {footer && <Modal.Footer className="dashboard-dialog-footer">{footer}</Modal.Footer>}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  </Modal>;
}
