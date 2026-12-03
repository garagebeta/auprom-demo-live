import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium tracking-wide",
  {
    variants: {
      tone: {
        default: "bg-surface-2 text-foreground",
        muted: "bg-surface-2 text-muted",
        ok: "bg-ok/12 text-ok",
        warn: "bg-warn/14 text-warn",
        danger: "bg-danger/12 text-danger",
        info: "bg-info/12 text-info",
        primary: "bg-primary text-primary-foreground",
      },
    },
    defaultVariants: { tone: "default" },
  },
);

export function Badge({
  className,
  tone,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
