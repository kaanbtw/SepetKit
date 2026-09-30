import { CircleCheck, CircleDashed } from "lucide-react";

// Adapted from Spectrum UI Status Badge (Apache-2.0): https://ui.spectrumhq.in/docs/status-badge
export function StatusBadge({ verified, label }: { verified: boolean; label: string }) {
  const Icon = verified ? CircleCheck : CircleDashed;
  return (
    <span className={`merchant-status-badge ${verified ? "merchant-status-badge--verified" : "merchant-status-badge--pending"}`}>
      <Icon size={14} strokeWidth={2} aria-hidden="true" />
      {label}
    </span>
  );
}
