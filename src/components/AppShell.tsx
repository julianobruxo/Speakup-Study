import { useEffect, useRef, type PropsWithChildren, type ReactNode } from "react";
import { motion, type HTMLMotionProps } from "framer-motion";
import { useLocation, useNavigate } from "react-router-dom";
import {
  getLevelSummary,
  getPreferredDisplayName,
  type EngagementSnapshot,
} from "../services/progress/engagement";
import OnboardingWizard from "./OnboardingWizard";
import { useEngagement } from "../services/progress/useEngagement";
import { useAvatarWallet } from "../services/progress/useAvatarWallet";
import { WALLET_LOCAL_MUTATED_EVENT, type AvatarWalletRecord } from "../services/progress/avatarWallet";
import { ensureAnonymousSession, subscribeAuthStatus } from "../services/firebase/auth";
import { enqueueLeaderboardSync } from "../services/firebase/leaderboardSync";
import {
  flushPendingSrsCloudSync,
  scheduleSrsCloudSync,
  syncSrsWithCloud,
} from "../services/firebase/srsSync";
import {
  flushPendingWalletCloudSync,
  scheduleWalletCloudSync,
  syncWalletWithCloud,
} from "../services/firebase/walletSync";
import { SRS_LOCAL_MUTATED_EVENT } from "../services/progress/spacedRepetition";
import PixelAvatar from "./PixelAvatar";
import SpinningCoin from "./SpinningCoin";
import AppIcon, {
  BrandMegaphoneIcon,
  MobileTabIcon,
  SidebarNavIcon,
  StreakFlameIcon,
} from "./AppIcon";

interface AppShellProps {
  activeNav?: "home" | "study" | "shop" | "progress" | "profile" | "games";
  className?: string;
  hideNavigation?: boolean;
  dialogOpen?: boolean;
  showMobileTabs?: boolean;
}

export function AppShell({
  activeNav,
  children,
  className = "",
  hideNavigation = false,
  dialogOpen = false,
  showMobileTabs,
}: PropsWithChildren<AppShellProps>) {
  const location = useLocation();
  const showGlobalNavigation = Boolean(activeNav) && !hideNavigation;
  const isFlashcardRoute = location.pathname.includes("/flashcards");
  const shouldRenderMobileTabs =
    showMobileTabs ?? (showGlobalNavigation || isFlashcardRoute);
  const isStudyRoute =
    activeNav === "study" ||
    location.pathname.startsWith("/estudar") ||
    location.pathname.startsWith("/livro/") ||
    location.pathname === "/livro" ||
    location.pathname.startsWith("/gramatica") ||
    location.pathname.startsWith("/vocabulario");

  const { snapshot } = useEngagement();
  const { wallet } = useAvatarWallet();
  const latestSnapshotRef = useRef<EngagementSnapshot | null>(null);
  const initialSyncTriggeredRef = useRef(false);
  const lastHydratedUidRef = useRef<string | null>(null);

  latestSnapshotRef.current = snapshot;

  useEffect(() => {
    void ensureAnonymousSession();
    const unsubscribeAuth = subscribeAuthStatus((status) => {
      if (status.ready && status.uid && status.uid !== lastHydratedUidRef.current) {
        lastHydratedUidRef.current = status.uid;
        void syncSrsWithCloud(status.uid);
        void syncWalletWithCloud(status.uid);
      }
    });
    const handleOnline = () => {
      if (latestSnapshotRef.current) {
        void enqueueLeaderboardSync(latestSnapshotRef.current);
      }
      void syncSrsWithCloud();
      void syncWalletWithCloud();
    };
    const handleLocalSrsMutated = () => {
      scheduleSrsCloudSync();
    };
    const handleLocalWalletMutated = () => {
      scheduleWalletCloudSync();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        void flushPendingSrsCloudSync();
        void flushPendingWalletCloudSync();
      }
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener(SRS_LOCAL_MUTATED_EVENT, handleLocalSrsMutated);
    window.addEventListener(WALLET_LOCAL_MUTATED_EVENT, handleLocalWalletMutated);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      unsubscribeAuth();
      window.removeEventListener("online", handleOnline);
      window.removeEventListener(SRS_LOCAL_MUTATED_EVENT, handleLocalSrsMutated);
      window.removeEventListener(
        WALLET_LOCAL_MUTATED_EVENT,
        handleLocalWalletMutated,
      );
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (!snapshot || initialSyncTriggeredRef.current) return;
    initialSyncTriggeredRef.current = true;
    void enqueueLeaderboardSync(snapshot);
  }, [snapshot]);

  const shopChrome = showGlobalNavigation && activeNav === "shop";
  const homeChrome =
    showGlobalNavigation && activeNav === "home" && location.pathname === "/";

  return (
    <div className="app-viewport">
      <div
        className={`app-shell ${
          showGlobalNavigation ? "main-shell" : "focus-shell"
        } ${shouldRenderMobileTabs ? "has-mobile-tabs" : ""} ${
          shopChrome ? "app-shell--shop" : ""
        } ${homeChrome ? "app-shell--home" : ""}`}
      >
        {showGlobalNavigation && (
          <AppTopbar
            hidden={dialogOpen}
            homeChrome={homeChrome}
            shopChrome={shopChrome}
            snapshot={snapshot}
            wallet={wallet}
          />
        )}
        <div
          className={
            showGlobalNavigation ? "shell-body" : "shell-body shell-body--focus"
          }
        >
          {showGlobalNavigation && (
            <DesktopSidebar
              active={activeNav}
              hidden={dialogOpen}
              homeChrome={homeChrome}
              shopChrome={shopChrome}
              snapshot={snapshot}
            />
          )}
          <div className="shell-main">
            {showGlobalNavigation &&
              activeNav !== "shop" &&
              activeNav !== "home" &&
              !isStudyRoute && (
                <SubpageHeader active={activeNav} snapshot={snapshot} />
              )}
            <main className={`app-content ${className}`}>{children}</main>
          </div>
        </div>
        {shouldRenderMobileTabs && (
          <BottomNavigation
            active={activeNav ?? (isFlashcardRoute ? "study" : undefined)}
            hidden={dialogOpen}
            homeChrome={homeChrome}
          />
        )}
        <OnboardingWizard snapshot={snapshot} />
      </div>
    </div>
  );
}

type NavId = "home" | "study" | "shop" | "progress" | "profile" | "games";

const DESKTOP_NAV_ITEMS: {
  id: NavId;
  label: string;
  subtitle: string;
  to: string;
}[] = [
  { id: "home", label: "Início", subtitle: "Dashboard de aventura", to: "/" },
  { id: "study", label: "Estudar", subtitle: "Missões e desafios", to: "/estudar" },
  { id: "shop", label: "Loja", subtitle: "Inventário e personalização", to: "/loja" },
  { id: "progress", label: "Progresso", subtitle: "Experiência, níveis e conquistas", to: "/progresso" },
];

/** SoT chrome art (Loja only, D1): rendered 1:1 at natural size. */
const SHOP_NAV_ICONS: Partial<Record<NavId, string>> = {
  home: "/ui/shop/nav-home.png",
  study: "/ui/shop/nav-study.png",
  shop: "/ui/shop/nav-shop.png",
  progress: "/ui/shop/nav-progress.png",
};

const MOBILE_TAB_ITEMS: {
  id: "study" | "home" | "shop" | "progress";
  label: string;
  to: string;
}[] = [
  { id: "home", label: "Início", to: "/" },
  { id: "study", label: "Estudar", to: "/estudar" },
  { id: "shop", label: "Loja", to: "/loja" },
  { id: "progress", label: "Progresso", to: "/progresso" },
];

const PAGE_COPY: Record<NavId, { kicker: string; title: string }> = {
  home: { kicker: "Sua jornada", title: "Olá" },
  study: { kicker: "Estudar", title: "Livro Intro" },
  shop: { kicker: "Marketplace", title: "Loja de Avatares" },
  progress: { kicker: "Seu desempenho", title: "Progresso" },
  profile: { kicker: "Sua conta", title: "Perfil" },
  games: { kicker: "Desafios", title: "Jogos" },
};

function isItemActive(
  itemId: NavId,
  itemTo: string,
  active: NavId | undefined,
  pathname: string,
) {
  if (active === itemId) return true;
  if (
    itemId === "study" &&
    (pathname.startsWith("/estudar") ||
      pathname.startsWith("/livro/") ||
      pathname === "/livro" ||
      pathname.startsWith("/gramatica") ||
      pathname.startsWith("/vocabulario"))
  ) {
    return true;
  }
  return (
    !active &&
    (pathname === itemTo || (itemTo !== "/" && pathname.startsWith(itemTo)))
  );
}

const HOME_NAV_ICONS: Record<"home" | "study" | "shop" | "progress", string> = {
  home: "/ui/home/nav-home.png",
  study: "/ui/home/nav-study.png",
  shop: "/ui/home/nav-shop.png",
  progress: "/ui/home/nav-progress.png",
};

function HomeBrandChatMark({ size = 48 }: { size?: number }) {
  return (
    <img
      alt=""
      aria-hidden="true"
      className="pixel-ui-icon"
      draggable={false}
      height={Math.round((size * 43) / 49)}
      src="/ui/home/brand-chat.png"
      width={size}
    />
  );
}

function AppTopbar({
  hidden = false,
  homeChrome = false,
  shopChrome = false,
  snapshot,
  wallet,
}: {
  hidden?: boolean;
  homeChrome?: boolean;
  shopChrome?: boolean;
  snapshot: EngagementSnapshot | null;
  wallet: AvatarWalletRecord;
}) {
  const navigate = useNavigate();
  const profile = snapshot?.profile ?? {
    displayName: "Estudante",
    avatarInitial: "E",
    avatarId: "fox" as const,
    avatarTone: "sky",
  };
  const preferredName = getPreferredDisplayName(profile);
  const level = getLevelSummary(snapshot?.state.totalXp ?? 0);
  const coins = wallet?.coins ?? 0;

  return (
    <header
      aria-hidden={hidden || undefined}
      className={`app-topbar ${hidden ? "nav-hidden" : ""} ${
        homeChrome ? "app-topbar--home-mobile-only" : ""
      }`}
    >
      <button
        aria-label="Início · Speak UP Study"
        className="app-topbar__brand"
        onClick={() => navigate("/")}
        type="button"
      >
        <span className="app-topbar__brand-icon" aria-hidden="true">
          {homeChrome ? (
            <HomeBrandChatMark size={30} />
          ) : (
            <>
              {shopChrome && (
                <img alt="" className="pixel-ui-icon shop-chrome-only" draggable={false} src="/ui/shop/megaphone.png" />
              )}
              <span className={shopChrome ? "shop-chrome-legacy" : undefined}>
                <BrandMegaphoneIcon size={32} />
              </span>
            </>
          )}
        </span>
        {homeChrome ? (
          <span className="app-topbar__wordmark app-topbar__wordmark--home">
            Speak UP <span className="app-topbar__wordmark-gold">Study</span>
          </span>
        ) : (
          <span className="app-topbar__wordmark">SPEAK UP STUDY</span>
        )}
      </button>

      <div className="app-topbar__actions">
        <button
          aria-label={`Abrir loja de avatares · ${coins} moedas`}
          className="coin-pill"
          onClick={() => navigate("/loja")}
          type="button"
        >
          <span className="coin-pill__inner">
            {shopChrome && (
              <img
                alt=""
                aria-hidden="true"
                className="pixel-ui-icon coin-pill__coin-lg shop-chrome-only"
                draggable={false}
                src="/ui/shop/coin-lg.png"
              />
            )}
            {homeChrome ? (
              <img
                alt=""
                aria-hidden="true"
                className="pixel-ui-icon"
                draggable={false}
                height={18}
                src="/ui/home/coin.png"
                width={18}
              />
            ) : (
              <span className={shopChrome ? "shop-chrome-legacy" : undefined}>
                <SpinningCoin animated={false} size={20} />
              </span>
            )}
            <span className="coin-pill__count tabular-nums">
              {coins}
              {!homeChrome && <span className="coin-pill__label" aria-hidden="true"> MOEDAS</span>}
            </span>
          </span>
        </button>

        <button
          aria-label="Abrir perfil"
          className="topbar-profile"
          onClick={() => navigate("/perfil")}
          type="button"
        >
          <span className="topbar-profile__avatar" aria-hidden="true">
            <PixelAvatar
              className="pixel-avatar-frame"
              headshot
              loadout={wallet?.equipped}
              size={shopChrome ? 44 : 34}
            />
          </span>
          <span className="topbar-profile__copy">
            <strong>{preferredName}</strong>
            <span>
              Nível {level.level} · {level.title}
            </span>
          </span>
        </button>
      </div>
    </header>
  );
}

function SubpageHeader({
  active = "home",
  snapshot,
}: {
  active?: NavId;
  snapshot: EngagementSnapshot | null;
}) {
  const profile = snapshot?.profile ?? {
    displayName: "Estudante",
    avatarInitial: "E",
    avatarId: "fox" as const,
    avatarTone: "sky",
  };
  const preferredName = getPreferredDisplayName(profile);
  const copy = PAGE_COPY[active];
  const title =
    active === "home" ? `${greeting()}, ${preferredName}` : copy.title;

  return (
    <header className="subpage-header">
      <span className="subpage-header__kicker">{copy.kicker}</span>
      <h1 className="subpage-header__title">{title}</h1>
    </header>
  );
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Bom dia";
  if (hour < 18) return "Boa tarde";
  return "Boa noite";
}

function HomeNavPixelIcon({
  id,
  size = 30,
}: {
  id: "home" | "study" | "shop" | "progress";
  size?: number;
}) {
  return (
    <img
      alt=""
      aria-hidden="true"
      className="pixel-ui-icon"
      draggable={false}
      height={size}
      src={HOME_NAV_ICONS[id]}
      width={size}
    />
  );
}

function DesktopSidebar({
  active,
  hidden = false,
  homeChrome = false,
  shopChrome = false,
  snapshot,
}: {
  active?: NavId;
  hidden?: boolean;
  homeChrome?: boolean;
  shopChrome?: boolean;
  snapshot: EngagementSnapshot | null;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const streak = snapshot?.state.currentStreak ?? 0;

  return (
    <aside
      aria-hidden={hidden || undefined}
      aria-label="Navegação principal"
      className={`desktop-sidebar ${hidden ? "nav-hidden" : ""}`}
    >
      {homeChrome && (
        <button
          aria-label="Início · Speak UP Study"
          className="home-sidebar-brand"
          onClick={() => navigate("/")}
          type="button"
        >
          <HomeBrandChatMark size={50} />
          <span className="home-sidebar-brand__top">Speak UP</span>
          <span className="home-sidebar-brand__bottom">Study</span>
        </button>
      )}

      <nav className="sidebar-nav" aria-label="Navegação principal">
        {DESKTOP_NAV_ITEMS.map((item) => {
          const isActive = isItemActive(
            item.id,
            item.to,
            active,
            location.pathname,
          );
          return (
            <button
              aria-current={isActive ? "page" : undefined}
              aria-label={item.label}
              className={`sidebar-nav__item ${isActive ? "is-active" : ""}`}
              key={item.id}
              onClick={() => navigate(item.to)}
              type="button"
            >
              <span className="sidebar-nav__icon" aria-hidden="true">
                {shopChrome && SHOP_NAV_ICONS[item.id] && (
                  <img alt="" className="pixel-ui-icon shop-chrome-only" draggable={false} src={SHOP_NAV_ICONS[item.id]} />
                )}
                {homeChrome &&
                (item.id === "home" ||
                  item.id === "study" ||
                  item.id === "shop" ||
                  item.id === "progress") ? (
                  <HomeNavPixelIcon id={item.id} />
                ) : (
                  <span className={shopChrome ? "shop-chrome-legacy" : undefined}>
                    <SidebarNavIcon active={isActive} id={item.id} size={24} />
                  </span>
                )}
              </span>
              {shopChrome ? (
                <span className="sidebar-nav__text">
                  <span className="sidebar-nav__label">{item.label}</span>
                  <span className="sidebar-nav__sub">{item.subtitle}</span>
                </span>
              ) : (
                <span className="sidebar-nav__label">{item.label}</span>
              )}
            </button>
          );
        })}
      </nav>

      {!homeChrome ? (
        <div className="sidebar-footer">
          <div
            aria-label={`Sequência atual: ${streak} ${streak === 1 ? "dia seguido" : "dias seguidos"}`}
            className="sidebar-streak"
          >
            <div className="sidebar-streak__copy">
              <strong className="sidebar-streak__value">
                {streak} {streak === 1 ? "DIA" : "DIAS"}
              </strong>
              <span className="sidebar-streak__label">
                {streak === 1 ? "seguido" : "seguidos"}
              </span>
            </div>
            <span className="sidebar-streak__flame" aria-hidden="true">
              {shopChrome && (
                <img alt="" className="pixel-ui-icon shop-chrome-only" draggable={false} src="/ui/shop/streak-flame.png" />
              )}
              <span className={shopChrome ? "shop-chrome-legacy" : undefined}>
                <StreakFlameIcon size={32} />
              </span>
            </span>
          </div>
        </div>
      ) : (
        <div aria-hidden="true" className="home-sidebar-nightsky">
          <img
            alt=""
            className="home-sidebar-nightsky__img"
            draggable={false}
            src="/ui/home/sidebar-night-sky.png"
          />
        </div>
      )}
    </aside>
  );
}

interface PageHeaderProps {
  backTo?: string;
  title: string;
  action?: ReactNode;
  onBack?: () => void;
}

export function PageHeader({
  action,
  backTo,
  onBack,
  title,
}: PageHeaderProps) {
  const navigate = useNavigate();
  return (
    <header className="page-header">
      <button
        aria-label="Voltar"
        className="icon-button"
        onClick={onBack ?? (() => (backTo ? navigate(backTo) : navigate(-1)))}
        type="button"
      >
        <AppIcon name="arrow-left" />
      </button>
      <h1>{title}</h1>
      <div className="page-header-action">{action}</div>
    </header>
  );
}

interface PrimaryButtonProps
  extends Omit<HTMLMotionProps<"button">, "children"> {
  children?: ReactNode;
  icon?: ReactNode;
  variant?: "primary" | "secondary" | "quiet";
}

export function PrimaryButton({
  children,
  className = "",
  icon,
  variant = "primary",
  ...props
}: PrimaryButtonProps) {
  return (
    <motion.button
      className={`primary-button ${variant} ${className}`}
      whileTap={{ scale: 0.98 }}
      {...props}
    >
      {icon}
      <span>{children}</span>
    </motion.button>
  );
}

interface AppCardProps
  extends Omit<HTMLMotionProps<"button">, "children" | "title"> {
  icon?: ReactNode;
  eyebrow?: string;
  title: string;
  description?: string;
  trailing?: ReactNode;
}

export function AppCard({
  description,
  eyebrow,
  icon,
  title,
  trailing,
  className = "",
  ...props
}: AppCardProps) {
  return (
    <motion.button
      className={`app-card ${className}`}
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.985 }}
      {...props}
    >
      {icon && <span className="card-icon">{icon}</span>}
      <span className="card-copy">
        {eyebrow && <span className="card-eyebrow">{eyebrow}</span>}
        <strong>{title}</strong>
        {description && <span>{description}</span>}
      </span>
      {trailing ?? (
        <span className="card-chevron">
          <AppIcon name="chevron-right" size={19} />
        </span>
      )}
    </motion.button>
  );
}

export function LockedCard({
  description,
  onClick,
  title,
}: {
  description?: string;
  onClick: () => void;
  title: string;
}) {
  return (
    <AppCard
      aria-disabled="true"
      className="locked-card"
      description={description}
      icon={<AppIcon name="lock" size={19} />}
      onClick={onClick}
      title={title}
      trailing={<span className="status-pill">Em breve</span>}
    />
  );
}

function BottomNavigation({
  active,
  hidden = false,
  homeChrome = false,
}: {
  active?: NavId;
  hidden?: boolean;
  homeChrome?: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();

  return (
    <nav
      aria-hidden={hidden || undefined}
      aria-label="Navegação principal"
      className={`mobile-bottom-nav ${hidden ? "nav-hidden" : ""}`}
    >
      {MOBILE_TAB_ITEMS.map((item) => {
        const isActive = isItemActive(
          item.id,
          item.to,
          active,
          location.pathname,
        );
        return (
          <button
            aria-current={isActive ? "page" : undefined}
            className={`mobile-bottom-nav__tab ${isActive ? "is-active" : ""}`}
            key={item.id}
            onClick={() => navigate(item.to)}
            type="button"
          >
            <span className="mobile-bottom-nav__icon" aria-hidden="true">
              {homeChrome ? (
                <HomeNavPixelIcon id={item.id} size={24} />
              ) : (
                <MobileTabIcon active={isActive} id={item.id} size={24} />
              )}
            </span>
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
