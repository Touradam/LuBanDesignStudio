import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-colors disabled:pointer-events-none disabled:opacity-35",
  {
    variants: {
      variant: {
        default: "bg-ink text-white hover:bg-slate-700",
        outline: "border border-line bg-white hover:bg-muted",
        ghost: "hover:bg-muted",
        active: "bg-accent-soft text-accent-ink",
        accent: "bg-accent text-white hover:bg-orange-700",
      },
      size: { default: "h-9 px-3", sm: "h-8 px-2.5", icon: "size-8", tiny: "size-6" },
    },
    defaultVariants: { variant: "ghost", size: "default" },
  },
);
export function Button({ className, variant, size, type = "button", ...props }:
  ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return <button type={type} data-slot="button" className={buttonVariants({ variant, size, className })} {...props} />;
}
