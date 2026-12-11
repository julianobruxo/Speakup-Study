import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getAuth, type Auth } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore, type Firestore } from "firebase/firestore";

export interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
}

let warnedMissingConfig = false;

function readEnvConfig() {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim() ?? "";
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ?? "";
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() ?? "";
  const storageBucket =
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() ?? "";
  const messagingSenderId =
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() ?? "";
  const appId = import.meta.env.VITE_FIREBASE_APP_ID?.trim() ?? "";

  if (!apiKey || !authDomain || !projectId || !appId) {
    if (import.meta.env.DEV && !warnedMissingConfig) {
      warnedMissingConfig = true;
      const missing = [
        !apiKey && "VITE_FIREBASE_API_KEY",
        !authDomain && "VITE_FIREBASE_AUTH_DOMAIN",
        !projectId && "VITE_FIREBASE_PROJECT_ID",
        !appId && "VITE_FIREBASE_APP_ID",
      ].filter((key): key is string => Boolean(key));
      console.warn(`[firebase] Missing required env keys: ${missing.join(", ")}`);
    }
    return null;
  }

  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
  };
}

let cachedServices: FirebaseServices | null | undefined;

export function isFirebaseConfigured(): boolean {
  return readEnvConfig() !== null;
}

export function getFirebaseServices(): FirebaseServices | null {
  if (cachedServices !== undefined) return cachedServices;
  const config = readEnvConfig();
  if (!config) {
    cachedServices = null;
    return null;
  }
  const app = getApps()[0] ?? initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  // Local integration checks use a demo project and never inherit production credentials.
  if (import.meta.env.DEV && config.projectId.startsWith("demo-") && import.meta.env.VITE_AUTH_FIRST_EMULATORS === "true") {
    connectAuthEmulator(auth, "http://127.0.0.1:19098", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 18081);
  }
  cachedServices = { app, auth, db };
  return cachedServices;
}
