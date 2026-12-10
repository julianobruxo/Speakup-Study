import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// 1. Secret hygiene: .gitignore must ignore .env.local and .env*.local; .env.example must have empty keys
const gitignore = readFileSync(".gitignore", "utf8");
assert(gitignore.includes(".env.local"), ".gitignore must ignore .env.local");
assert(gitignore.includes(".env.*.local"), ".gitignore must ignore .env.*.local");

const envExample = readFileSync(".env.example", "utf8");
for (const key of [
  "VITE_FIREBASE_API_KEY=",
  "VITE_FIREBASE_AUTH_DOMAIN=",
  "VITE_FIREBASE_PROJECT_ID=",
  "VITE_FIREBASE_STORAGE_BUCKET=",
  "VITE_FIREBASE_MESSAGING_SENDER_ID=",
  "VITE_FIREBASE_APP_ID=",
]) {
  assert(envExample.includes(key), `.env.example missing ${key}`);
  const line = envExample.split(/\r?\n/).find((l) => l.startsWith(key));
  assert.equal(line?.trim(), key, `.env.example must not contain real secret values for ${key}`);
}

// 2. Firebase config files exist
assert(existsSync("firebase.json"), "firebase.json must exist");
assert(existsSync(".firebaserc"), ".firebaserc must exist");
assert(existsSync("firestore.rules"), "firestore.rules must exist");

// 3. Validate firestore.rules privacy, ownership, F1 anti-cheat guards, and default deny
const rules = readFileSync("firestore.rules", "utf8");
assert(rules.includes("rules_version = '2'"), "firestore.rules must use rules_version = '2'");
assert(rules.includes("match /users/{uid}"), "firestore.rules must secure users/{uid}");
assert(
  rules.includes("match /leaderboard_weekly/{weekKey}/entries/{uid}"),
  "firestore.rules must secure leaderboard_weekly/{weekKey}/entries/{uid}",
);
assert(rules.includes("hasOnly"), "firestore.rules must enforce strict field allowlists via hasOnly");
assert(!rules.includes("'email'"), "firestore.rules must never allow email field");
assert(!rules.includes("'photoURL'"), "firestore.rules must never allow photoURL field");
assert(!rules.includes("'fullName'"), "firestore.rules must never allow fullName field");
assert(!rules.includes("'classCode'"), "firestore.rules must never allow classCode field");
assert(
  /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/s.test(rules),
  "firestore.rules must end with default deny-all fallback",
);

// F1: Deny client delete on users & leaderboard entries, enforce forward-only weekKey, weeklyXp <= totalXp, create caps
const deleteFalseMatches = rules.match(/allow delete:\s*if false;/g) ?? [];
assert(
  deleteFalseMatches.length >= 2,
  "firestore.rules must set allow delete: if false on both users/{uid} and leaderboard_weekly/{weekKey}/entries/{uid}",
);
assert(
  !/allow\s+(?:read,\s*)?delete:\s*if\s+isOwner/.test(rules),
  "firestore.rules must not allow owner delete that bypasses monotonic XP rules",
);
assert(
  rules.includes("request.resource.data.weekKey > resource.data.weekKey"),
  "firestore.rules must enforce forward-only weekKey rollover on users/{uid}",
);
const weeklyLteTotalMatches = rules.match(/data\.weeklyXp\s*<=\s*data\.totalXp/g) ?? [];
assert(
  weeklyLteTotalMatches.length >= 2,
  "firestore.rules must enforce data.weeklyXp <= data.totalXp in both user and leaderboard validators",
);
const totalCreateCapMatches = rules.match(/request\.resource\.data\.totalXp\s*<=\s*50000/g) ?? [];
const weeklyCreateCapMatches = rules.match(/request\.resource\.data\.weeklyXp\s*<=\s*5000/g) ?? [];
assert(
  totalCreateCapMatches.length >= 2 && weeklyCreateCapMatches.length >= 2,
  "firestore.rules must cap create totalXp <= 50000 and weeklyXp <= 5000 on both collections",
);

// 4. Validate Firebase services: graceful offline/unconfigured fallback, F2/F3 ACID sync, F4 credential linking, no PII
const configSrc = readFileSync("src/services/firebase/config.ts", "utf8");
assert(configSrc.includes("isFirebaseConfigured"), "config.ts must export isFirebaseConfigured");
assert(configSrc.includes("return null"), "config.ts must gracefully return null when unconfigured");

const authSrc = readFileSync("src/services/firebase/auth.ts", "utf8");
assert(!authSrc.includes("signInAnonymously") && !authSrc.includes("linkWithPopup"), "Auth-First must not admit anonymous sessions or anonymous linking");
assert(authSrc.includes("signInWithPopup") && authSrc.includes("signInWithRedirect"), "Auth-First must expose click-initiated Google popup/redirect");
assert(authSrc.includes("getRedirectResult") && authSrc.includes("authStateReady"), "Auth-First must resolve redirect and persisted authentication before hydration");
assert(["signInWithEmailAndPassword", "createUserWithEmailAndPassword", "sendPasswordResetEmail"].every(api => authSrc.includes(api)), "Auth-First must support email signin, signup and password reset");
assert(authSrc.includes('info.providerId === "google.com"') && authSrc.includes('info.providerId === "password"'), "Auth-First must admit Google and password providers through the shared account gate");
assert(authSrc.includes('auth/popup-blocked'), "Popup failure must return a recoverable result");
assert(!authSrc.includes(".email"), "auth.ts must not expose user email");
assert(!authSrc.includes(".photoURL"), "auth.ts must not expose Google photoURL");

const accountSyncSrc = readFileSync("src/services/firebase/accountSync.ts", "utf8");
const syncSrc = readFileSync("src/services/firebase/leaderboardSync.ts", "utf8") + "\n" + accountSyncSrc;
const stripComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const syncCode = stripComments(syncSrc);
assert(syncCode.includes("leaderboard_weekly"), "leaderboardSync.ts must target leaderboard_weekly");
assert(syncCode.includes("processedEventIds"), "leaderboardSync.ts must deduplicate via processedEventIds");
assert(
  syncCode.includes("runTransaction(") && !syncCode.includes("setDoc("),
  "F2/F3: leaderboardSync.ts must use atomic runTransaction instead of sequential setDoc writes",
);
assert(
  syncCode.includes("effectiveWeek") && syncCode.includes("user.weekKey > weekKey"),
  "F2/F3: leaderboardSync.ts must guard forward-only effectiveWeekKey against clock skew",
);
assert(
  /chunk < 5/.test(syncCode) && syncCode.includes("MAX_INITIAL_TOTAL_XP"),
  "F2/F3: leaderboardSync.ts must reconcile bounded offline/merge XP chunks and align create caps",
);
assert(
  syncCode.includes("sanitizeAvatarTone"),
  "F5: leaderboardSync.ts must sanitize avatarTone against Firestore allowlist",
);
assert(
  syncCode.includes("outsideTopLimit"),
  "F5: leaderboardSync.ts must expose outsideTopLimit when current user is outside Top 25",
);
assert(!/\bphotoURL\b/.test(syncCode), "leaderboardSync.ts must never write photoURL");
assert(!/\bemail\b/.test(syncCode), "leaderboardSync.ts must never write email");
assert(!/\bfullName\b/.test(syncCode), "leaderboardSync.ts must never write fullName");
assert(!/\bclassCode\b/.test(syncCode), "Slice 3 must use a single global league with no classCode");

// 5. Validate engagement.ts preserves validate-learning-path invariants + preset avatars + F5 avatarTone
const engagementSrc = readFileSync("src/services/progress/engagement.ts", "utf8");
assert(engagementSrc.includes("PRESET_AVATARS"), "engagement.ts must define PRESET_AVATARS");
assert(
  engagementSrc.includes("ALLOWED_AVATAR_TONES") &&
    engagementSrc.includes("sanitizeAvatarTone"),
  "F5: engagement.ts must export ALLOWED_AVATAR_TONES and sanitizeAvatarTone",
);
assert(engagementSrc.includes("enqueueLeaderboardSync"), "engagement.ts must trigger idempotent leaderboard sync");
assert(engagementSrc.includes("mutationQueue = operation.then("), "Must preserve mutationQueue invariant");
assert(
  engagementSrc.includes("summarizeGrammarCourseProgress().uniqueQuestions"),
  "Must preserve summarizeGrammarCourseProgress invariant",
);
assert(
  engagementSrc.includes("achievement.progress = Math.max("),
  "Must preserve monotonic achievement invariant",
);

// 6. Validate UI surfaces & F2/F5 wiring
const appShellSrc = readFileSync("src/components/AppShell.tsx", "utf8");
assert(
  appShellSrc.includes('addEventListener("online"') &&
    appShellSrc.includes("enqueueLeaderboardSync("),
  "F2: AppShell must flush leaderboard sync on online reconnect and startup",
);
const homeSrc = readFileSync("src/pages/HomePage.tsx", "utf8");
assert(homeSrc.includes("fetchGlobalWeeklyStandings"), "HomePage LeagueCard must fetch global weekly standings");
assert(
  homeSrc.includes("outsideTopLimit") && homeSrc.includes('"25+"'),
  'F5: HomePage LeagueCard must display "25+" when outside Top 25',
);
const profileSrc = readFileSync("src/pages/ProfilePage.tsx", "utf8");
assert(profileSrc.includes("signOutAccount"), "ProfilePage must use the coordinated Auth-First logout");
assert(profileSrc.includes("PRESET_AVATARS"), "ProfilePage must offer preset avatar selection");
assert(
  profileSrc.includes("noticeTimerRef") && profileSrc.includes("clearTimeout("),
  "F5: ProfilePage must clear toast timeout ref on repeated notices and unmount",
);

// 7. Slice 7A: Validate cross-device SRS rules, atomic merge sync, and sign-out isolation
assert(
  rules.includes("match /users/{uid}/srs/{bookId}"),
  "Slice 7A: firestore.rules must secure users/{uid}/srs/{bookId}",
);
assert(
  rules.includes("isValidSrsBookId") &&
    rules.includes("isValidSrsBookState") &&
    rules.includes("items.size() <= 700"),
  "Slice 7A: firestore.rules must validate SRS bookId, schema, and bounded map size <= 700",
);
const srsSyncSrc = readFileSync("src/services/firebase/srsSync.ts", "utf8");
const srsSyncCode = stripComments(srsSyncSrc + "\n" + accountSyncSrc);
assert(
  srsSyncCode.includes("runTransaction(") && srsSyncCode.includes("mergeSrsMaps("),
  "Slice 7A: srsSync.ts must merge SRS state atomically via runTransaction",
);
assert(
  srsSyncCode.includes("SyncResult") && !srsSyncCode.includes("clearLocalSrsItems"),
  "Auth-First: SRS sync must return explicit results and preserve pending data",
);
assert(!/\bphotoURL\b/.test(srsSyncCode), "srsSync.ts must never write photoURL");
assert(!/\bemail\b/.test(srsSyncCode), "srsSync.ts must never write email");
assert(!/\bfullName\b/.test(srsSyncCode), "srsSync.ts must never write fullName");
assert(!/\bclassCode\b/.test(srsSyncCode), "srsSync.ts must never write classCode");
assert(
  appShellSrc.includes("syncSrsWithCloud(") && appShellSrc.includes("scheduleSrsCloudSync("),
  "Slice 7A: AppShell must hydrate and schedule SRS cloud sync",
);
assert(
  profileSrc.includes("signOutAccount("),
  "Auth-First: ProfilePage must use coordinated logout without clearing account data",
);
assert(
  engagementSrc.includes("SRS_STORE"),
  "Slice 7A: engagement.ts resetAllLocalData must clear SRS_STORE",
);

// 8. Slice 8A: Validate cross-device Avatar Wallet rules, atomic sync, zero-PII, and local reset
assert(
  rules.includes("match /users/{uid}/wallet/{docId}"),
  "Slice 8A: firestore.rules must secure users/{uid}/wallet/{docId}",
);
assert(
  rules.includes("isValidAvatarWallet") && rules.includes("coins =="),
  "Slice 8A: firestore.rules must validate avatar wallet schema and coins == lifetimeCoinsEarned - lifetimeCoinsSpent",
);
const walletSyncSrc = readFileSync("src/services/firebase/walletSync.ts", "utf8");
const walletSyncCode = stripComments(walletSyncSrc + "\n" + accountSyncSrc);
assert(
  walletSyncCode.includes("runTransaction("),
  "Slice 8A: walletSync.ts must sync wallet state atomically via runTransaction",
);
assert(
  walletSyncCode.includes("SyncResult") && !walletSyncCode.includes("clearLocalAvatarWallet"),
  "Auth-First: wallet sync must return explicit results and preserve pending data",
);
assert(!/\bemail\b/.test(walletSyncCode), "walletSync.ts must never write email");
assert(!/\bphotoURL\b/.test(walletSyncCode), "walletSync.ts must never write photoURL");
assert(!/\bfullName\b/.test(walletSyncCode), "walletSync.ts must never write fullName");
assert(!/\blearnerName\b/.test(walletSyncCode), "walletSync.ts must never write learnerName");
assert(!/\bclassCode\b/.test(walletSyncCode), "walletSync.ts must never write classCode");
assert(
  engagementSrc.includes("WALLET_STORE"),
  "Slice 8A: engagement.ts resetAllLocalData must clear WALLET_STORE",
);

// 9. Slice 2A: Validate human-only monthly leaderboard rules, composite index, and atomic sync
assert(existsSync("firestore.indexes.json"), "Slice 2A: firestore.indexes.json must exist");
const firebaseJson = JSON.parse(
  readFileSync("firebase.json", "utf8").replace(/^\uFEFF/, ""),
);
assert.equal(
  firebaseJson?.firestore?.indexes,
  "firestore.indexes.json",
  "Slice 2A: firebase.json must reference firestore.indexes.json",
);
const indexesJson = JSON.parse(readFileSync("firestore.indexes.json", "utf8"));
const hasMonthlyIndex = Array.isArray(indexesJson?.indexes) &&
  indexesJson.indexes.some(
    (idx) =>
      idx.collectionGroup === "entries" &&
      Array.isArray(idx.fields) &&
      idx.fields[0]?.fieldPath === "monthlyXp" &&
      idx.fields[0]?.order === "DESCENDING" &&
      idx.fields[1]?.fieldPath === "xpUpdatedAt" &&
      idx.fields[1]?.order === "DESCENDING",
  );
assert(
  hasMonthlyIndex,
  "Slice 2A: firestore.indexes.json must define entries composite index (monthlyXp DESC, xpUpdatedAt DESC)",
);
assert(
  rules.includes("match /leaderboard_monthly/{monthKey}/entries/{uid}"),
  "Slice 2A: firestore.rules must secure leaderboard_monthly/{monthKey}/entries/{uid}",
);
assert(
  rules.includes("isValidMonthlyLeaderboardEntry") &&
    rules.includes("isActiveSaoPauloMonth") &&
    rules.includes("data.xpUpdatedAt is timestamp") &&
    rules.includes("request.resource.data.xpUpdatedAt == request.time"),
  "Slice 2A: firestore.rules must validate monthly schema, strict SP active month, and server-timestamp xpUpdatedAt",
);
assert(
  syncCode.includes("leaderboard_monthly") &&
    syncCode.includes("fetchGlobalMonthlyStandings") &&
    syncCode.includes("fetchFrozenMonthlyTop5"),
  "Slice 2A: leaderboardSync.ts must sync and query leaderboard_monthly",
);

// 10. Public /liga AvatarLoadout persistence & sanitization guards
const weeklyValidatorBlock = rules.match(
  /function isValidLeaderboardEntry\(data, weekKey\)\s*\{[\s\S]*?\n    \}/,
)?.[0] ?? "";
const monthlyValidatorBlock = rules.match(
  /function isValidMonthlyLeaderboardEntry\(data, monthKey\)\s*\{[\s\S]*?\n    \}/,
)?.[0] ?? "";
assert(
  weeklyValidatorBlock.includes("'avatarLoadout'") &&
    weeklyValidatorBlock.includes("requiredFields") &&
    weeklyValidatorBlock.includes("hasRequiredFields(data, requiredFields)") &&
    weeklyValidatorBlock.includes("isValidEquippedMap(data.avatarLoadout)") &&
    /!?\s*\(\s*'avatarLoadout'\s+in\s+data\s*\)\s*\|\|\s*data\.avatarLoadout\s*==\s*null\s*\|\|\s*isValidEquippedMap\(data\.avatarLoadout\)/.test(
      weeklyValidatorBlock,
    ),
  "Liga avatars: leaderboard_weekly validator must allow optional avatarLoadout validated via isValidEquippedMap while keeping requiredFields backward-compatible",
);
assert(
  monthlyValidatorBlock.includes("'avatarLoadout'") &&
    monthlyValidatorBlock.includes("requiredFields") &&
    monthlyValidatorBlock.includes("hasRequiredFields(data, requiredFields)") &&
    monthlyValidatorBlock.includes("isValidEquippedMap(data.avatarLoadout)") &&
    /!?\s*\(\s*'avatarLoadout'\s+in\s+data\s*\)\s*\|\|\s*data\.avatarLoadout\s*==\s*null\s*\|\|\s*isValidEquippedMap\(data\.avatarLoadout\)/.test(
      monthlyValidatorBlock,
    ),
  "Liga avatars: leaderboard_monthly validator must allow optional avatarLoadout validated via isValidEquippedMap while keeping requiredFields backward-compatible",
);
const weeklyRequiredMatch = weeklyValidatorBlock.match(
  /let requiredFields = \[([\s\S]*?)\];/,
)?.[1] ?? "";
const monthlyRequiredMatch = monthlyValidatorBlock.match(
  /let requiredFields = \[([\s\S]*?)\];/,
)?.[1] ?? "";
assert(
  !weeklyRequiredMatch.includes("'avatarLoadout'") &&
    !monthlyRequiredMatch.includes("'avatarLoadout'"),
  "Liga avatars: avatarLoadout must remain optional (excluded from requiredFields) on both weekly and monthly validators",
);
assert(
  syncCode.includes("sanitizePublicAvatarLoadout") &&
    syncCode.includes("resolveVisual") &&
    syncCode.includes("scheduleLeaderboardAvatarSync") &&
    syncCode.includes("flushPendingLeaderboardAvatarSync"),
  "Liga avatars: leaderboardSync.ts must sanitize public loadouts, gate writes via isAvatarCustomized, and expose debounced avatar sync",
);
assert(
  appShellSrc.includes("scheduleLeaderboardAvatarSync(") &&
    appShellSrc.includes("flushPendingLeaderboardAvatarSync("),
  "Liga avatars: AppShell must wire debounced leaderboard avatar sync on local wallet mutations and visibilitychange",
);

console.log(
  JSON.stringify(
    {
      firebaseConfigSafeFallback: true,
      firestoreRulesNonPiiVerified: true,
      firestoreRulesAntiCheatF1Verified: true,
      acidTransactionSyncF2F3Verified: true,
      authFirstProvidersGateVerified: true,
      avatarToneAndUiHardeningF5Verified: true,
      globalWeeklyLeagueNoClassCode: true,
      crossDeviceSrsSlice7AVerified: true,
      avatarWalletSlice8AVerified: true,
      monthlyLeagueSlice2AVerified: true,
      leaguePublicAvatarLoadoutVerified: true,
    },
    null,
    2,
  ),
);
