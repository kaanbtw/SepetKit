import { HugeiconsIcon } from "@hugeicons/react";
import { CheckmarkCircle01Icon, CircleIcon } from "@hugeicons/core-free-icons";
import { Badge } from "@/components/ui/badge";

export function StatusBadge({ verified, label }: { verified: boolean; label: string }) {
  return (
    <Badge
      variant="secondary"
      className={verified ? "bg-success-soft text-success-foreground" : undefined}
    >
      <HugeiconsIcon icon={verified ? CheckmarkCircle01Icon : CircleIcon} data-icon="inline-start" strokeWidth={1.75} aria-hidden="true" />
      {label}
    </Badge>
  );
}
