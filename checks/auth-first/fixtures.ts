import { GoogleAuthProvider, createUserWithEmailAndPassword, signInAnonymously, signInWithCustomToken, signInWithEmailAndPassword, signInWithCredential } from "firebase/auth";
import { doc, getDocFromServer, setDoc, serverTimestamp, disableNetwork, enableNetwork, writeBatch } from "firebase/firestore";
import { getFirebaseServices } from "../../src/services/firebase/config";
import * as session from "../../src/services/progress/accountSession";
import * as sync from "../../src/services/firebase/accountSync";
import * as engagement from "../../src/services/progress/engagement";
import * as wallet from "../../src/services/progress/avatarWallet";
import * as srs from "../../src/services/progress/spacedRepetition";
import * as storage from "../../src/services/progress/localProgress";
import * as auth from "../../src/services/firebase/auth";
import * as catalog from "../../src/content/avatars/catalog";
import * as courses from "../../src/services/progress/grammarCourseProgress";
import * as metadata from "../../src/services/progress/syncMetadata";
export const api = { session, sync, engagement, wallet, srs, storage, auth, catalog, courses, metadata };
export const firestore = { doc, getDocFromServer, setDoc, serverTimestamp };
export async function reactModules() {
  const [React, dom, router] = await Promise.all([import("react"), import("react-dom/client"), import("react-router-dom")]);
  return { React, createRoot: dom.createRoot, MemoryRouter: router.MemoryRouter, Routes: router.Routes, Route: router.Route };
}
export async function rejectedProvider(kind: "anonymous" | "custom") {
  const service = getFirebaseServices()!;
  if (kind === "anonymous") await signInAnonymously(service.auth);
  else {
    const encode = (value: unknown) => btoa(JSON.stringify(value)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
    await signInWithCustomToken(service.auth, `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ uid: "custom-provider-rejected", aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit", iss: "local@example.test", sub: "local@example.test", iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+3600 })}.local-signature`);
  }
}
type SeedOverrides = { user?: Record<string, unknown>; wallet?: Record<string, unknown> };
export async function setup(uid: string, seed = true, coins = 500, overrides: SeedOverrides = {}) {
  const services = getFirebaseServices()!;
  const encode = (value: unknown) => btoa(JSON.stringify(value)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const token = `${encode({ alg: "none" })}.${encode({ sub: uid, aud: "demo-speakup-auth-first", iss: "https://accounts.google.com", email: `${uid}@example.test`, email_verified: true, iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+3600 })}.`;
  if (sessionStorage.getItem("auth-first-provider") === "password") {
    const email = `${uid}@example.test`, password = "Local-check-123!";
    try { await signInWithEmailAndPassword(services.auth, email, password); }
    catch (error) {
      if (!["auth/invalid-credential", "auth/user-not-found"].includes((error as { code: string }).code)) throw error;
      await createUserWithEmailAndPassword(services.auth, email, password);
    }
  } else await signInWithCredential(services.auth, GoogleAuthProvider.credential(token));
  uid = services.auth.currentUser!.uid;
  const context = session.beginAccount(uid);
  if (seed) {
    const base = wallet.createDefaultAvatarWallet();
    const user = { displayName: "Perfil PC", avatarId: "owl", avatarTone: "green", totalXp: 1000, weeklyXp: 1000, ...overrides.user };
    await Promise.all([
      setDoc(doc(services.db, "users", uid), { ...user, weekKey: engagement.getWeekKey(), processedEventIds: [], updatedAt: serverTimestamp() }),
      setDoc(doc(services.db, "users", uid, "wallet", "avatar"), { schemaVersion: 1, coins, lifetimeCoinsEarned: coins, lifetimeCoinsSpent: 0, ownedItemIds: [], equipped: { ...base.equipped, skinTone: "tan" }, processedCoinEventIds: [], ...overrides.wallet, updatedAt: serverTimestamp() }),
      setDoc(doc(services.db, "users", uid, "srs", "intro"), { schemaVersion: 1, items: {}, updatedAt: serverTimestamp() }),
      setDoc(doc(services.db, "leaderboard_monthly", engagement.getMonthKey(), "entries", uid), { displayName: user.displayName, avatarId: user.avatarId, avatarTone: user.avatarTone, totalXp: user.totalXp, monthlyXp: user.totalXp, monthKey: engagement.getMonthKey(), xpUpdatedAt: serverTimestamp(), updatedAt: serverTimestamp() }),
    ]);
  }
  return { uid: services.auth.currentUser!.uid, context };
}
export async function hydrate() { return sync.hydrateAccount(session.getAccountStatus().context!); }
export async function local() { return sync.readLocalAccount(session.getAccountStatus().context!); }
export async function remote(kind = "user") {
  const services = getFirebaseServices()!, uid = session.getAccountStatus().context!.uid;
  if (kind === "weekly") return (await getDocFromServer(doc(services.db,"leaderboard_weekly",engagement.getWeekKey(),"entries",uid))).data();
  const ref = kind === "wallet" ? doc(services.db,"users",uid,"wallet","avatar") : kind === "srs" ? doc(services.db,"users",uid,"srs","intro") : kind === "monthly" ? doc(services.db,"leaderboard_monthly",engagement.getMonthKey(),"entries",uid) : doc(services.db,"users",uid);
  return (await getDocFromServer(ref)).data();
}
export async function offline() { await (globalThis as typeof globalThis & { __setFirestoreOffline?: (offline: boolean) => Promise<void> }).__setFirestoreOffline?.(true); await disableNetwork(getFirebaseServices()!.db); }
export async function online() { await (globalThis as typeof globalThis & { __setFirestoreOffline?: (offline: boolean) => Promise<void> }).__setFirestoreOffline?.(false); await enableNetwork(getFirebaseServices()!.db); }
export function services() { return getFirebaseServices()!; }
export async function atomicProfileWallet(displayName: string, coins: number) {
  const service = services(), uid = service.auth.currentUser!.uid;
  const batch = writeBatch(service.db);
  batch.update(doc(service.db, "users", uid), { displayName, updatedAt: serverTimestamp() });
  batch.update(doc(service.db, "users", uid, "wallet", "avatar"), { coins, lifetimeCoinsEarned: coins, updatedAt: serverTimestamp() });
  await batch.commit();
}
// Model an already accepted bundle purchase, including catalog entries since
// retired. The public purchase UI continues to reject retired items.
export async function queueHistoricalPurchase(itemId: string) {
  const database = await storage.getProgressDatabase();
  const tx = metadata.progressTransaction(database, "avatarWallet", "readwrite"), done = sync.idbDone(tx);
  const before = await sync.idbResult<wallet.AvatarWalletRecord>(tx.objectStore("avatarWallet").get("local-player"));
  const item = catalog.getAvatarItem(itemId)!;
  const bundle = catalog.getBundlePricing(item, before.ownedItemIds);
  const componentIds = bundle ? bundle.missingIds : [item.id];
  const price = bundle ? bundle.effectivePrice : item.price;
  const after = { ...before, lifetimeCoinsSpent: before.lifetimeCoinsSpent + price, coins: before.coins - price,
    ownedItemIds: [...new Set([...before.ownedItemIds, ...componentIds])] };
  metadata.recordWalletDelta(tx, before, after, { itemId, componentIds });
  tx.objectStore("avatarWallet").put(after);
  await done;
}
export async function renameRemote(displayName: string) {
  const service = services();
  await setDoc(doc(service.db, "users", service.auth.currentUser!.uid), { displayName, updatedAt: serverTimestamp() }, { merge: true });
}
export async function settle() {
  let result: sync.SyncResult = { status: "partial_pending" };
  for (let attempt = 0; attempt < 10 && result.status === "partial_pending"; attempt++) result = await sync.flushAccount();
  return result;
}
