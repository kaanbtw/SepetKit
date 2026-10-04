import { Button as HeroButton } from "@heroui/react";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva("inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50", { variants: { variant: { default: "bg-primary text-primary-foreground", destructive: "bg-destructive text-white", outline: "border border-border bg-secondary text-secondary-foreground", secondary: "bg-secondary text-secondary-foreground", ghost: "bg-transparent text-secondary-foreground", link: "text-primary underline-offset-4 hover:underline" }, size: { default: "min-h-11 px-4 py-2", xs: "min-h-11 px-2 text-xs", sm: "min-h-11 px-3", lg: "min-h-12 px-6", icon: "size-11", "icon-xs": "size-11", "icon-sm": "size-11", "icon-lg": "size-12" } }, defaultVariants: { variant: "default", size: "default" } });
function Button({ className, variant = "default", size = "default", disabled, ...props }: Omit<ComponentProps<typeof HeroButton>, "variant" | "size" | "isDisabled"> & VariantProps<typeof buttonVariants> & { disabled?: boolean }) {
  return <HeroButton {...props} isDisabled={disabled} variant={variant === "destructive" ? "danger" : variant === "default" ? "primary" : variant === "ghost" || variant === "link" ? "ghost" : "secondary"} data-slot="button" data-variant={variant} data-size={size} className={cn(buttonVariants({ variant, size, className }))} />;
}
export { Button };
