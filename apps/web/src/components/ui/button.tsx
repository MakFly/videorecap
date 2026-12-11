import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";
import { cn } from "../../lib/utils.ts";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 text-[13px] font-medium whitespace-nowrap transition-[background-color,color,box-shadow,transform] duration-[180ms] ease-out-quint outline-none active:scale-[0.98] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // affectUI "Browse library": white pill with a two-stop gradient.
        default:
          "rounded-full bg-[linear-gradient(#fff,#ececef)] text-primary-foreground shadow-[0_0_0_1px_rgb(0_0_0/0.6),0_2px_4px_0_rgb(0_0_0/0.1)] hover:bg-[linear-gradient(#f4f4f5,#e2e2e6)]",
        destructive: "rounded-md bg-destructive-soft text-destructive hover:bg-destructive/25",
        outline:
          // affectUI "Stop": raised tool button.
          "rounded-md bg-card text-foreground shadow-card hover:shadow-pop",
        secondary: "rounded-full bg-white/5 text-foreground hover:bg-white/10",
        ghost: "rounded-md text-text hover:bg-fill hover:text-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 text-[13.5px]",
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 px-3",
        lg: "h-11 px-6 text-[15px]",
        icon: "size-9",
        "icon-xs": "size-7 rounded-md [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
