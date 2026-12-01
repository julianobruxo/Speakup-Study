import type { ReactNode } from "react";

export type IconName =
  | "arrow-left"
  | "book"
  | "chart"
  | "check"
  | "chevron-down"
  | "chevron-left"
  | "chevron-right"
  | "clock"
  | "close"
  | "game"
  | "graduation-cap"
  | "grid"
  | "heart"
  | "home"
  | "lock"
  | "refresh"
  | "settings"
  | "shop"
  | "sparkles"
  | "trophy"
  | "user"
  | "volume"
  | "volume-off";

interface AppIconProps {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
}

const paths: Record<IconName, ReactNode> = {
  "arrow-left": <path d="m15 18-6-6 6-6M9 12h10" />,
  book: (
    <>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" />
    </>
  ),
  chart: <path d="M5 19V11M12 19V5M19 19v-8" />,
  check: <path d="m5 12 4 4L19 6" />,
  "chevron-down": <path d="m6 9 6 6 6-6" />,
  "chevron-left": <path d="m15 18-6-6 6-6" />,
  "chevron-right": <path d="m9 18 6-6-6-6" />,
  clock: (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2 2M9 2h6" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
  game: (
    <>
      <path d="M8 12h4M10 10v4" />
      <path d="M15 13h.01M18 11h.01" />
      <path d="M7 7h10a4 4 0 0 1 3.8 5.2l-1.4 4.4a2 2 0 0 1-3.3.8L14.5 16h-5l-1.6 1.4a2 2 0 0 1-3.3-.8l-1.4-4.4A4 4 0 0 1 7 7Z" />
    </>
  ),
  "graduation-cap": (
    <>
      <path d="M22 10 12 5 2 10l10 5 10-5Z" />
      <path d="M6 12v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5" />
      <path d="M22 10v5" />
    </>
  ),
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="2" />
      <rect x="14" y="3" width="7" height="7" rx="2" />
      <rect x="3" y="14" width="7" height="7" rx="2" />
      <rect x="14" y="14" width="7" height="7" rx="2" />
    </>
  ),
  heart: (
    <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
  ),
  home: (
    <>
      <path d="m3 11 9-8 9 8" />
      <path d="M5 10v10h14V10M9 20v-6h6v6" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>
  ),
  refresh: (
    <path d="M20 7h-5V2M4 17h5v5M19 12a7 7 0 0 0-12-5l-2 2M5 12a7 7 0 0 0 12 5l2-2" />
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </>
  ),
  shop: (
    <>
      <path d="M6 8h12l1 12H5L6 8Z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    </>
  ),
  sparkles: (
    <path d="m12 3 1.3 3.7L17 8l-3.7 1.3L12 13l-1.3-3.7L7 8l3.7-1.3L12 3ZM5 14l.8 2.2L8 17l-2.2.8L5 20l-.8-2.2L2 17l2.2-.8L5 14ZM19 13l.6 1.4L21 15l-1.4.6L19 17l-.6-1.4L17 15l1.4-.6L19 13Z" />
  ),
  trophy: (
    <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4v2a4 4 0 0 0 4 4M17 6h3v2a4 4 0 0 1-4 4" />
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  volume: (
    <path d="M11 5 6 9H2v6h4l5 4V5ZM15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12" />
  ),
  "volume-off": (
    <path d="M11 5 6 9H2v6h4l5 4V5ZM16 10l5 5M21 10l-5 5" />
  ),
};

export default function AppIcon({
  name,
  size = 22,
  strokeWidth = 1.85,
  className,
}: AppIconProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={strokeWidth}
      viewBox="0 0 24 24"
      width={size}
    >
      {paths[name]}
    </svg>
  );
}

/* ==========================================================================
   16-Bit GBA Pixel Art Brand, Navigation & Gamification Icons (/ui/pixel/*.png)
   ========================================================================== */

type NavPixelIconId = "home" | "study" | "shop" | "progress";

function getNavIconSrc(id: NavPixelIconId, active: boolean): string {
  switch (id) {
    case "home":
      return "/ui/pixel/nav-home.png";
    case "study":
      return active
        ? "/ui/pixel/nav-study-active.png"
        : "/ui/pixel/nav-study.png";
    case "shop":
      return active
        ? "/ui/pixel/nav-shop-active.png"
        : "/ui/pixel/nav-shop.png";
    case "progress":
      return "/ui/pixel/nav-progress.png";
  }
}

function PixelAssetIcon({
  src,
  width,
  height,
}: {
  src: string;
  width: number;
  height: number;
}) {
  return (
    <img
      alt=""
      aria-hidden="true"
      className="pixel-ui-icon"
      height={height}
      src={src}
      style={{ imageRendering: "pixelated", objectFit: "contain" }}
      width={width}
    />
  );
}

export function BrandMegaphoneIcon({ size = 32 }: { size?: number }) {
  return (
    <PixelAssetIcon
      height={size}
      src="/ui/pixel/megaphone.png"
      width={size}
    />
  );
}

export function SidebarNavIcon({
  id,
  active = false,
  size = 24,
}: {
  id: "home" | "study" | "shop" | "progress" | "profile" | "games";
  active?: boolean;
  size?: number;
}) {
  if (id === "home" || id === "study" || id === "shop" || id === "progress") {
    return (
      <PixelAssetIcon
        height={size}
        src={getNavIconSrc(id, active)}
        width={size}
      />
    );
  }

  if (id === "profile") {
    return <AppIcon name="user" size={size - 2} />;
  }

  return <AppIcon name="game" size={size - 2} />;
}

export function StreakFlameIcon({ size = 28 }: { size?: number }) {
  return (
    <PixelAssetIcon
      height={Math.round((size * 32) / 28)}
      src="/ui/pixel/streak-flame.png"
      width={size}
    />
  );
}

export function MobileTabIcon({
  id,
  active = false,
  size = 24,
}: {
  id: "study" | "home" | "shop" | "progress" | "profile";
  active?: boolean;
  size?: number;
}) {
  if (id === "profile") {
    return (
      <AppIcon
        name="user"
        size={size}
        strokeWidth={active ? 2.1 : 1.75}
      />
    );
  }

  return (
    <PixelAssetIcon
      height={size}
      src={getNavIconSrc(id, active)}
      width={size}
    />
  );
}
