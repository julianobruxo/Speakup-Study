import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../../', import.meta.url));
const ports = { auth: 19099, firestore: 18080, hub: 14400, logging: 14500, vite: 15173, cdp: 19222 };
const project = 'demo-speakup-sync';

// A worker serves a blank origin, never the application bootstrap or its auth.
if (process.argv.includes('--vite-worker')) {
  const { createServer } = await import('vite');
  const server = await createServer({
    root, configFile: false, envFile: false,
    optimizeDeps: { include: ['firebase/app', 'firebase/auth', 'firebase/firestore'] },
    server: { host: '127.0.0.1', port: ports.vite, strictPort: true },
    plugins: [{ name: 'sync-preflight', configureServer(vite) {
      vite.middlewares.use('/__sync-preflight', (_request, response) => {
        response.setHeader('Content-Type', 'text/html');
        response.end('<!doctype html><title>Account sync preflight</title>');
      });
    } }],
  });
  await server.listen();
} else {
  await preflight();
}

async function preflight() {
  const children = [];
  let bridge;
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'speakup-sync-preflight-'));
  let failure;
  const watchdog = setTimeout(() => { failure = new Error('Preflight deadline exceeded'); }, 180_000);
  const log = (message) => console.log(message);
  function start(binary, args, env, input = 'ignore') {
    const child = spawn(binary, args, { cwd: temporary, env, windowsHide: true, stdio: [input, 'pipe', 'pipe'] });
    const entry = { child, output: '', error: null };
    children.push(entry);
    child.stdout.on('data', (chunk) => { entry.output += chunk; });
    child.stderr.on('data', (chunk) => { entry.output += chunk; });
    child.on('error', (error) => { entry.error = error; });
    return entry;
  }
  async function until(check, label, timeout = 45_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (failure) throw failure;
      for (const entry of children) {
        if (entry.error) throw entry.error;
        if (entry.child.exitCode !== null) {
          throw new Error(`Child exited (${entry.child.exitCode}) during ${label}:\n${entry.output}`);
        }
      }
      try { if (await check()) return; } catch { /* readiness retry */ }
      await delay(100);
    }
    throw new Error(`Timeout: ${label}\n${children.map((entry) => entry.output).join('\n')}`);
  }
  try {
    assert.match(process.version, /^v22\./, 'Node 22.x required');
    log(`Node ${process.version}`);
    const javaHome = process.env.SPEAKUP_SYNC_JAVA_HOME || 'C:\\Program Files\\Microsoft\\jdk-21.0.11.10-hotspot';
    const java = spawnSync(path.join(javaHome, 'bin', 'java.exe'), ['-version'], { encoding: 'utf8', windowsHide: true });
    assert.ifError(java.error);
    assert.equal(java.status, 0, java.stderr);
    assert.match(java.stderr, /version "21\./, 'Explicit Java 21 required');
    log(java.stderr.trim());
    const cliRoot = path.join(process.env.APPDATA, 'npm', 'node_modules', 'firebase-tools');
    const cli = path.join(cliRoot, 'lib', 'bin', 'firebase.js');
    log(`Firebase CLI ${JSON.parse(await readFile(path.join(cliRoot, 'package.json'), 'utf8')).version}`);
    // Do not inherit provider credentials, auth tokens, or the global CLI config.
    const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'TEMP', 'TMP']
      .filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
    Object.assign(env, {
      PATH: `${path.join(javaHome, 'bin')}${path.delimiter}${process.env.PATH}`,
      JAVA_HOME: javaHome, XDG_CONFIG_HOME: path.join(temporary, 'config'),
      FIREBASE_EMULATORS_PATH: path.join(os.homedir(), '.cache', 'firebase', 'emulators'),
      CI: 'true', FIREBASE_CLI_DISABLE_MOTD: 'true', NO_UPDATE_NOTIFIER: '1',
      GCE_METADATA_HOST: '127.0.0.1:1',
    });
    for (const port of Object.values(ports)) {
      const probe = net.createServer();
      probe.listen(port, '127.0.0.1');
      await once(probe, 'listening');
      await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
    }
    await copyFile(path.join(root, 'firestore.rules'), path.join(temporary, 'firestore.rules'));
    const config = path.join(temporary, 'firebase.json');
    await writeFile(config, JSON.stringify({
      firestore: { rules: 'firestore.rules' },
      emulators: {
        auth: { host: '127.0.0.1', port: ports.auth },
        firestore: { host: '127.0.0.1', port: ports.firestore },
        hub: { host: '127.0.0.1', port: ports.hub },
        logging: { host: '127.0.0.1', port: ports.logging },
        ui: { enabled: false }, singleProjectMode: true,
      },
    }));
    log(`Starting Auth + Firestore: ${project}, ports ${ports.auth}/${ports.firestore}`);
    start(process.execPath, [cli, 'emulators:start', '--only', 'auth,firestore', '--project', project, '--config', config, '--non-interactive'], env);
    await until(async () => {
      const response = await fetch(`http://127.0.0.1:${ports.hub}/emulators`);
      const active = await response.json();
      return active.auth && active.firestore;
    }, 'Auth + Firestore emulator startup');
    log('PASS Auth + Firestore emulators ready');
    start(process.execPath, [fileURLToPath(import.meta.url), '--vite-worker'], env);
    await until(async () => (await fetch(`http://127.0.0.1:${ports.vite}/__sync-preflight`)).ok, 'Vite startup');
    const profile = path.join(temporary, 'browser');
    await mkdir(profile);
    const python = process.env.SPEAKUP_SYNC_PYTHON || path.join(process.env.LOCALAPPDATA, 'Python', 'pythoncore-3.14-64', 'python.exe');
    const browserProcess = start(python, ['-B', fileURLToPath(new URL('./browser_bridge.py', import.meta.url)),
      '--profile', profile, '--origin', `http://127.0.0.1:${ports.vite}`,
      '--allowed-ports', [ports.vite, ports.auth, ports.firestore].join(',')], env, 'pipe');
    bridge = createBridge(browserProcess.child);
    const versions = await bridge.ready;
    log(`Browser transport Python ${versions.python} / Playwright ${versions.playwright} / Chrome ${versions.browser}`);
    async function tab() {
      const page = await bridge.send('tab');
      return { evaluate: (expression) => bridge.send('evaluate', { page, expression }) };
    }
    const first = await tab();
    const second = await tab();
    const proof = await first.evaluate(`(async () => {
      const { getProgressDatabase } = await import('/src/services/progress/localProgress.ts');
      const db = await getProgressDatabase();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('engagement', 'readwrite');
        tx.objectStore('engagement').put({ key: 'preflight', proof: true });
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
      });
      const persisted = await new Promise((resolve, reject) => {
        const request = db.transaction('engagement').objectStore('engagement').get('preflight');
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      db.close();
      const { initializeApp } = await import('/node_modules/.vite/deps/firebase_app.js');
      const { getAuth, connectAuthEmulator, signInAnonymously } = await import('/node_modules/.vite/deps/firebase_auth.js');
      const { getFirestore, connectFirestoreEmulator, doc, runTransaction, getDocFromServer } = await import('/node_modules/.vite/deps/firebase_firestore.js');
      const app = initializeApp({ projectId: '${project}', apiKey: 'demo-only', appId: 'demo-only' });
      const auth = getAuth(app);
      connectAuthEmulator(auth, 'http://127.0.0.1:${ports.auth}', { disableWarnings: true });
      const firestore = getFirestore(app); connectFirestoreEmulator(firestore, '127.0.0.1', ${ports.firestore});
      const { user } = await signInAnonymously(auth);
      const reference = doc(firestore, 'users', user.uid, 'srs', 'intro');
      const run = () => runTransaction(firestore, async (tx) => {
        const old = await tx.get(reference);
        tx.set(reference, { schemaVersion: 1, items: {}, updatedAt: old.exists() ? 'second-transaction' : 'first-transaction' });
      });
      await run(); await run();
      return { indexedDB: persisted.proof, transaction: (await getDocFromServer(reference)).data().updatedAt };
    })()`);
    assert.deepEqual(proof, { indexedDB: true, transaction: 'second-transaction' });
    log('PASS real Vite production module + IndexedDB write/read + authenticated Firestore transaction/server read');
    await first.evaluate(`(() => {
      window.lockEntered = false;
      window.lockDone = navigator.locks.request('speakup-account-state-v1', async () => {
        window.lockEntered = true;
        await new Promise(resolve => { window.releaseLock = resolve; });
      });
      return true;
    })()`);
    await until(() => first.evaluate('window.lockEntered'), 'first lock acquisition', 5_000);
    await second.evaluate(`(() => {
      window.lockEntered = false;
      window.lockDone = navigator.locks.request('speakup-account-state-v1', () => { window.lockEntered = true; });
      return true;
    })()`);
    await delay(150);
    assert.equal(await second.evaluate('window.lockEntered'), false);
    const locks = await second.evaluate('navigator.locks.query()');
    assert.equal(locks.held.filter(lock => lock.name === 'speakup-account-state-v1').length, 1);
    assert.equal(locks.pending.filter(lock => lock.name === 'speakup-account-state-v1').length, 1);
    await first.evaluate('window.releaseLock(); window.lockDone.then(() => true)');
    await second.evaluate('window.lockDone.then(() => true)');
    assert.equal(await second.evaluate('window.lockEntered'), true);
    log('PASS two-tab Web Lock mutual exclusion and release');
    assert.equal(await first.evaluate(`fetch('https://example.invalid/sync-network-probe').then(() => false, () => true)`), true);
    assert((await bridge.send('blocked')).includes('https://example.invalid/sync-network-probe'));
    log('PASS browser external network request blocked');
  } catch (error) {
    failure = error;
  } finally {
    clearTimeout(watchdog);
    if (bridge) {
      try { await bridge.send('close'); } catch (error) { failure ||= error; }
      bridge.dispose();
    }
    for (const { child } of children.reverse()) {
      if (!child.pid || child.exitCode !== null) continue;
      const killed = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true });
      if (killed.error || killed.status !== 0) {
        failure ||= new Error(`Process-tree cleanup failed for ${child.pid}: ${killed.stderr || killed.error}`);
      }
      child.stdin?.destroy();
      child.stdout?.destroy();
      child.stderr?.destroy();
    }
    log(`Artifacts (isolated config/logs/profile): ${temporary}`);
    // Profiles and logs remain available for inspection; no recursive deletion.
    for (const port of Object.values(ports)) {
      const open = await new Promise((resolve) => {
        const socket = net.connect({ host: '127.0.0.1', port });
        socket.setTimeout(500);
        socket.once('connect', () => { socket.destroy(); resolve(true); });
        socket.once('error', () => resolve(false));
        socket.once('timeout', () => { socket.destroy(); resolve(false); });
      });
      if (open) failure ||= new Error(`Teardown left port ${port} open`);
      log(`${open ? 'FAIL' : 'PASS'} teardown port ${port} ${open ? 'open' : 'closed'}`);
    }
    log(failure ? `BLOCKED_TEST_INFRA: ${failure.stack}` : 'PASS clean teardown; STEP_0_PASS');
    if (failure) process.exitCode = 1;
  }
}

function createBridge(child) {
  let sequence = 0;
  const pending = new Map();
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const readyTimer = setTimeout(() => rejectReady(new Error('Playwright startup timeout')), 30_000);
  const lines = createInterface({ input: child.stdout });
  const rejectAll = (error) => {
    clearTimeout(readyTimer);
    rejectReady(error);
    for (const task of pending.values()) { clearTimeout(task.timer); task.reject(error); }
    pending.clear();
  };
  child.on('error', rejectAll);
  child.on('exit', (code) => rejectAll(new Error(`Playwright bridge exited (${code})`)));
  lines.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { rejectAll(new Error(`Invalid bridge output: ${line}`)); return; }
    if (message.ready) { clearTimeout(readyTimer); resolveReady(message); }
    if (message.fatal) rejectAll(new Error(message.fatal));
    if (message.id) {
      const task = pending.get(message.id);
      if (!task) return;
      pending.delete(message.id);
      clearTimeout(task.timer);
      if (message.error) task.reject(new Error(message.error));
      else task.resolve(message.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Playwright timeout: ${method}`)); }, 30_000);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ id, method, ...params }) + '\n');
  });
  return {
    ready, send,
    dispose: () => { rejectAll(new Error('Playwright bridge closed')); lines.close(); child.stdin.end(); },
  };
}
