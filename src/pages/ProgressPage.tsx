import { useEffect, useState, type ReactNode } from "react";
import { AppShell } from "../components/AppShell";
import {
  getSaoPauloDateParts,
  type AchievementId,
} from "../services/progress/engagement";
import { useEngagement } from "../services/progress/useEngagement";
import { useProgressSummary } from "../services/progress/useProgressSummary";
import {
  GRAMMAR_COURSE_PROGRESS_EVENT,
  readGrammarCourseProgress,
  summarizeGrammarCourseProgress,
} from "../services/progress/grammarCourseProgress";
import "../styles/dashboard.css";

interface AchievementMeta {
  id: AchievementId;
  tint: "amber" | "success" | "sky" | "purple";
  iconSrc: string;
  title: string;
  description: string;
  target: number;
}

const ACHIEVEMENTS: AchievementMeta[] = [
  {
    id: "first-step",
    tint: "amber",
    iconSrc: "/ui/home/sparkle.png",
    title: "Quebrou o gelo!",
    description: "Conclua sua primeira sessão e prove que o 'depois eu estudo' perdeu hoje",
    target: 1,
  },
  {
    id: "sharp-aim",
    tint: "success",
    iconSrc: "/ui/home/icon-target.png",
    title: "Sniper do Verb To Be",
    description: "Crave pelo menos 80% de precisão numa rodada — respeito máximo!",
    target: 80,
  },
  {
    id: "full-week",
    tint: "amber",
    iconSrc: "/ui/home/icon-flame.png",
    title: "Modo Gringo Ativado",
    description: "Mantenha 7 dias seguidos de estudo sem deixar a chama apagar",
    target: 7,
  },
  {
    id: "explorer",
    tint: "sky",
    iconSrc: "/ui/home/icon-book.png",
    title: "Mochileiro das Questões",
    description: "Desbrave 50 questões únicas pelo mapa do inglês",
    target: 50,
  },
  {
    id: "visual-vocabulary",
    tint: "purple",
    iconSrc: "/ui/home/icon-flashcards.png",
    title: "Memória de Elefante HD",
    description: "Vire e domine os 24 flashcards visuais de vocabulário",
    target: 24,
  },
  {
    id: "no-stumble",
    tint: "success",
    iconSrc: "/ui/home/icon-medal.png",
    title: "Liso que nem Quiabo",
    description: "Emende 10 acertos seguidos sem dar um único tropeço",
    target: 10,
  },
];

function AchievementIcon({
  src,
  unlocked,
}: {
  src: string;
  unlocked: boolean;
}) {
  return (
    <img
      alt=""
      aria-hidden="true"
      className={`dash-pixel-icon${unlocked ? "" : " dash-pixel-icon--locked"}`}
      height={26}
      src={src}
      width={26}
    />
  );
}

const METRIC_ICON_SRC: Record<"questions" | "accuracy" | "streak" | "sessions", string> = {
  questions: "/ui/home/icon-book.png",
  accuracy: "/ui/home/icon-target.png",
  streak: "/ui/home/icon-flame.png",
  sessions: "/ui/home/icon-medal.png",
};

function MetricIcon({ kind }: { kind: "questions" | "accuracy" | "streak" | "sessions" }) {
  return (
    <img
      alt=""
      aria-hidden="true"
      className="dash-pixel-icon"
      height={26}
      src={METRIC_ICON_SRC[kind]}
      width={26}
    />
  );
}

export default function ProgressPage() {
  const [courseProgress, setCourseProgress] = useState(() =>
    summarizeGrammarCourseProgress(readGrammarCourseProgress()),
  );

  useEffect(() => {
    const update = () =>
      setCourseProgress(
        summarizeGrammarCourseProgress(readGrammarCourseProgress()),
      );
    window.addEventListener(GRAMMAR_COURSE_PROGRESS_EVENT, update);
    return () =>
      window.removeEventListener(GRAMMAR_COURSE_PROGRESS_EVENT, update);
  }, []);

  const { summary, loading: progressLoading } = useProgressSummary();
  const { snapshot, loading: engagementLoading } = useEngagement();
  const loading = progressLoading || engagementLoading;
  const spNow = getSaoPauloDateParts();
  const weekKey = spNow.weekKey;
  const today = spNow.dateKey;
  const [wy, wm, wd] = weekKey.split("-").map(Number);

  const days = Array.from({ length: 7 }, (_, index) => {
    const utcDate = new Date(Date.UTC(wy, wm - 1, wd + index));
    const key = `${utcDate.getUTCFullYear()}-${String(utcDate.getUTCMonth() + 1).padStart(2, "0")}-${String(utcDate.getUTCDate()).padStart(2, "0")}`;
    return {
      key,
      label:
        key === today
          ? "Hoje"
          : ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"][index],
      xp: snapshot?.state.weeklyActivity[key] ?? 0,
    };
  });

  const maxXp = Math.max(1, ...days.map((day) => day.xp));
  const unlockedCount = ACHIEVEMENTS.filter(
    (item) => snapshot?.state.achievements[item.id]?.unlocked,
  ).length;

  return (
    <AppShell activeNav="progress" className="dash-page dash-progress">
      <section
        aria-label="Resumo do progresso em Present TO BE"
        className="surface-card dash-section"
      >
        <div className="dash-section-head">
          <div>
            <div className="dash-section-title-row">
              <img
                alt=""
                aria-hidden="true"
                className="dash-section-icon"
                height={26}
                src="/ui/home/icon-chart.png"
                width={26}
              />
              <h2 className="dash-section-title">Resumo do progresso</h2>
            </div>
            <p className="dash-section-subtitle">Present TO BE</p>
          </div>
          <span className="pill-tag pill-tag--blue tabular-nums">
            {loading ? "—" : `${summary?.uniqueQuestions ?? 0}/130 questões`}
          </span>
        </div>

        <div aria-label="Indicadores de Present TO BE" className="dash-metric-grid">
          <Metric
            icon={<MetricIcon kind="questions" />}
            label="Questões praticadas"
            tint="sky"
            value={loading ? "—" : `${summary?.uniqueQuestions ?? 0}/130`}
          />
          <Metric
            icon={<MetricIcon kind="accuracy" />}
            label="Precisão geral"
            tint="success"
            value={
              loading
                ? "—"
                : summary?.accuracy === null
                  ? "—"
                  : `${summary?.accuracy ?? 0}%`
            }
          />
          <Metric
            icon={<MetricIcon kind="streak" />}
            label="Melhor sequência"
            tint="amber"
            value={loading ? "—" : String(summary?.bestStreak ?? 0)}
          />
          <Metric
            icon={<MetricIcon kind="sessions" />}
            label="Sessões concluídas"
            tint="purple"
            value={loading ? "—" : String(summary?.completedSessions ?? 0)}
          />
        </div>
      </section>

      <section className="surface-card dash-section">
        <div className="dash-section-head">
          <div>
            <div className="dash-section-title-row">
              <img
                alt=""
                aria-hidden="true"
                className="dash-section-icon"
                height={26}
                src="/ui/home/icon-book.png"
                width={26}
              />
              <h2 className="dash-section-title">Prática de gramática</h2>
            </div>
            <p className="dash-section-subtitle">
              Simple Present, Present Continuous, Be Going To e There Is / There
              Are
            </p>
          </div>
          <span className="pill-tag pill-tag--purple tabular-nums">
            {courseProgress.completedLevels}/20 níveis
          </span>
        </div>

        <div className="dash-metric-grid">
          <Metric
            icon={<MetricIcon kind="questions" />}
            label="Questões respondidas"
            tint="sky"
            value={String(courseProgress.answerCount)}
          />
          <Metric
            icon={<MetricIcon kind="accuracy" />}
            label="Precisão"
            tint="success"
            value={
              courseProgress.accuracy === null
                ? "—"
                : `${courseProgress.accuracy}%`
            }
          />
          <Metric
            icon={<MetricIcon kind="streak" />}
            label="Níveis concluídos"
            tint="amber"
            value={`${courseProgress.completedLevels}/20`}
          />
          <Metric
            icon={<MetricIcon kind="sessions" />}
            label="Revisões finais"
            tint="purple"
            value={String(courseProgress.reviewAttempts)}
          />
        </div>
        <p className="dash-progress-note">
          Seu progresso nos cursos de gramática fica salvo automaticamente neste
          dispositivo.
        </p>
      </section>

      <div className="dash-progress-grid">
        <section className="surface-card dash-section">
          <div className="dash-section-head">
            <div>
              <div className="dash-section-title-row">
                <img
                  alt=""
                  aria-hidden="true"
                  className="dash-section-icon"
                  height={26}
                  src="/ui/home/icon-flame.png"
                  width={26}
                />
                <h2 className="dash-section-title">Atividade semanal</h2>
              </div>
              <p className="dash-section-subtitle">
                {days.some((day) => day.xp)
                  ? "Você está criando consistência"
                  : "Sua semana começa na primeira prática"}
              </p>
            </div>
            <span className="pill-tag pill-tag--amber">Meta: 5 dias</span>
          </div>

          <div className="dash-chart-bars" role="list" aria-label="XP ganho por dia da semana">
            {days.map((day) => {
              const isToday = day.key === today;
              const heightPct = day.xp
                ? Math.max(14, Math.round((day.xp / maxXp) * 100))
                : 0;
              return (
                <div className="dash-bar-col" key={day.key} role="listitem">
                  <span
                    className={`dash-bar-xp tabular-nums ${
                      isToday ? "dash-bar-xp--today" : ""
                    }`}
                  >
                    {day.xp > 0 ? `${day.xp}` : ""}
                  </span>
                  <div className="dash-bar-track">
                    <div
                      aria-label={`${day.label}: ${day.xp} XP`}
                      className={`dash-bar-fill ${
                        isToday ? "dash-bar-fill--today" : ""
                      } ${day.xp ? "" : "dash-bar-fill--empty"}`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span
                    className={`dash-bar-label ${
                      isToday ? "dash-bar-label--today" : ""
                    }`}
                  >
                    {day.label}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="surface-card dash-section">
          <div className="dash-section-head">
            <div>
              <div className="dash-section-title-row">
                <img
                  alt=""
                  aria-hidden="true"
                  className="dash-section-icon"
                  height={26}
                  src="/ui/home/icon-medal.png"
                  width={26}
                />
                <h2 className="dash-section-title">Conquistas</h2>
              </div>
              <p className="dash-section-subtitle">Seus marcos de estudo</p>
            </div>
            <span className="pill-tag pill-tag--success tabular-nums">
              {unlockedCount}/{ACHIEVEMENTS.length}
            </span>
          </div>

          <div className="dash-achievement-list">
            {ACHIEVEMENTS.map((achievement) => {
              const state = snapshot?.state.achievements[achievement.id];
              const unlocked = Boolean(state?.unlocked);
              return (
                <article
                  className={`dash-achievement dash-achievement--${achievement.tint} ${
                    unlocked ? "dash-achievement--unlocked" : ""
                  }`}
                  key={achievement.id}
                >
                  <div
                    className={`dash-icon-tile ${
                      unlocked
                        ? `dash-icon-tile--${achievement.tint}`
                        : "dash-icon-tile--locked"
                    }`}
                  >
                    <AchievementIcon src={achievement.iconSrc} unlocked={unlocked} />
                  </div>
                  <div className="dash-achievement__copy">
                    <strong>{achievement.title}</strong>
                    <span>{achievement.description}</span>
                  </div>
                  <span
                    className={`dash-achievement__status tabular-nums ${
                      unlocked ? "dash-achievement__status--done" : ""
                    }`}
                  >
                    {unlocked
                      ? "Concluído"
                      : `${Math.min(state?.progress ?? 0, achievement.target)}/${achievement.target}`}
                  </span>
                </article>
              );
            })}
          </div>
        </section>
      </div>
    </AppShell>
  );
}

function Metric({
  icon,
  label,
  tint,
  value,
}: {
  icon: ReactNode;
  label: string;
  tint: "sky" | "success" | "amber" | "purple";
  value: string;
}) {
  return (
    <article className="dash-metric-card">
      <span
        aria-hidden="true"
        className={`dash-icon-tile dash-icon-tile--${tint}`}
      >
        {icon}
      </span>
      <div className="dash-metric-card__copy">
        <strong className="dash-metric-card__value tabular-nums">{value}</strong>
        <span className="dash-metric-card__label">{label}</span>
      </div>
    </article>
  );
}
