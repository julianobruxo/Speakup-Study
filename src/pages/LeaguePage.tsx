import { useEffect, useState } from "react";
import { AppShell, PageHeader } from "../components/AppShell";
import { fetchGlobalWeeklyStandings } from "../services/firebase/leaderboardSync";
import {
  getLeagueStandings,
  getWeekRemaining,
  sanitizeAvatarTone,
  type LeagueStanding,
} from "../services/progress/engagement";
import {
  getLeagueTierProgress,
  LEAGUE_TIERS,
} from "../services/progress/leagues";
import { useEngagement } from "../services/progress/useEngagement";
import "../styles/dashboard.css";

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "E";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export default function LeaguePage() {
  const { snapshot } = useEngagement();
  const localStandings = snapshot ? getLeagueStandings(snapshot) : [];
  const [liveState, setLiveState] = useState<{
    standings: LeagueStanding[];
    mode: "live" | "local";
    realPlayerCount: number;
    outsideTopLimit: boolean;
  } | null>(null);

  const weeklyXp = snapshot?.state.weeklyXp ?? 0;
  const weekKey = snapshot?.state.league.weekKey ?? "";
  const displayName = snapshot?.profile.displayName ?? "";
  const avatarId = snapshot?.profile.avatarId ?? "fox";
  const avatarTone = snapshot?.profile.avatarTone ?? "cyan";

  useEffect(() => {
    if (!snapshot) return;
    let active = true;
    const fallback = getLeagueStandings(snapshot);
    void fetchGlobalWeeklyStandings(snapshot, fallback).then((result) => {
      if (!active) return;
      setLiveState(result);
    });
    return () => {
      active = false;
    };
  }, [snapshot, weeklyXp, weekKey, displayName, avatarId, avatarTone]);

  const standings = liveState?.standings ?? localStandings;
  const mode = liveState?.mode ?? "local";
  const realPlayerCount = liveState?.realPlayerCount ?? 0;
  const outsideTopLimit = liveState?.outsideTopLimit ?? false;
  const tierProgress = getLeagueTierProgress(weeklyXp);

  return (
    <AppShell activeNav="home" className="dash-page league-page">
      <PageHeader backTo="/" title="Sua liga" />

      <section className="surface-card dash-section" aria-label="Divisão semanal">
        <div className="dash-section-head">
          <div>
            <h2 className="dash-section-title">{tierProgress.tier.name}</h2>
            <p className="dash-section-subtitle">
              {tierProgress.nextTier && tierProgress.xpNeededForNext !== null
                ? `Faltam ${tierProgress.xpNeededForNext.toLocaleString("pt-BR")} XP nesta semana para alcançar ${tierProgress.nextTier.name}.`
                : "Você alcançou a divisão máxima desta semana!"}
            </p>
          </div>
          <span className="pill-tag pill-tag--blue tabular-nums">
            {getWeekRemaining()}
          </span>
        </div>

        <div
          aria-label={`Progresso na ${tierProgress.tier.name}: ${tierProgress.percentage}%`}
          className="progress-track"
        >
          <div
            className="progress-fill"
            style={{ width: `${tierProgress.percentage}%` }}
          />
        </div>

        <div className="league-tiers-strip" role="list" aria-label="Divisões da liga">
          {LEAGUE_TIERS.map((item) => {
            const isCurrent = item.id === tierProgress.tier.id;
            return (
              <div
                className={`league-tier-chip ${isCurrent ? "is-current" : ""}`}
                key={item.id}
                role="listitem"
                style={
                  isCurrent
                    ? { background: item.surfaceBg, borderColor: item.borderColor }
                    : undefined
                }
              >
                <strong>{item.shortName}</strong>
                <span className="tabular-nums">
                  {item.minXp.toLocaleString("pt-BR")}+ XP
                </span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="surface-card dash-league" aria-label="Ranking semanal">
        <div className="dash-league__head">
          <div>
            <h2 className="dash-section-title">Ranking semanal</h2>
            <p className="dash-section-subtitle">
              Ciclo global (America/Sao_Paulo) · encerra domingo às 23:59
            </p>
          </div>
          <span className="pill-tag tabular-nums">
            {weeklyXp.toLocaleString("pt-BR")} XP
          </span>
        </div>

        <div className="dash-league__cols">
          <span>Participante</span>
          <span>XP na semana</span>
        </div>

        <div className="dash-league__list">
          {standings.map((item, idx) => {
            const rank = idx + 1;
            const isOutside = item.isPlayer && outsideTopLimit;
            const medalClass = isOutside
              ? "medal-badge--plain"
              : rank === 1
                ? "medal-badge--gold"
                : rank === 2
                  ? "medal-badge--silver"
                  : rank === 3
                    ? "medal-badge--bronze"
                    : "medal-badge--plain";
            const safeTone = sanitizeAvatarTone(item.tone);

            return (
              <div
                className={`dash-league__row ${
                  item.isPlayer || (!outsideTopLimit && rank === 1)
                    ? "is-highlighted"
                    : ""
                }`}
                key={item.id}
              >
                <span className={`medal-badge ${medalClass}`}>
                  {isOutside ? "25+" : rank}
                </span>
                <span
                  aria-hidden="true"
                  className={`dash-avatar dash-avatar--${safeTone}`}
                >
                  {getInitials(item.name)}
                </span>
                <span className="dash-league__name">
                  {item.name}
                  {item.isPlayer && (
                    <span className="dash-league__you">Você</span>
                  )}
                </span>
                <span className="dash-league__pts tabular-nums">
                  {item.xp.toLocaleString("pt-BR")}
                </span>
              </div>
            );
          })}
        </div>

        <p className="dash-league__note">
          {mode === "live"
            ? realPlayerCount < 10
              ? `Ranking global ativo (${realPlayerCount} aluno${realPlayerCount === 1 ? "" : "s"} nesta semana · liga completada até 10 vagas).`
              : `Ranking global semanal com ${realPlayerCount} alunos ativos.`
            : "Modo local/offline — seu XP sincroniza automaticamente ao reconectar."}
        </p>
      </section>
    </AppShell>
  );
}
