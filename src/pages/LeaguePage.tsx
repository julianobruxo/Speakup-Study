import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AppShell, PageHeader } from "../components/AppShell";
import PixelAvatar from "../components/PixelAvatar";
import type { AvatarLoadout } from "../content/avatars/catalog";
import {
  fetchFrozenMonthlyTop5,
  fetchGlobalMonthlyStandings,
  fetchGlobalWeeklyStandings,
  type MonthlyHallOfFameResult,
  type MonthlyStandingsResult,
} from "../services/firebase/leaderboardSync";
import {
  formatMonthLabelPtBr,
  getLeagueStandings,
  getMonthKey,
  getMonthRemaining,
  getPreviousMonthKey,
  getWeekRemaining,
  type LeagueStanding,
} from "../services/progress/engagement";
import {
  getLeagueAvatarBackdrop,
  resolveLeagueParticipantAvatar,
} from "../services/progress/leagueAvatars";
import {
  getLeagueTierProgress,
  LEAGUE_TIERS,
} from "../services/progress/leagues";
import { useAvatarWallet } from "../services/progress/useAvatarWallet";
import { useEngagement } from "../services/progress/useEngagement";
import "../styles/dashboard.css";

type LeagueTab = "semanal" | "mensal";

function LeagueAvatarChip({
  item,
  playerEquipped,
  playerPending = false,
}: {
  item: LeagueStanding;
  playerEquipped?: AvatarLoadout | null;
  /** The player's wallet is still on its first read: keep the box, hide the placeholder avatar. */
  playerPending?: boolean;
}) {
  const loadout = resolveLeagueParticipantAvatar(item, playerEquipped);
  const backdrop = getLeagueAvatarBackdrop(item);

  return (
    <span
      aria-hidden="true"
      className={`league-avatar-chip ${item.isPlayer ? "is-player" : ""}`}
      style={{ backgroundColor: backdrop }}
    >
      <PixelAvatar
        className={`pixel-avatar-frame${item.isPlayer && playerPending ? " pixel-avatar--pending" : ""}`}
        headshot
        loadout={loadout}
        size={36}
      />
    </span>
  );
}

export default function LeaguePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab: LeagueTab =
    searchParams.get("tab") === "mensal" ? "mensal" : "semanal";
  const [activeTab, setActiveTab] = useState<LeagueTab>(initialTab);

  const { snapshot } = useEngagement();
  const { wallet, loading: walletLoading } = useAvatarWallet();
  const localStandings = snapshot ? getLeagueStandings(snapshot) : [];
  const [liveState, setLiveState] = useState<{
    standings: LeagueStanding[];
    mode: "live" | "local";
    realPlayerCount: number;
    outsideTopLimit: boolean;
  } | null>(null);
  const [monthlyState, setMonthlyState] =
    useState<MonthlyStandingsResult | null>(null);
  const [hallOfFame, setHallOfFame] = useState<MonthlyHallOfFameResult | null>(
    null,
  );

  const weeklyXp = snapshot?.state.weeklyXp ?? 0;
  const weekKey = snapshot?.state.league.weekKey ?? "";
  const monthlyXp = snapshot?.state.monthlyXp ?? 0;
  const currentMonthKey = snapshot?.state.monthKey || getMonthKey();
  const prevMonthKey = getPreviousMonthKey(currentMonthKey);
  const displayName = snapshot?.profile.displayName ?? "";
  const avatarId = snapshot?.profile.avatarId ?? "fox";
  const avatarTone = snapshot?.profile.avatarTone ?? "cyan";
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  useEffect(() => {
    const currentSnapshot = snapshotRef.current;
    if (activeTab !== "semanal" || !weekKey || !currentSnapshot) return;
    let active = true;
    const fallback = getLeagueStandings(currentSnapshot);
    void fetchGlobalWeeklyStandings(currentSnapshot, fallback).then((result) => {
      if (!active) return;
      setLiveState(result);
    });
    return () => {
      active = false;
    };
  }, [activeTab, weeklyXp, weekKey, displayName, avatarId, avatarTone]);

  useEffect(() => {
    const currentSnapshot = snapshotRef.current;
    if (activeTab !== "mensal" || !weekKey || !currentSnapshot) return;
    let active = true;
    void fetchGlobalMonthlyStandings(currentSnapshot, currentMonthKey).then(
      (result) => {
        if (!active) return;
        setMonthlyState(result);
      },
    );
    void fetchFrozenMonthlyTop5(prevMonthKey).then((result) => {
      if (!active) return;
      setHallOfFame(result);
    });
    return () => {
      active = false;
    };
  }, [
    activeTab,
    weekKey,
    monthlyXp,
    currentMonthKey,
    prevMonthKey,
    displayName,
    avatarId,
    avatarTone,
  ]);

  function selectTab(tab: LeagueTab) {
    setActiveTab(tab);
    if (tab === "mensal") {
      setSearchParams({ tab: "mensal" }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  }

  const standings = liveState?.standings ?? localStandings;
  const mode = liveState?.mode ?? "local";
  const realPlayerCount = liveState?.realPlayerCount ?? 0;
  const outsideTopLimit = liveState?.outsideTopLimit ?? false;
  const tierProgress = getLeagueTierProgress(weeklyXp);

  const monthlyStandings = monthlyState?.standings ?? [];
  const monthlyMode = monthlyState?.mode ?? "local";
  const monthlyOutsideTopLimit = monthlyState?.outsideTopLimit ?? false;
  const hofEntries = hallOfFame?.entries ?? [];

  return (
    <AppShell activeNav="home" className="dash-page league-page">
      <PageHeader backTo="/" title="Sua liga" />

      <div
        aria-label="Tipo de ranking"
        className="league-mode-tabs"
        role="tablist"
      >
        <button
          aria-selected={activeTab === "semanal"}
          className={`league-mode-tab ${activeTab === "semanal" ? "is-active" : ""}`}
          onClick={() => selectTab("semanal")}
          role="tab"
          type="button"
        >
          Semanal
        </button>
        <button
          aria-selected={activeTab === "mensal"}
          className={`league-mode-tab ${activeTab === "mensal" ? "is-active" : ""}`}
          onClick={() => selectTab("mensal")}
          role="tab"
          type="button"
        >
          Mensal · Prêmios
        </button>
      </div>

      {activeTab === "semanal" ? (
        <>
          <section
            className="surface-card dash-section"
            aria-label="Divisão semanal"
          >
            <div className="dash-section-head">
              <div>
                <h2 className="dash-section-title">{tierProgress.tier.name}</h2>
                <p className="dash-section-subtitle">
                  {tierProgress.nextTier &&
                  tierProgress.xpNeededForNext !== null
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

            <div
              className="league-tiers-strip"
              role="list"
              aria-label="Divisões da liga"
            >
              {LEAGUE_TIERS.map((item) => {
                const isCurrent = item.id === tierProgress.tier.id;
                return (
                  <div
                    className={`league-tier-chip ${isCurrent ? "is-current" : ""}`}
                    key={item.id}
                    role="listitem"
                    style={
                      isCurrent
                        ? {
                            background: item.surfaceBg,
                            borderColor: item.borderColor,
                          }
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

          <section
            className="surface-card dash-league"
            aria-label="Ranking semanal"
          >
            <div className="dash-league__head">
              <div>
                <h2 className="dash-section-title">Ranking semanal</h2>
                <p className="dash-section-subtitle">
                  Ciclo global (America/Sao_Paulo) · encerra domingo às 23:59
                </p>
              </div>
              <span className="pill-tag pill-tag--amber tabular-nums">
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
                return (
                  <div
                    className={`dash-league__row ${
                      item.isPlayer ? "is-player" : ""
                    } ${
                      item.isPlayer || (!outsideTopLimit && rank === 1)
                        ? "is-highlighted"
                        : ""
                    }`}
                    key={item.id}
                  >
                    <span className={`medal-badge ${medalClass}`}>
                      {isOutside ? "25+" : rank}
                    </span>
                    <LeagueAvatarChip
                      item={item}
                      playerEquipped={wallet?.equipped}
                      playerPending={walletLoading}
                    />
                    <span className="dash-league__name">
                      <span className="dash-league__name-text">{item.name}</span>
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
        </>
      ) : (
        <>
          <section
            className="surface-card dash-league"
            aria-label="Ranking mensal de alunos reais"
          >
            <div className="dash-league__head">
              <div>
                <h2 className="dash-section-title dash-section-title--ui">
                  Liga Mensal · {formatMonthLabelPtBr(currentMonthKey)}
                </h2>
                <p className="dash-section-subtitle">
                  Somente alunos reais (sem bots) · encerra no último dia do mês
                  às 23:59 (SP)
                </p>
              </div>
              <div className="league-monthly-pills">
                <span className="pill-tag pill-tag--blue tabular-nums">
                  {getMonthRemaining()}
                </span>
                <span className="pill-tag pill-tag--amber tabular-nums">
                  {monthlyXp.toLocaleString("pt-BR")} XP
                </span>
              </div>
            </div>

            <div className="dash-league__cols">
              <span>Aluno (Top 5 concorre a prêmios)</span>
              <span>XP no mês</span>
            </div>

            <div className="dash-league__list">
              {monthlyStandings.length > 0 ? (
                monthlyStandings.map((item, idx) => {
                  const rank = idx + 1;
                  const isOutside = item.isPlayer && monthlyOutsideTopLimit;
                  const medalClass = isOutside
                    ? "medal-badge--plain"
                    : rank === 1
                      ? "medal-badge--gold"
                      : rank === 2
                        ? "medal-badge--silver"
                        : rank === 3
                          ? "medal-badge--bronze"
                          : "medal-badge--plain";
                  return (
                    <div
                      className={`dash-league__row ${
                        item.isPlayer ? "is-player" : ""
                      } ${
                        item.isPlayer || (!monthlyOutsideTopLimit && rank <= 5)
                          ? "is-highlighted"
                          : ""
                      }`}
                      data-is-bot="false"
                      key={item.id}
                    >
                      <span className={`medal-badge ${medalClass}`}>
                        {isOutside ? "25+" : rank}
                      </span>
                      <LeagueAvatarChip
                        item={item}
                        playerEquipped={wallet?.equipped}
                        playerPending={walletLoading}
                      />
                      <span className="dash-league__name">
                        <span className="dash-league__name-text">{item.name}</span>
                        {item.isPlayer && (
                          <span className="dash-league__you">Você</span>
                        )}
                      </span>
                      <span className="dash-league__pts tabular-nums">
                        {item.xp.toLocaleString("pt-BR")}
                      </span>
                    </div>
                  );
                })
              ) : (
                <p className="dash-league__note">
                  Conclua sua primeira atividade do mês para entrar no ranking
                  mensal (contas com 0 XP não entram no Top 5).
                </p>
              )}
            </div>

            <p className="dash-league__note">
              {monthlyMode === "live"
                ? `Ranking mensal ao vivo com ${monthlyStandings.length} aluno${monthlyStandings.length === 1 ? "" : "s"} real${monthlyStandings.length === 1 ? "" : "is"}. Em caso de empate, quem ganhou XP mais recentemente fica na frente.`
                : "Modo local/offline — exibindo apenas seu XP mensal (sem bots). Sincroniza automaticamente ao reconectar."}
            </p>
          </section>

          <section
            className="surface-card dash-league league-hof-card"
            aria-label="Hall da Fama — Top 5 do mês anterior"
          >
            <div className="dash-league__head">
              <div>
                <h2 className="dash-section-title dash-section-title--ui">
                  Hall da Fama · Top 5 ({formatMonthLabelPtBr(prevMonthKey)})
                </h2>
                <p className="dash-section-subtitle">
                  Resultado congelado do mês anterior · somente alunos reais
                </p>
              </div>
              <span className="pill-tag">Congelado</span>
            </div>

            {hofEntries.length > 0 ? (
              <div className="dash-league__list">
                {hofEntries.map((item, idx) => {
                  const rank = idx + 1;
                  const medalClass =
                    rank === 1
                      ? "medal-badge--gold"
                      : rank === 2
                        ? "medal-badge--silver"
                        : rank === 3
                          ? "medal-badge--bronze"
                          : "medal-badge--plain";
                  return (
                    <div
                      className={`dash-league__row ${
                        item.isPlayer ? "is-player" : ""
                      } ${
                        item.isPlayer || rank === 1 ? "is-highlighted" : ""
                      }`}
                      key={item.id}
                    >
                      <span className={`medal-badge ${medalClass}`}>
                        {rank}
                      </span>
                      <LeagueAvatarChip
                        item={item}
                        playerEquipped={wallet?.equipped}
                        playerPending={walletLoading}
                      />
                      <span className="dash-league__name">
                        <span className="dash-league__name-text">{item.name}</span>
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
            ) : (
              <p className="dash-league__note">
                {hallOfFame?.mode === "live"
                  ? `Ainda não há registros encerrados para ${formatMonthLabelPtBr(prevMonthKey)}.`
                  : "Conecte-se à internet para consultar o Top 5 congelado do mês anterior."}
              </p>
            )}
          </section>
        </>
      )}
    </AppShell>
  );
}
