import { useEffect } from "react";

const INK = "#0A1736";
const GOLD_BRIGHT = "#FFF5A8";
const GOLD_LIGHT = "#FFE875";
const GOLD_BASE = "#FFD43B";
const GOLD_SHADE = "#F7B519";
const GOLD_DEEP = "#D9820B";

const COIN_STYLE_ID = "speakup-coin-sprite-styles";
const COIN_SPRITE_CSS = `
@keyframes speakup-coin-spin {
  from {
    transform: translate3d(0, 0, 0);
  }
  to {
    transform: translate3d(-100%, 0, 0);
  }
}

.coin-sprite-anim {
  animation: speakup-coin-spin 0.68s steps(4, end) infinite;
  will-change: transform;
}

html[data-animations="off"] .coin-sprite-anim {
  animation: none !important;
  transform: translate3d(0, 0, 0) !important;
}

@media (prefers-reduced-motion: reduce) {
  .coin-sprite-anim {
    animation: none !important;
    transform: translate3d(0, 0, 0) !important;
  }
}
`;

function ensureCoinSpriteStyles(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(COIN_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = COIN_STYLE_ID;
  style.textContent = COIN_SPRITE_CSS;
  document.head.appendChild(style);
}

interface SpinningCoinProps {
  size?: number;
  className?: string;
  animated?: boolean;
}

export default function SpinningCoin({
  size = 20,
  className = "",
  animated = true,
}: SpinningCoinProps) {
  useEffect(() => {
    if (animated) ensureCoinSpriteStyles();
  }, [animated]);

  if (!animated) {
    return (
      <img
        alt=""
        aria-hidden="true"
        className={`pixel-ui-icon ${className}`.trim()}
        height={size}
        src="/ui/pixel/coin.png"
        style={{
          display: "inline-block",
          verticalAlign: "middle",
          flexShrink: 0,
          imageRendering: "pixelated",
          objectFit: "contain",
        }}
        width={size}
      />
    );
  }

  return (
    <span
      className={className}
      aria-hidden="true"
      style={{
        display: "inline-block",
        width: size,
        height: size,
        overflow: "hidden",
        verticalAlign: "middle",
        flexShrink: 0,
        lineHeight: 0,
      }}
    >
      <svg
        viewBox="0 0 64 16"
        shapeRendering="crispEdges"
        className="coin-sprite-anim"
        style={{
          display: "block",
          width: "400%",
          height: "100%",
          maxWidth: "none",
          imageRendering: "pixelated",
        }}
      >
        {/* ── Frame 0 (x: 0..16): Full Front Golden Coin ── */}
        <g data-frame="0">
          <rect x={5} y={1} width={6} height={14} fill={INK} />
          <rect x={3} y={2} width={10} height={12} fill={INK} />
          <rect x={2} y={4} width={12} height={8} fill={INK} />

          {/* Gold body */}
          <rect x={5} y={2} width={6} height={12} fill={GOLD_BASE} />
          <rect x={4} y={3} width={8} height={10} fill={GOLD_BASE} />
          <rect x={3} y={4} width={10} height={8} fill={GOLD_BASE} />

          {/* Top-left bright specular gleam */}
          <rect x={5} y={2} width={5} height={1} fill={GOLD_BRIGHT} />
          <rect x={4} y={3} width={2} height={2} fill={GOLD_BRIGHT} />
          <rect x={3} y={4} width={1} height={6} fill={GOLD_LIGHT} />

          {/* Bottom-right rim shading */}
          <rect x={12} y={4} width={1} height={8} fill={GOLD_SHADE} />
          <rect x={11} y={11} width={1} height={2} fill={GOLD_SHADE} />
          <rect x={5} y={13} width={6} height={1} fill={GOLD_SHADE} />

          {/* Iconic embossed vertical shine slot */}
          <rect x={7} y={4} width={1} height={8} fill={GOLD_BRIGHT} />
          <rect x={8} y={4} width={1} height={8} fill={GOLD_SHADE} />
          <rect x={7} y={11} width={2} height={1} fill={GOLD_SHADE} />
        </g>

        {/* ── Frame 1 (x: 16..32): 3/4 Right Turn ── */}
        <g data-frame="1">
          <rect x={22} y={1} width={4} height={14} fill={INK} />
          <rect x={21} y={2} width={6} height={12} fill={INK} />
          <rect x={20} y={4} width={8} height={8} fill={INK} />

          {/* Face fill */}
          <rect x={22} y={2} width={3} height={12} fill={GOLD_BASE} />
          <rect x={21} y={4} width={4} height={8} fill={GOLD_BASE} />
          <rect x={22} y={2} width={2} height={1} fill={GOLD_BRIGHT} />
          <rect x={21} y={4} width={1} height={7} fill={GOLD_BRIGHT} />

          {/* Embossed vertical center */}
          <rect x={23} y={4} width={1} height={8} fill={GOLD_LIGHT} />
          <rect x={24} y={4} width={1} height={8} fill={GOLD_SHADE} />

          {/* 3D thick right edge */}
          <rect x={25} y={2} width={1} height={12} fill={GOLD_SHADE} />
          <rect x={26} y={4} width={1} height={8} fill={GOLD_DEEP} />
        </g>

        {/* ── Frame 2 (x: 32..48): Thin Edge ── */}
        <g data-frame="2">
          <rect x={39} y={1} width={2} height={14} fill={INK} />
          <rect x={38} y={2} width={4} height={12} fill={INK} />

          {/* Edge gold glint */}
          <rect x={39} y={2} width={2} height={12} fill={GOLD_BASE} />
          <rect x={39} y={3} width={1} height={4} fill={GOLD_BRIGHT} />
          <rect x={39} y={7} width={1} height={3} fill={GOLD_LIGHT} />
          <rect x={40} y={2} width={1} height={12} fill={GOLD_SHADE} />
          <rect x={40} y={11} width={1} height={3} fill={GOLD_DEEP} />
        </g>

        {/* ── Frame 3 (x: 48..64): 3/4 Left Turn ── */}
        <g data-frame="3">
          <rect x={54} y={1} width={4} height={14} fill={INK} />
          <rect x={53} y={2} width={6} height={12} fill={INK} />
          <rect x={52} y={4} width={8} height={8} fill={INK} />

          {/* 3D thick left edge */}
          <rect x={53} y={4} width={1} height={8} fill={GOLD_DEEP} />
          <rect x={54} y={2} width={1} height={12} fill={GOLD_SHADE} />

          {/* Face fill */}
          <rect x={55} y={2} width={3} height={12} fill={GOLD_BASE} />
          <rect x={55} y={4} width={4} height={8} fill={GOLD_BASE} />

          {/* Embossed vertical center */}
          <rect x={56} y={4} width={1} height={8} fill={GOLD_BRIGHT} />
          <rect x={57} y={4} width={1} height={8} fill={GOLD_SHADE} />

          {/* Right face glint */}
          <rect x={56} y={2} width={2} height={1} fill={GOLD_BRIGHT} />
          <rect x={58} y={4} width={1} height={6} fill={GOLD_LIGHT} />
        </g>
      </svg>
    </span>
  );
}
