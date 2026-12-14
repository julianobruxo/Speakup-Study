import { accountAction, runAccountAction, accountContextForRender } from "../services/progress/accountSession";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { readUiPreference, writeUiPreference } from "../services/uiPreferences";
import AppDialog from "../components/AppDialog";
import AppIcon from "../components/AppIcon";
import { AppShell } from "../components/AppShell";
import PixelAvatar from "../components/PixelAvatar";
import Toast from "../components/Toast";
import {
  DEFAULT_DISPLAY_NAME,
  getLevelSummary,
  getPreferredDisplayName,
  isDefaultDisplayName,
  PRESET_AVATARS,
  resetAllLocalData,
  sanitizeAvatarTone,
  updateLocalProfile,
  type AvatarId,
} from "../services/progress/engagement";
import { completeStarterMission } from "../services/progress/avatarWallet";
import { openOnboardingWizard } from "../components/OnboardingWizard";
import { useAvatarWallet } from "../services/progress/useAvatarWallet";
import { useEngagement } from "../services/progress/useEngagement";
import { useProgressSummary } from "../services/progress/useProgressSummary";
import {
  isSoundEnabled,
  playSound,
  setSoundEnabled,
} from "../services/audio/sound";
import {
  signOutAccount,
  subscribeAuthStatus,
  type AuthStatus,
} from "../services/firebase/auth";
import "../styles/dashboard.css";

const AVATAR_TONE_OPTIONS: { id: string; label: string }[] = [
  { id: "cyan", label: "Azul turquesa" },
  { id: "wine", label: "Rosa coral" },
  { id: "violet", label: "Lavanda" },
  { id: "green", label: "Verde menta" },
  { id: "orange", label: "Laranja solar" },
];

function AvatarEmblem({
  avatarId,
  size = 24,
}: {
  avatarId: AvatarId;
  size?: number;
}) {
  switch (avatarId) {
    case "fox":
      return (
        <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <path d="M5 10L7 4L11 7.5H13L17 4L19 10C19 15 16 19 12 19C8 19 5 15 5 10Z" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" />
          <circle cx="9.5" cy="12" fill="currentColor" r="1" />
          <circle cx="14.5" cy="12" fill="currentColor" r="1" />
        </svg>
      );
    case "owl":
      return (
        <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <path d="M4 13C4 8.5 7.5 5 12 5C16.5 5 20 8.5 20 13C20 16.5 17 19 12 19C7 19 4 16.5 4 13Z" stroke="currentColor" strokeWidth="1.9" />
          <circle cx="9.5" cy="11.5" r="2" stroke="currentColor" strokeWidth="1.7" />
          <circle cx="14.5" cy="11.5" r="2" stroke="currentColor" strokeWidth="1.7" />
          <path d="M12 13.5L10.8 15.5H13.2L12 13.5Z" fill="currentColor" />
        </svg>
      );
    case "lion":
      return (
        <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <circle cx="12" cy="12" r="7.5" stroke="currentColor" strokeWidth="1.9" />
          <path d="M9 10.5H9.01M15 10.5H15.01M9.5 15C10.3 15.8 11.1 16.1 12 16.1C12.9 16.1 13.7 15.8 14.5 15" stroke="currentColor" strokeLinecap="round" strokeWidth="1.9" />
        </svg>
      );
    case "panda":
      return (
        <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <circle cx="6.5" cy="7.5" r="2.2" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="17.5" cy="7.5" r="2.2" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="12" cy="13" r="6.5" stroke="currentColor" strokeWidth="1.9" />
          <circle cx="9.8" cy="12.2" fill="currentColor" r="1.1" />
          <circle cx="14.2" cy="12.2" fill="currentColor" r="1.1" />
        </svg>
      );
    case "dolphin":
      return (
        <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <path d="M4 14C6.5 9 11 6.5 16.5 7.5C18.5 7.9 19.8 9.2 20 11C17 11.5 15 13 13.5 15.5C12.2 17.6 9.5 18.2 7 17.2L4 14Z" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" />
          <circle cx="15" cy="10.2" fill="currentColor" r="1" />
        </svg>
      );
    case "cat":
      return <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}><path d="M5 12V4L10 8H14L19 4V12C19 17 16 20 12 20S5 17 5 12Z M3 12L8 13 M3 16L8 15 M21 12L16 13 M21 16L16 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><path d="M10 14L12 16L14 14Z" fill="currentColor" /></svg>;
    case "eagle":
      return <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}><path d="M6 20L7 9C8 4 14 3 18 6L21 11H16L13 17L14 20 M10 9L15 10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><circle cx="14" cy="8" r="1" fill="currentColor" /></svg>;
    case "tiger":
      return <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}><path d="M6 8L4 5L8 4L10 6H14L16 4L20 5L18 8C22 16 17 20 12 20S2 16 6 8Z M12 6V10 M5 11L8 12 M19 11L16 12 M5 15L8 15 M19 15L16 15 M10 16L12 18L14 16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
    case "koala":
      return <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}><circle cx="5" cy="8" r="4" stroke="currentColor" strokeWidth="1.8" /><circle cx="19" cy="8" r="4" stroke="currentColor" strokeWidth="1.8" /><path d="M5 12C5 5 19 5 19 12V14C19 22 5 22 5 14Z" stroke="currentColor" strokeWidth="1.8" /><ellipse cx="12" cy="13" rx="2.2" ry="3.4" fill="currentColor" /><circle cx="8" cy="11" r="1" fill="currentColor" /><circle cx="16" cy="11" r="1" fill="currentColor" /></svg>;
    case "dog":
      return <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}><path d="M7 7L4 5L2 14L6 16 M17 7L20 5L22 14L18 16 M7 7C10 4 14 4 17 7L18 15C18 22 6 22 6 15Z M9 15L12 17L15 15 M12 17V20" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><circle cx="9" cy="11" r="1" fill="currentColor" /><circle cx="15" cy="11" r="1" fill="currentColor" /></svg>;
    case "rocket":
      return (
        <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <path d="M12 3.5C15 6 16.5 9.5 16.5 14L12 18L7.5 14C7.5 9.5 9 6 12 3.5Z" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.9" />
          <circle cx="12" cy="10.5" fill="currentColor" r="1.3" />
          <path d="M7.5 13.5L4.5 15.5L6.5 18.5M16.5 13.5L19.5 15.5L17.5 18.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
        </svg>
      );
    case "star":
    default:
      return (
        <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <path d="M12 4L14.5 9.1L20 9.9L16 13.8L17 19.3L12 16.6L7 19.3L8 13.8L4 9.9L9.5 9.1L12 4Z" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" />
        </svg>
      );
  }
}

export default function ProfilePage() {
  const accountContext = accountContextForRender();
  const navigate = useNavigate();
  const { snapshot, reload } = useEngagement();
  const { wallet, loading: avatarLoading, error: avatarError, reload: reloadAvatar } = useAvatarWallet();
  const { summary } = useProgressSummary();
  const [sound, setSound] = useState(isSoundEnabled);
  const [animations, setAnimations] = useState(
    () => readUiPreference("ingles-em-jogo-animations") !== "false",
  );
  const [editing, setEditing] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [name, setName] = useState(DEFAULT_DISPLAY_NAME);
  const [learnerName, setLearnerName] = useState("");
  const [tone, setTone] = useState("cyan");
  const [avatarId, setAvatarId] = useState<AvatarId>("fox");
  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    configured: false,
    ready: false,
    uid: null,
    isAnonymous: false,
    isAccountConnected: false,
  });
  const [googleBusy, setGoogleBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const level = getLevelSummary(snapshot?.state.totalXp ?? 0);
  const profile = snapshot?.profile ?? {
    displayName: DEFAULT_DISPLAY_NAME,
    avatarInitial: "E",
    avatarId: "fox" as AvatarId,
    avatarTone: "cyan",
  };
  const preferredName = getPreferredDisplayName(profile);

  useEffect(() => {
    setName(preferredName);
    setLearnerName(profile.learnerName ?? "");
    setTone(sanitizeAvatarTone(profile.avatarTone));
    setAvatarId(profile.avatarId);
  }, [profile.avatarId, profile.avatarTone, profile.learnerName, preferredName]);

  useEffect(() => subscribeAuthStatus(setAuthStatus), []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, []);

  function showNotice(message: string) {
    if (noticeTimerRef.current !== null) {
      clearTimeout(noticeTimerRef.current);
    }
    setNotice(message);
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice("");
    }, 3200);
  }

  function toggleSound() {
    const next = !sound;
    setSound(next);
    setSoundEnabled(next);
    if (next) playSound("select");
  }

  function toggleAnimations() {
    const next = !animations;
    setAnimations(next);
    writeUiPreference("ingles-em-jogo-animations", String(next));
    document.documentElement.dataset.animations = next ? "on" : "off";
  }

  async function saveProfile() {
    return runAccountAction(accountContext, async (accountContext) => {
      const saved = await accountAction(accountContext, () => updateLocalProfile(name, tone, avatarId, learnerName));
      if (!isDefaultDisplayName(saved.profile.displayName)) {
        await accountAction(accountContext, () => completeStarterMission("mission-profile-complete"));
      }
      await reload();
      setEditing(false);
      showNotice("Perfil atualizado.");
    });
  }

  async function handleGoogleConnect() {
    navigate("/login");
  }

  async function handleGoogleSignOut() {
    if (googleBusy) return;
    setGoogleBusy(true);
    try {
      const result = await signOutAccount();
      if (result.status === "failed") showNotice(result.message ?? "N?o foi poss?vel sair. Tente novamente.");
    } finally { setGoogleBusy(false); }
  }

  async function resetData() {
    return runAccountAction(accountContext, async (accountContext) => {
      await accountAction(accountContext, () => resetAllLocalData());
      setConfirmReset(false);
      await reload();
      showNotice("Dados locais apagados.");
    });
  }

  return (
    <AppShell
      activeNav="profile"
      className="dash-page dash-profile"
      dialogOpen={editing || confirmReset}
    >
      <div className="dash-profile-grid">
        <section className="surface-card dash-profile-card">
          <div className="pixel-avatar-frame pixel-avatar-frame--stage">
            <PixelAvatar
              className={avatarLoading ? "pixel-avatar--pending" : undefined}
              loadout={wallet?.equipped}
              showStage
              size={112}
            />
          </div>

          <h1 className="dash-profile-name">{preferredName}</h1>
          {profile.learnerName && profile.learnerName !== preferredName && (
            <p className="dash-profile-realname">{profile.learnerName}</p>
          )}

          <span className="pill-tag pill-tag--amber">
            {level.title} · Nível {level.level}
          </span>

          <p className="dash-profile-sub">
            {authStatus.isAccountConnected
              ? "Conta conectada."
              : "Seu progresso funciona offline e sincroniza na liga semanal."}
          </p>

          <div className="dash-level-block">
            <div className="dash-level-meta">
              <span>Progresso do nível</span>
              <span className="tabular-nums">{level.progress}%</span>
            </div>
            <div
              aria-label={`${level.progress}% do nível atual`}
              className="progress-track"
            >
              <div
                className="progress-fill"
                style={{ width: `${level.progress}%` }}
              />
            </div>
          </div>

          <div className="dash-profile-stats">
            <div className="dash-profile-stat">
              <strong className="tabular-nums">
                {snapshot?.state.totalXp ?? 0}
              </strong>
              <span>XP</span>
            </div>
            <div className="dash-profile-stat">
              <strong className="tabular-nums">
                {snapshot?.state.currentStreak ?? 0}
              </strong>
              <span>dias</span>
            </div>
            <div className="dash-profile-stat">
              <strong className="tabular-nums">
                {summary?.completedSessions ?? 0}
              </strong>
              <span>sessões</span>
            </div>
          </div>

          <div className="dash-profile-actions">
            <button
              className="btn-3d-primary btn-3d-primary--sm dash-profile-edit-btn"
              onClick={() => navigate("/loja")}
              type="button"
            >
              Personalizar na Loja
            </button>
            <button
              className="btn-pill-outline dash-profile-edit-btn"
              onClick={() => setEditing(true)}
              type="button"
            >
              Editar perfil e avatar
            </button>
          </div>
        </section>

        <section className="surface-card dash-settings-card">
          <div className="dash-section-head">
            <div>
              <h2 className="dash-section-title">Preferências</h2>
              <p className="dash-section-subtitle">
                Personalize sua experiência e sincronização
              </p>
            </div>
          </div>

          <div className="dash-google-card">
            <div className="dash-google-card__copy">
              <strong>
                {authStatus.isAccountConnected
                  ? "Conta conectada"
                  : "Entre para salvar seu progresso"}
              </strong>
              <small>
                {!authStatus.configured
                  ? "Sincronização em nuvem desativada neste ambiente local."
                  : authStatus.isAccountConnected
                    ? "O ranking mostra seu apelido, avatar, XP e posição. Seu e-mail e sua foto não são exibidos."
                    : "Entre com Google ou e-mail e senha para recuperar seu progresso em outro aparelho."}
              </small>
            </div>
            {authStatus.configured &&
              (authStatus.isAccountConnected ? (
                <button
                  className="btn-pill-outline"
                  disabled={googleBusy}
                  onClick={handleGoogleSignOut}
                  type="button"
                >
                  Sair da conta
                </button>
              ) : (
                <button
                  className="btn-3d-primary btn-3d-primary--sm"
                  disabled={googleBusy}
                  onClick={handleGoogleConnect}
                  type="button"
                >
                  {googleBusy
                    ? "Conectando..."
                    : "Entrar na conta"}
                </button>
              ))}
          </div>

          <div className="dash-settings-list">
            <SettingToggle
              checked={sound}
              description="Feedback sonoro e leitura dos flashcards."
              icon={sound ? "volume" : "volume-off"}
              label="Sons e pronúncia"
              onClick={toggleSound}
              tint="sky"
            />
            <SettingToggle
              checked={animations}
              description="Movimentos, transições e celebrações."
              icon="sparkles"
              label="Animações"
              onClick={toggleAnimations}
              pixelSrc="/ui/home/sparkle.png"
              tint="purple"
            />

            <div className="dash-setting-row">
              <span
                aria-hidden="true"
                className="dash-icon-tile dash-icon-tile--success"
              >
                <img
                  alt=""
                  aria-hidden="true"
                  className="dash-pixel-icon"
                  height={24}
                  src="/ui/home/icon-chart.png"
                  width={24}
                />
              </span>
              <span className="dash-setting-row__copy">
                <strong>Meta semanal</strong>
                <small>Praticar em 5 dias por semana.</small>
              </span>
              <span className="pill-tag pill-tag--success">5 dias</span>
            </div>

            <div className="dash-setting-row">
              <span
                aria-hidden="true"
                className="dash-icon-tile dash-icon-tile--amber"
              >
                <AppIcon name="settings" size={20} />
              </span>
              <span className="dash-setting-row__copy">
                <strong>Privacidade no ranking</strong>
                <small>
                  As classificações semanal e mensal mostram apelido, avatar,
                  XP e posição.
                </small>
              </span>
            </div>

            <button
              className="dash-setting-row"
              onClick={openOnboardingWizard}
              type="button"
            >
              <span
                aria-hidden="true"
                className="dash-icon-tile dash-icon-tile--sky"
              >
                <img
                  alt=""
                  aria-hidden="true"
                  className="dash-pixel-icon"
                  height={24}
                  src="/ui/home/icon-book.png"
                  width={24}
                />
              </span>
              <span className="dash-setting-row__copy">
                <strong>Rever guia inicial</strong>
                <small>
                  Reveja como o app funciona ou atualize seu nome e apelido.
                </small>
              </span>
              <span aria-hidden="true">
                <AppIcon name="chevron-right" size={18} />
              </span>
            </button>

            <button
              className="dash-setting-row dash-setting-row--danger"
              onClick={() => setConfirmReset(true)}
              type="button"
            >
              <span aria-hidden="true" className="dash-danger-icon">
                <AppIcon name="refresh" size={20} />
              </span>
              <span className="dash-setting-row__copy">
                <strong>Resetar dados locais</strong>
                <small>
                  Apaga progresso, XP, perfil e conquistas deste navegador.
                </small>
              </span>
            </button>
          </div>
        </section>
      </div>

      <AppDialog
        actions={
          <button
            className="btn-3d-primary btn-3d-primary--sm"
            onClick={saveProfile}
            type="button"
          >
            Salvar perfil
          </button>
        }
        description="Escolha seu apelido, emblema e cor para aparecer no ranking semanal."
        className="dash-profile-edit-dialog"
        onClose={() => setEditing(false)}
        open={editing}
        title="Editar perfil e avatar"
      >
        <div className="dash-profile-avatar-preview">
          {avatarLoading ? <p role="status">Carregando seu avatar…</p> : avatarError ? (
            <div role="status"><p>Não foi possível carregar seu avatar.</p><button className="btn-pill-outline" type="button" onClick={() => void reloadAvatar()}>Tentar novamente</button></div>
          ) : <div role="img" aria-label="Seu avatar equipado"><PixelAvatar headshot loadout={wallet.equipped} size={88} /></div>}
          <span>Avatar equipado na Loja</span>
        </div>
        <label className="dash-field">
          <span className="dash-field__label">Seu nome (só neste aparelho)</span>
          <input
            className="input-field"
            maxLength={40}
            onChange={(event) => setLearnerName(event.target.value)}
            placeholder="Ex.: Ana Paula"
            type="text"
            value={learnerName}
          />
        </label>

        <label className="dash-field">
          <span className="dash-field__label">
            Como prefere ser chamado (apelido no ranking)
          </span>
          <input
            className="input-field"
            maxLength={28}
            onChange={(event) => setName(event.target.value)}
            placeholder="Seu apelido"
            type="text"
            value={name}
          />
        </label>

        <fieldset className="dash-field">
          <legend className="dash-field__label">Emblema</legend>
          <div className="dash-avatar-grid">
            {PRESET_AVATARS.map((preset) => (
              <button
                aria-label={`Emblema ${preset.label}`}
                aria-pressed={avatarId === preset.id}
                className={`dash-avatar-option dash-avatar--${sanitizeAvatarTone(tone)} ${
                  avatarId === preset.id ? "is-selected" : ""
                }`}
                key={preset.id}
                onClick={() => setAvatarId(preset.id)}
                type="button"
              >
                <AvatarEmblem avatarId={preset.id} size={22} />
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="dash-field">
          <legend className="dash-field__label">Cor do avatar</legend>
          <div className="dash-tone-grid">
            {AVATAR_TONE_OPTIONS.map((option) => (
              <button
                aria-label={`Usar cor ${option.label}`}
                aria-pressed={tone === option.id}
                className={`dash-tone-swatch dash-avatar--${option.id} ${
                  tone === option.id ? "is-selected" : ""
                }`}
                key={option.id}
                onClick={() => setTone(option.id)}
                type="button"
              >
                {tone === option.id && <AppIcon name="check" size={18} />}
              </button>
            ))}
          </div>
        </fieldset>
      </AppDialog>

      <AppDialog
        actions={
          <>
            <button
              className="btn-pill-outline"
              onClick={() => setConfirmReset(false)}
              type="button"
            >
              Cancelar
            </button>
            <button
              className="btn-danger-outline"
              onClick={resetData}
              type="button"
            >
              Apagar dados locais
            </button>
          </>
        }
        description="Esta ação não pode ser desfeita e afeta somente este navegador."
        onClose={() => setConfirmReset(false)}
        open={confirmReset}
        title="Resetar todo o progresso local?"
      />
      <Toast message={notice} />
    </AppShell>
  );
}

function SettingToggle({
  checked,
  description,
  icon,
  label,
  onClick,
  pixelSrc,
  tint,
}: {
  checked: boolean;
  description: string;
  icon: "volume" | "volume-off" | "sparkles";
  label: string;
  onClick: () => void;
  pixelSrc?: string;
  tint: "sky" | "purple" | "success" | "amber";
}) {
  return (
    <button
      aria-checked={checked}
      className="dash-setting-row"
      onClick={onClick}
      role="switch"
      type="button"
    >
      <span
        aria-hidden="true"
        className={`dash-icon-tile dash-icon-tile--${tint}`}
      >
        {pixelSrc ? (
          <img
            alt=""
            aria-hidden="true"
            className="dash-pixel-icon"
            height={24}
            src={pixelSrc}
            width={24}
          />
        ) : (
          <AppIcon name={icon} size={20} />
        )}
      </span>
      <span className="dash-setting-row__copy">
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <span
        aria-hidden="true"
        className={`toggle-switch ${checked ? "is-on" : ""}`}
      >
        <span className="toggle-switch__knob" />
      </span>
    </button>
  );
}
