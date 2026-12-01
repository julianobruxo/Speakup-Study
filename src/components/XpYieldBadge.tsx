import { applyMonthlyXpDecay } from "../services/progress/engagement";

export function formatXpToast(baseXp: number, multiplier: number): string {
  const awarded = applyMonthlyXpDecay(baseXp, multiplier);
  if (awarded <= 0) return "0 XP (limite mensal)";
  const pct = Math.round(multiplier * 100);
  return pct < 100 ? `+${awarded} XP (${pct}%)` : `+${awarded} XP`;
}

export default function XpYieldBadge({
  className = "",
  percent,
}: {
  className?: string;
  percent: 100 | 50 | 25 | 10 | 0;
}) {
  const tone =
    percent === 100
      ? "full"
      : percent === 50
        ? "half"
        : percent > 0
          ? "low"
          : "zero";

  return (
    <span
      className={`xp-yield-pill xp-yield-pill--${tone} tabular-nums ${className}`.trim()}
      title={
        percent === 0
          ? "Limite mensal de XP atingido nesta atividade (reinicia no próximo mês)"
          : `Esta atividade rende ${percent}% de XP nesta rodada (ciclo mensal)`
      }
    >
      {percent}% XP
    </span>
  );
}
