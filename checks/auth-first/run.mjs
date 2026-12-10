import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, copyFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
const project = 'demo-speakup-auth-first';
const port = 15174;
if (process.argv.includes('--serve')) {
  const { createServer } = await import('vite');
  const values = { VITE_FIREBASE_API_KEY: 'demo-key', VITE_FIREBASE_AUTH_DOMAIN: '127.0.0.1:15174',
    VITE_FIREBASE_PROJECT_ID: project, VITE_FIREBASE_APP_ID: 'demo-app', VITE_AUTH_FIRST_EMULATORS: 'true' };
  const server = await createServer({ root, envDir: false,
    define: Object.fromEntries(Object.entries(values).map(([key, value]) => [`import.meta.env.${key}`, JSON.stringify(value)])),
    server: { host: '127.0.0.1', port, strictPort: true },
    plugins: [{ name: 'auth-first-baseline', enforce: 'pre', async load(id) {
      if (!process.env.SPEAKUP_AUTH_FIRST_BASELINE) return null;
      const relative = path.relative(root, id.split('?')[0]);
      if (!relative.startsWith('src'+path.sep)) return null;
      try { return await readFile(path.join(process.env.SPEAKUP_AUTH_FIRST_BASELINE, relative), 'utf8'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
    } }, { name: 'auth-first-blank-origin', configureServer(vite) {
      vite.middlewares.use('/__account-check', async (_request, response, next) => {
        try {
          response.setHeader('Content-Type', 'text/html');
          response.end(await vite.transformIndexHtml('/__account-check', '<!doctype html><title>Auth First integration</title>'));
        } catch (error) { next(error); }
      });
    } }],
  });
  await server.listen(); console.log('VITE_READY');
} else {
  const scratch = await mkdtemp(path.join(tmpdir(), 'speakup-auth-first-'));
  const children = [];
  let failed = false;
  let ownsPorts = false;
  function start(binary, args, options = {}) {
    const child = spawn(binary, args, { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...options });
    const entry = { child, output: '', error: null };
    children.push(entry);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { entry.output += chunk; process.stdout.write(chunk); });
    child.on('error', error => { entry.error = error; });
    return entry;
  }
  const open = target => new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port: target });
    socket.setTimeout(500); socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => { socket.destroy(); resolve(false); }); socket.once('timeout', () => { socket.destroy(); resolve(false); });
  });
  async function wait(check, timeout, label) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      for (const entry of children) if (entry.error || entry.child.exitCode !== null) throw entry.error ?? new Error(`Child exited while ${label}`);
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error(`BLOCKED_TEST_INFRA: ${label}`);
  }
  try {
    for (const target of [19098, 18081, 14401, 14501, port, 9151]) if (await open(target)) throw new Error(`Port ${target} already occupied; existing process left untouched.`);
    await copyFile(path.join(root, 'firestore.rules'), path.join(scratch, 'firestore.rules'));
    await writeFile(path.join(scratch, 'firebase.json'), JSON.stringify({ firestore: { rules: 'firestore.rules' },
      emulators: { auth: { port: 19098, host: '127.0.0.1' }, firestore: { port: 18081, host: '127.0.0.1', websocketPort: 9151 },
        hub: { port: 14401, host: '127.0.0.1' }, logging: { port: 14501, host: '127.0.0.1' }, ui: { enabled: false }, singleProjectMode: true } }));
    const javaHome = 'C:\\Program Files\\Microsoft\\jdk-21.0.11.10-hotspot';
    const env = Object.fromEntries(['SystemRoot','WINDIR','COMSPEC','PATHEXT','APPDATA','LOCALAPPDATA','USERPROFILE','TEMP','TMP'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
    Object.assign(env, { JAVA_HOME: javaHome, PATH: path.join(javaHome,'bin')+';'+path.dirname(process.execPath)+';'+process.env.SystemRoot+'\\System32',
      CI: 'true', FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true', FIREBASE_CLI_DISABLE_USAGE_REPORTING: 'true', XDG_CONFIG_HOME: scratch, GOOGLE_APPLICATION_CREDENTIALS: path.join(scratch,'no-credentials.json') });
    const cli = path.join(process.env.APPDATA, 'npm', 'node_modules', 'firebase-tools', 'lib', 'bin', 'firebase.js');
    ownsPorts = true;
    const emulator = start(process.execPath, [cli,'emulators:start','--only','auth,firestore','--project',project,'--config',path.join(scratch,'firebase.json')], { cwd: scratch, env });
    await wait(async () => /All emulators ready/.test(emulator.output) && await open(19098) && await open(18081), 120000, 'Auth and Firestore readiness');
    const vite = start(process.execPath, [fileURLToPath(import.meta.url),'--serve']);
    await wait(() => vite.output.includes('VITE_READY'), 45000, 'Vite readiness');
    const python = path.join(process.env.LOCALAPPDATA,'Python','pythoncore-3.14-64','python.exe');
    const checks = start(python, ['-B',path.join(root,'checks','auth-first','browser.py'),'--out',scratch,...process.argv.slice(2)]);
    const code = await new Promise((resolve,reject) => { checks.child.once('error',reject); checks.child.once('exit',resolve); });
    if (code !== 0) throw new Error(`Behavioral checks failed (${code})`);
    console.log('ARTIFACTS '+scratch);
    const result = JSON.parse(await readFile(path.join(scratch,'results.json'),'utf8'));
    console.log(JSON.stringify(result,null,2));
  } catch (error) { failed = true; console.error(error); console.log('ARTIFACTS '+scratch); }
  finally {
    // These six loopback ports were all vacant before this run. Windows sandbox
    // can deny taskkill /T's process-tree enumeration even for our own children.
    const rows = ownsPorts ? execFileSync(path.join(process.env.SystemRoot,'System32','netstat.exe'), ['-ano','-p','TCP'], { encoding: 'utf8', windowsHide: true }) : '';
    const owned = new Set(rows.split(/\r?\n/).flatMap(row => {
      const match = row.match(/^\s*TCP\s+127\.0\.0\.1:(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/);
      return match && [19098,18081,14401,14501,port,9151].includes(Number(match[1])) ? [Number(match[2])] : [];
    }));
    for (const pid of owned) { try { process.kill(pid); } catch (error) { if (error.code !== 'ESRCH') console.error('TEARDOWN_ERROR',pid,error.message); } }
    for (const { child } of [...children].reverse()) {
      if (child.exitCode !== null || !child.pid) continue;
      child.kill();
    }
    await new Promise(resolve => setTimeout(resolve, 500));
    for (const target of [19098,18081,14401,14501,port,9151]) if (await open(target)) { failed = true; console.error(`TEARDOWN_FAILED ${target}`); }
    process.exitCode = failed ? 1 : 0;
  }
}
