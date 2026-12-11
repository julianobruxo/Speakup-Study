import { accountAction, runAccountAction, accountContextForRender } from "../services/progress/accountSession";
import { accountStorageKey } from "../services/progress/accountSession";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import AppDialog from "./AppDialog";
import AppIcon from "./AppIcon";
import {
  isDefaultDisplayName,
  sanitizeAvatarTone,
  updateLocalProfile,
  type EngagementSnapshot,
} from "../services/progress/engagement";
import {
  completeStarterMission,
  loadoutsEqual,
  type AvatarWalletRecord,
} from "../services/progress/avatarWallet";
import { DEFAULT_AVATAR_LOADOUT } from "../content/avatars/catalog";

export const ONBOARDING_DONE_KEY = "speakup-onboarding-v1-done";
export const OPEN_ONBOARDING_EVENT = "speakup-open-onboarding";

export function openOnboardingWizard() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_ONBOARDING_EVENT));
}

function readOnboardingDone(): boolean {
  try {
    return localStorage.getItem(accountStorageKey(ONBOARDING_DONE_KEY)) === "true";
  } catch {
    return true;
  }
}

function markOnboardingDone() {
  try {
    localStorage.setItem(accountStorageKey(ONBOARDING_DONE_KEY), "true");
  } catch {
    // Continue seamlessly when localStorage is unavailable.
  }
}

/**
 * Hydrated signals that the account is already in use (e.g. set up on another device). A `null`
 * wallet (its read failed) leaves the decision to the profile and XP signals.
 */
function isExistingAccount(
  snapshot: EngagementSnapshot,
  wallet: AvatarWalletRecord | null,
): boolean {
  return (
    !isDefaultDisplayName(snapshot.profile.displayName) ||
    snapshot.state.totalXp > 0 ||
    (wallet !== null &&
      (wallet.ownedItemIds.length > 0 ||
        !loadoutsEqual(wallet.equipped, DEFAULT_AVATAR_LOADOUT)))
  );
}

const TOTAL_STEPS = 3;

export default function OnboardingWizard({
  snapshot,
  wallet,
  walletLoading,
}: {
  snapshot: EngagementSnapshot | null;
  /** `null` when the wallet read failed. */
  wallet: AvatarWalletRecord | null;
  walletLoading: boolean;
}) {
  const accountContext = accountContextForRender();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [learnerName, setLearnerName] = useState("");
  const [nickname, setNickname] = useState("");
  const [saving, setSaving] = useState(false);
  const [autoChecked, setAutoChecked] = useState(false);

  // Auto-open on first run, decided once the hydrated snapshot and the wallet's first read settle
  useEffect(() => {
    if (!snapshot || walletLoading || autoChecked) return;
    setAutoChecked(true);
    if (readOnboardingDone()) return;
    if (isExistingAccount(snapshot, wallet)) {
      // Never re-run onboarding over an account's cloud identity: it would record profile intents.
      try {
        accountAction(accountContext, () => markOnboardingDone());
      } catch {
        // The session ended meanwhile; the next session decides again.
      }
      return;
    }
    const existingName = snapshot.profile.learnerName ?? "";
    const existingAlias = isDefaultDisplayName(snapshot.profile.displayName)
      ? ""
      : snapshot.profile.displayName;
    setLearnerName(existingName);
    setNickname(existingAlias);
    setStep(0);
    setOpen(true);
  }, [snapshot, wallet, walletLoading, autoChecked, accountContext]);

  // Allow reopening from ProfilePage or settings at any time
  useEffect(() => {
    const handleReopen = () => {
      const existingName = snapshot?.profile.learnerName ?? "";
      const existingAlias = isDefaultDisplayName(snapshot?.profile.displayName)
        ? ""
        : (snapshot?.profile.displayName ?? "");
      setLearnerName(existingName);
      setNickname(existingAlias);
      setStep(0);
      setOpen(true);
    };
    window.addEventListener(OPEN_ONBOARDING_EVENT, handleReopen);
    return () => {
      window.removeEventListener(OPEN_ONBOARDING_EVENT, handleReopen);
    };
  }, [snapshot]);

  async function persistIdentityIfProvided() {
    return runAccountAction(accountContext, async (accountContext) => {
      const cleanLearner = learnerName.trim();
      const cleanNick = nickname.trim();
      if (!cleanLearner && !cleanNick) return;
      const firstWord = cleanLearner.split(/\s+/).filter(Boolean)[0] ?? "";
      const chosenDisplay = cleanNick || firstWord;
      if (!chosenDisplay) return;
      const tone = sanitizeAvatarTone(snapshot?.profile.avatarTone);
      const avatarId = snapshot?.profile.avatarId ?? "fox";
      await accountAction(accountContext, () => updateLocalProfile(chosenDisplay, tone, avatarId, cleanLearner));
      if (!isDefaultDisplayName(chosenDisplay)) {
        void accountAction(accountContext, () => completeStarterMission("mission-profile-complete")).catch(
          () => undefined,
        );
      }
    });
  }

  function handleSkip() {
    return runAccountAction(accountContext, (accountContext) => {
      accountAction(accountContext, () => markOnboardingDone());
      setOpen(false);
    });
  }

  async function handleNext() {
    return runAccountAction(accountContext, async (accountContext) => {
      if (step === 0) {
        setSaving(true);
        try {
          await persistIdentityIfProvided();
        } finally {
          setSaving(false);
        }
        setStep(1);
        return;
      }
      if (step < TOTAL_STEPS - 1) {
        setStep((prev) => prev + 1);
        return;
      }
      accountAction(accountContext, () => markOnboardingDone());
      setOpen(false);
    });
  }

  async function handleFinishAndGoProfile() {
    return runAccountAction(accountContext, async (accountContext) => {
      setSaving(true);
      try {
        await persistIdentityIfProvided();
      } finally {
        setSaving(false);
      }
      accountAction(accountContext, () => markOnboardingDone());
      setOpen(false);
      navigate("/perfil");
    });
  }

  const previewGreeting =
    nickname.trim() ||
    learnerName.trim().split(/\s+/).filter(Boolean)[0] ||
    "Estudante";

  const stepTitles = [
    "Bem-vindo ao Speak UP Study!",
    "Como aproveitar ao máximo",
    "Seu progresso em qualquer aparelho",
  ];

  const stepDescriptions = [
    "Vamos personalizar o app com o seu jeito antes de começar.",
    "Três passos simples para manter o inglês afiado todos os dias.",
    "Comece sem cadastro e sincronize na nuvem quando quiser.",
  ];

  return (
    <AppDialog
      actions={
        <div className="onboarding-actions">
          <button
            className="onboarding-skip-btn"
            onClick={handleSkip}
            type="button"
          >
            Pular
          </button>
          <div className="onboarding-actions__right">
            {step > 0 && (
              <button
                className="btn-pill-outline"
                onClick={() => setStep((prev) => prev - 1)}
                type="button"
              >
                Voltar
              </button>
            )}
            {step === TOTAL_STEPS - 1 && (
              <button
                className="btn-pill-outline"
                disabled={saving}
                onClick={() => void handleFinishAndGoProfile()}
                type="button"
              >
                Conectar Google
              </button>
            )}
            <button
              className="btn-3d-primary btn-3d-primary--sm"
              disabled={saving}
              onClick={() => void handleNext()}
              type="button"
            >
              {step === TOTAL_STEPS - 1 ? "Começar agora!" : "Continuar"}
            </button>
          </div>
        </div>
      }
      description={stepDescriptions[step]}
      onClose={handleSkip}
      open={open}
      title={stepTitles[step]}
    >
      <div className="onboarding-steps" aria-label={`Etapa ${step + 1} de ${TOTAL_STEPS}`}>
        {[0, 1, 2].map((idx) => (
          <span
            className={`onboarding-step-dot${
              idx === step ? " is-active" : idx < step ? " is-done" : ""
            }`}
            key={idx}
          />
        ))}
      </div>

      {step === 0 && (
        <div className="onboarding-pane">
          <label className="onboarding-field">
            <span className="onboarding-field__label">Seu nome (opcional)</span>
            <input
              autoFocus
              className="input-field"
              maxLength={40}
              onChange={(event) => setLearnerName(event.target.value)}
              placeholder="Ex.: Ana Paula"
              type="text"
              value={learnerName}
            />
          </label>

          <label className="onboarding-field">
            <span className="onboarding-field__label">
              Como prefere ser chamado? (apelido)
            </span>
            <input
              className="input-field"
              maxLength={28}
              onChange={(event) => setNickname(event.target.value)}
              placeholder="Ex.: Aninha"
              type="text"
              value={nickname}
            />
          </label>

          <div className="onboarding-preview">
            <span className="pill-tag pill-tag--blue">Prévia</span>
            <p>
              Olá, <strong>{previewGreeting}</strong>! Apenas o apelido e seu
              avatar aparecem na liga semanal.
            </p>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="onboarding-pane onboarding-guide-list">
          <div className="onboarding-guide-item">
            <span className="onboarding-guide-icon onboarding-guide-icon--sky" aria-hidden="true">
              <img
                alt=""
                className="pixel-ui-icon"
                draggable={false}
                height={24}
                src="/ui/home/icon-book.png"
                width={24}
              />
            </span>
            <div>
              <strong>Estudar · Livro Intro</strong>
              <p>
                Explore os 19 tópicos de Gramática e 14 conjuntos visuais de
                Vocabulário com flashcards 3D, Memória e Quiz Rápido.
              </p>
            </div>
          </div>

          <div className="onboarding-guide-item">
            <span className="onboarding-guide-icon onboarding-guide-icon--purple" aria-hidden="true">
              <img
                alt=""
                className="pixel-ui-icon"
                draggable={false}
                height={24}
                src="/ui/home/sparkle.png"
                width={24}
              />
            </span>
            <div>
              <strong>Revisão do Dia (Revisão Espaçada)</strong>
              <p>
                O que você erra volta automaticamente primeiro; quando você
                acerta, o intervalo cresce para fixar na memória.
              </p>
            </div>
          </div>

          <div className="onboarding-guide-item">
            <span className="onboarding-guide-icon onboarding-guide-icon--amber" aria-hidden="true">
              <img
                alt=""
                className="pixel-ui-icon"
                draggable={false}
                height={24}
                src="/ui/home/icon-medal.png"
                width={24}
              />
            </span>
            <div>
              <strong>XP, Sequência e Conquistas</strong>
              <p>
                Poucos minutos por dia mantêm sua chama acesa, sobem seu nível e
                desbloqueiam medalhas na aba Progresso.
              </p>
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="onboarding-pane onboarding-sync-box">
          <div className="onboarding-guide-item">
            <span className="onboarding-guide-icon onboarding-guide-icon--success" aria-hidden="true">
              <AppIcon name="check" size={20} />
            </span>
            <div>
              <strong>Funciona offline desde já</strong>
              <p>
                Seu XP, perfil e fila de revisão ficam salvos automaticamente
                neste navegador.
              </p>
            </div>
          </div>

          <div className="onboarding-guide-item">
            <span className="onboarding-guide-icon onboarding-guide-icon--sky" aria-hidden="true">
              <AppIcon name="user" size={20} />
            </span>
            <div>
              <strong>Sincronize entre celular e computador</strong>
              <p>
                Quando quiser, vincule sua conta Google na aba{" "}
                <strong>Perfil</strong> para levar seu progresso e sua Revisão
                do Dia para outros aparelhos — seu e-mail e foto nunca são
                exibidos.
              </p>
            </div>
          </div>
        </div>
      )}
    </AppDialog>
  );
}
