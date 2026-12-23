"use client";

import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";

/**
 * App-wide toaster. Toasts reuse the frosted `surface-glass` used by menus and
 * popovers so feedback looks like the rest of the floating UI.
 */
function Toaster(props: ToasterProps) {
  const { resolvedTheme = "system" } = useTheme();

  return (
    <Sonner
      theme={resolvedTheme as ToasterProps["theme"]}
      position="bottom-right"
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "surface-glass text-popover-foreground rounded-menu flex w-full items-start gap-3 p-4 text-sm sm:w-(--width)",
          content: "flex min-w-0 flex-1 flex-col gap-0.5",
          title: "font-medium leading-5",
          description: "text-muted-foreground leading-5 text-pretty",
          icon: "mt-0.5 flex size-4 shrink-0 items-center justify-center",
          error: "[&_[data-icon]]:text-destructive",
          warning: "[&_[data-icon]]:text-amber-500",
          success: "[&_[data-icon]]:text-emerald-500",
          closeButton:
            "bg-popover! text-muted-foreground! hover:text-foreground! border-foreground/10!",
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
