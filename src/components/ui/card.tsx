import * as React from "react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("rounded-xl bg-surface p-4 text-foreground shadow-border", className)}
      {...props}
    />
  );
}
