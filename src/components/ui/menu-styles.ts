/**
 * Shared class names for every floating layer (Select, DropdownMenu, Popover,
 * Command) so they look and move the same.
 *
 * Geometry is concentric: rows are h-9 pills (radius 18px) inside a surface
 * with p-1, so the surface uses `rounded-menu` (18px + 4px = 22px).
 */

/** Enter/exit motion keyed off Radix `data-state` + `data-side`. */
export const floatingMotion =
  "origin-(--radix-popper-transform-origin) will-change-[opacity,transform] data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-open:duration-200 data-open:ease-out-soft data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-closed:duration-150 data-closed:ease-in-soft data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1";

/** Glass surface shared by menus, selects and popovers. */
export const floatingSurface =
  "surface-glass text-popover-foreground relative z-50 rounded-menu outline-hidden";

/** A single selectable row inside a floating surface. */
export const menuItem =
  "relative flex h-9 w-full cursor-default items-center gap-2.5 rounded-full px-3 text-sm outline-hidden transition-colors duration-150 select-none focus:bg-foreground/8 data-highlighted:bg-foreground/8 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground";

export const menuLabel =
  "text-muted-foreground px-3 pt-2 pb-1 text-xs font-medium";

export const menuSeparator = "bg-foreground/8 -mx-1 my-1 h-px";

/** Check/indicator slot pinned to the right of a row. */
export const menuIndicator =
  "pointer-events-none absolute right-3 flex size-4 items-center justify-center text-foreground animate-in fade-in-0 zoom-in-75 duration-150";
