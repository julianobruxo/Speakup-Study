"""Auth-First checks against real Chrome, IndexedDB, Web Locks and demo Firestore.
Provider failures are injected only at the OAuth/sign-out boundary.
"""
import argparse
import asyncio
import ctypes
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright

CHROME_ARGS = [
    "--headless",
    "--hide-scrollbars",
    "--mute-audio",
    "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
    "--enable-unsafe-swiftshader",
    "--no-sandbox",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-field-trial-config",
    "--disable-background-networking",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-back-forward-cache",
    "--disable-breakpad",
    "--disable-crash-reporter",
    "--disable-client-side-phishing-detection",
    "--disable-component-extensions-with-background-pages",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-dev-shm-usage",
    "--disable-extensions",
    "--disable-hang-monitor",
    "--disable-ipc-flooding-protection",
    "--disable-popup-blocking",
    "--disable-prompt-on-repost",
    "--disable-renderer-backgrounding",
    "--disable-sync",
    "--disable-infobars",
    "--disable-search-engine-choice-screen",
    "--force-color-profile=srgb",
    "--metrics-recording-only",
    "--password-store=basic",
    "--use-mock-keychain",
    "--no-service-autorun",
    "--allow-pre-commit-input",
    "--enable-automation",
    "--disable-features=AvoidUnnecessaryBeforeUnloadCheckSync,BoundaryEventDispatchTracksNodeRemoval,DestroyProfileOnBrowserClose,DialMediaRouteProvider,GlobalMediaControls,HttpsUpgrades,LensOverlay,MediaRouter,PaintHolding,ThirdPartyStoragePartitioning,Translate,AutoDeElevate,RenderDocument,OptimizationHints",
    "--enable-features=CDPScreenshotNewSurface",
    "--proxy-server=http://127.0.0.1:1",
    "--proxy-bypass-list=127.0.0.1;localhost",
    "--no-startup-window",
]

def _find_chrome():
    candidates = [
        os.environ.get("CHROME_PATH"),
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        str(Path(os.environ.get("LOCALAPPDATA", "")) / "Google" / "Chrome" / "Application" / "chrome.exe"),
        shutil.which("chrome"),
        shutil.which("google-chrome"),
    ]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return str(Path(candidate))
    raise FileNotFoundError("Google Chrome executable not found for auth-first checks.")

def _create_win32_job(proc):
    if sys.platform != "win32":
        return None
    from ctypes import wintypes

    class IO_COUNTERS(ctypes.Structure):
        _fields_ = [
            ("ReadOperationCount", ctypes.c_uint64),
            ("WriteOperationCount", ctypes.c_uint64),
            ("OtherOperationCount", ctypes.c_uint64),
            ("ReadTransferCount", ctypes.c_uint64),
            ("WriteTransferCount", ctypes.c_uint64),
            ("OtherTransferCount", ctypes.c_uint64),
        ]

    class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_int64),
            ("PerJobUserTimeLimit", ctypes.c_int64),
            ("LimitFlags", wintypes.DWORD),
            ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t),
            ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t),
            ("PriorityClass", wintypes.DWORD),
            ("SchedulingClass", wintypes.DWORD),
        ]

    class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
            ("IoInfo", IO_COUNTERS),
            ("ProcessMemoryLimit", ctypes.c_size_t),
            ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t),
            ("PeakJobMemoryUsed", ctypes.c_size_t),
        ]

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateJobObjectW.argtypes = [wintypes.LPVOID, wintypes.LPCWSTR]
    kernel32.CreateJobObjectW.restype = wintypes.HANDLE
    kernel32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD]
    kernel32.SetInformationJobObject.restype = wintypes.BOOL
    kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    kernel32.AssignProcessToJobObject.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL

    job = kernel32.CreateJobObjectW(None, None)
    if not job:
        print(f"CHROME_JOB_FALLBACK CreateJobObjectW failed ({ctypes.get_last_error()})", flush=True)
        return None
    info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
    info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if not kernel32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
        err = ctypes.get_last_error()
        kernel32.CloseHandle(job)
        print(f"CHROME_JOB_FALLBACK SetInformationJobObject failed ({err})", flush=True)
        return None
    if not kernel32.AssignProcessToJobObject(job, wintypes.HANDLE(int(proc._handle))):
        err = ctypes.get_last_error()
        kernel32.CloseHandle(job)
        print(f"CHROME_JOB_FALLBACK AssignProcessToJobObject failed ({err})", flush=True)
        return None
    print("CHROME_JOB_ACTIVE", flush=True)
    return job

def _close_win32_job(job):
    if not job or sys.platform != "win32":
        return
    from ctypes import wintypes
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
    kernel32.TerminateJobObject.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL
    try:
        kernel32.TerminateJobObject(job, 1)
    finally:
        kernel32.CloseHandle(job)

def _launch_owned_chrome():
    chrome = _find_chrome()
    profile_dir = Path(tempfile.mkdtemp(prefix="speakup-chrome-profile-"))
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.Popen(
        [chrome, f"--user-data-dir={profile_dir}", "--remote-debugging-port=0", *CHROME_ARGS],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )
    job = _create_win32_job(proc)
    port_file = profile_dir / "DevToolsActivePort"
    deadline = time.monotonic() + 15.0
    cdp_url = None
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            _teardown_owned_chrome(proc, job, profile_dir)
            raise RuntimeError(f"Chrome exited before publishing DevToolsActivePort (code={proc.returncode}).")
        if port_file.is_file():
            lines = [line.strip() for line in port_file.read_text(encoding="utf-8", errors="ignore").splitlines() if line.strip()]
            if len(lines) >= 2 and lines[0].isdigit() and lines[1].startswith("/"):
                cdp_url = f"ws://127.0.0.1:{int(lines[0])}{lines[1]}"
                break
        time.sleep(0.05)
    if cdp_url is None:
        _teardown_owned_chrome(proc, job, profile_dir)
        raise TimeoutError("Timed out waiting for Chrome DevToolsActivePort.")
    return proc, job, profile_dir, cdp_url

def _win32_kernel32():
    from ctypes import wintypes

    class FILETIME(ctypes.Structure):
        _fields_ = [("dwLowDateTime", wintypes.DWORD), ("dwHighDateTime", wintypes.DWORD)]

    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.c_size_t),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", ctypes.c_long),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", ctypes.c_wchar * 260),
        ]

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    k32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    k32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    k32.Process32FirstW.restype = wintypes.BOOL
    k32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    k32.Process32NextW.restype = wintypes.BOOL
    k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    k32.OpenProcess.restype = wintypes.HANDLE
    k32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    k32.GetExitCodeProcess.restype = wintypes.BOOL
    k32.GetProcessTimes.argtypes = [
        wintypes.HANDLE,
        ctypes.POINTER(FILETIME),
        ctypes.POINTER(FILETIME),
        ctypes.POINTER(FILETIME),
        ctypes.POINTER(FILETIME),
    ]
    k32.GetProcessTimes.restype = wintypes.BOOL
    k32.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
    k32.TerminateProcess.restype = wintypes.BOOL
    k32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    k32.WaitForSingleObject.restype = wintypes.DWORD
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    k32.CloseHandle.restype = wintypes.BOOL
    return k32, FILETIME, PROCESSENTRY32W

def _win32_process_identity(k32, filetime_cls, pid):
    handle = k32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return None
    try:
        exit_code = ctypes.c_uint32()
        if not k32.GetExitCodeProcess(handle, ctypes.byref(exit_code)) or exit_code.value != 259:
            return None
        ct, et, kt, ut = filetime_cls(), filetime_cls(), filetime_cls(), filetime_cls()
        if not k32.GetProcessTimes(handle, ctypes.byref(ct), ctypes.byref(et), ctypes.byref(kt), ctypes.byref(ut)):
            return None
        return (ct.dwHighDateTime, ct.dwLowDateTime)
    finally:
        k32.CloseHandle(handle)

def _win32_snapshot_tree(root_pid):
    if sys.platform != "win32" or not root_pid:
        return {}
    k32, filetime_cls, entry_cls = _win32_kernel32()
    invalid_handle = ctypes.c_void_p(-1).value
    snap = k32.CreateToolhelp32Snapshot(0x00000002, 0)  # TH32CS_SNAPPROCESS
    if not snap or snap == invalid_handle:
        print(f"CHROME_TEARDOWN_ERROR CreateToolhelp32Snapshot failed ({ctypes.get_last_error()})", file=sys.stderr, flush=True)
        return {}
    children_by_parent = {}
    try:
        entry = entry_cls()
        entry.dwSize = ctypes.sizeof(entry_cls)
        if k32.Process32FirstW(snap, ctypes.byref(entry)):
            while True:
                children_by_parent.setdefault(entry.th32ParentProcessID, []).append(entry.th32ProcessID)
                if not k32.Process32NextW(snap, ctypes.byref(entry)):
                    break
    finally:
        k32.CloseHandle(snap)
    ordered = []
    seen = set()
    stack = [root_pid]
    while stack:
        pid = stack.pop()
        if pid in seen:
            continue
        seen.add(pid)
        ordered.append(pid)
        stack.extend(children_by_parent.get(pid, ()))
    identities = {}
    for pid in reversed(ordered):  # descendants before parent
        ident = _win32_process_identity(k32, filetime_cls, pid)
        if ident is not None:
            identities[pid] = ident
    return identities

def _win32_terminate_tree_fallback(root_pid, tracked):
    k32, filetime_cls, _ = _win32_kernel32()
    # Capture any newly spawned descendants before terminating parent.
    for pid, ident in _win32_snapshot_tree(root_pid).items():
        tracked.setdefault(pid, ident)
    # Terminate descendants first, then root_pid.
    ordered_pids = [pid for pid in tracked if pid != root_pid]
    if root_pid in tracked:
        ordered_pids.append(root_pid)
    for pid in ordered_pids:
        expected_ident = tracked[pid]
        current_ident = _win32_process_identity(k32, filetime_cls, pid)
        if current_ident is None or current_ident != expected_ident:
            continue
        handle = k32.OpenProcess(0x0001 | 0x00100000 | 0x1000, False, pid)
        if not handle:
            err = ctypes.get_last_error()
            if _win32_process_identity(k32, filetime_cls, pid) == expected_ident:
                print(f"CHROME_TEARDOWN_ERROR OpenProcess failed for pid={pid} ({err})", file=sys.stderr, flush=True)
            continue
        try:
            # Re-verify creation time on the opened handle before terminating.
            ct, et, kt, ut = filetime_cls(), filetime_cls(), filetime_cls(), filetime_cls()
            if k32.GetProcessTimes(handle, ctypes.byref(ct), ctypes.byref(et), ctypes.byref(kt), ctypes.byref(ut)):
                if (ct.dwHighDateTime, ct.dwLowDateTime) != expected_ident:
                    continue
            if not k32.TerminateProcess(handle, 1):
                err = ctypes.get_last_error()
                exit_code = ctypes.c_uint32()
                if k32.GetExitCodeProcess(handle, ctypes.byref(exit_code)) and exit_code.value == 259:
                    print(f"CHROME_TEARDOWN_ERROR TerminateProcess failed for pid={pid} ({err})", file=sys.stderr, flush=True)
            k32.WaitForSingleObject(handle, 2000)
        finally:
            k32.CloseHandle(handle)
    # Belt-and-suspenders taskkill /T /F if root is still alive.
    if root_pid in tracked and _win32_process_identity(k32, filetime_cls, root_pid) == tracked[root_pid]:
        try:
            subprocess.run(
                ["taskkill", "/PID", str(root_pid), "/T", "/F"],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except Exception as error:
            print(f"CHROME_TEARDOWN_ERROR taskkill failed for pid={root_pid} ({error})", file=sys.stderr, flush=True)
    # Post-termination verification: report any surviving tracked PIDs.
    surviving = [
        pid for pid, expected_ident in tracked.items()
        if _win32_process_identity(k32, filetime_cls, pid) == expected_ident
    ]
    if surviving:
        print(f"CHROME_TEARDOWN_ERROR surviving pids={surviving}", file=sys.stderr, flush=True)
    return surviving

def _teardown_owned_chrome(proc, job, profile_dir):
    tracked = {}
    if proc is not None and job is None and sys.platform == "win32":
        tracked.update(_win32_snapshot_tree(proc.pid))
    if proc is not None:
        try:
            proc.wait(timeout=3.0)
        except subprocess.TimeoutExpired:
            pass
    if job is not None:
        _close_win32_job(job)
    elif proc is not None and sys.platform == "win32":
        _win32_terminate_tree_fallback(proc.pid, tracked)
    if proc is not None:
        if proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=2.0)
            except Exception:
                try:
                    proc.kill()
                    proc.wait(timeout=5.0)
                except Exception as error:
                    print(f"CHROME_TEARDOWN_ERROR failed killing parent pid={proc.pid} ({error})", file=sys.stderr, flush=True)
    if profile_dir is not None and profile_dir.exists():
        deadline = time.monotonic() + 3.0
        while profile_dir.exists() and time.monotonic() < deadline:
            try:
                shutil.rmtree(profile_dir)
                break
            except OSError:
                time.sleep(0.1)
        if profile_dir.exists():
            shutil.rmtree(profile_dir, ignore_errors=True)
        if profile_dir.exists():
            print(f"CHROME_PROFILE_CLEANUP_ERROR failed removing {profile_dir}", file=sys.stderr, flush=True)

BASE = "http://127.0.0.1:15174"
PROJECT = "demo-speakup-auth-first"
RESULTS = []
SELECTED = None

async def allow_local(route):
    if urlparse(route.request.url).hostname in ("127.0.0.1", "localhost"):
        await route.continue_()
    else:
        await route.abort()

async def load_fixtures(page):
    await page.goto(BASE+"/__account-check")
    await page.evaluate("async () => { window.fixtures = await import('/checks/auth-first/fixtures.ts'); }")

async def account(browser, name, coins=500, seed=True):
    context = await browser.new_context(viewport={"width":1360,"height":765})
    network = {"offline":False,"pause_next":False,"pattern":"commit","entered":asyncio.Event(),"release":asyncio.Event()}
    async def route_account(route):
        payload = json.loads(route.request.post_data or '{}') if 'commit' in route.request.url.lower() else {}
        verification_only = bool(payload.get('writes')) and all('verify' in write for write in payload['writes'])
        if network["pause_next"] and network["pattern"] in route.request.url.lower() and not verification_only:
            network["pause_next"] = False
            network["entered"].set()
            await network["release"].wait()
        if network["offline"] and urlparse(route.request.url).port == 18081:
            await route.abort()
        else:
            await allow_local(route)
    await context.route("**/*", route_account)
    page = await context.new_page()
    page.test_network = network
    await page.expose_function("__setFirestoreOffline", lambda offline: network.update(offline=offline))
    page.on("pageerror", lambda error: print("BROWSER_ERROR", str(error), flush=True))
    await load_fixtures(page)
    info = await page.evaluate("data => fixtures.setup(data.name,data.seed,data.coins)", {"name":name,"coins":coins,"seed":seed})
    return context, page, info

async def run_case(number, name, operation):
    if SELECTED and number not in SELECTED: return
    print(f"CASE {number} START {name}", flush=True)
    try:
        detail = await asyncio.wait_for(operation(), 150)
        RESULTS.append({"case":number,"name":name,"status":"PASS","detail":detail})
        print(f"CASE {number} PASS {detail}", flush=True)
    except Exception as error:
        RESULTS.append({"case":number,"name":name,"status":"FAIL","detail":str(error)})
        print(f"CASE {number} FAIL {str(error)[:2000]}", flush=True)

async def main():
    global SELECTED
    parser=argparse.ArgumentParser(); parser.add_argument("--out",required=True); parser.add_argument("--cases"); parser.add_argument("--provider",choices=["google","password"],default="google"); args=parser.parse_args()
    SELECTED = {int(value) for value in args.cases.split(",")} if args.cases else None
    out=Path(args.out)
    async with async_playwright() as pw:
        chrome_proc, chrome_job, chrome_profile, cdp_url = _launch_owned_chrome()
        browser = None
        try:
            browser = await pw.chromium.connect_over_cdp(cdp_url)
            new_context = browser.new_context
            async def provider_context(**options):
                context = await new_context(**options)
                await context.add_init_script("sessionStorage.setItem('auth-first-provider',"+json.dumps(args.provider)+")")
                return context
            browser.new_context = provider_context
            async def case1():
                context=await browser.new_context()
                await context.route("**/*",allow_local)
                try:
                    page=await context.new_page(); writes=[]
                    page.on("request",lambda request: writes.append(request.url) if urlparse(request.url).port == 18081 else None)
                    await page.goto(BASE+"/livro/intro/vocabulario/body/memoria")
                    await page.locator(".login-google").wait_for()
                    assert "/login?next=" in page.url,page.url
                    names=await page.evaluate("async () => (await indexedDB.databases()).map(item=>item.name)")
                    assert not any(name.startswith("practice-progress") for name in names),names
                    assert await page.locator(".app-shell").count()==0
                    for path in ("/termos","/privacidade"):
                        before=len(writes); await page.goto(BASE+path)
                        await page.locator(".legal-page h1").wait_for()
                        assert await page.get_by_role("link",name="Voltar ao login").count()>=1
                        assert len(writes)==before
                        assert 'Google ou e-mail e senha' in await page.locator('.legal-page').inner_text()
                    assert not writes,writes
                    return "Deep link blocked before study/onboarding; public legal routes issue no Firestore writes."
                finally: await context.close()
            await run_case(1,"Unauthenticated gate and legal routes",case1)

            async def case2():
                for kind in ("user","wallet","srs","monthly"):
                    context,page,info=await account(browser,"invalid-"+kind)
                    try:
                        uid=info["uid"]
                        suffix={"user":f"users/{uid}","wallet":f"users/{uid}/wallet/avatar","srs":f"users/{uid}/srs/intro","monthly":f"leaderboard_monthly/{await page.evaluate('fixtures.api.engagement.getMonthKey()')}/entries/{uid}"}[kind]
                        endpoint=f"http://127.0.0.1:18081/v1/projects/{PROJECT}/databases/(default)/documents/{suffix}"
                        response=await context.request.patch(endpoint,headers={"Authorization":"Bearer owner"},data={"fields":{"invalidFixture":{"booleanValue":True}}})
                        assert response.ok,await response.text()
                        result=await page.evaluate("async () => { try { await fixtures.hydrate(); return 'unexpected'; } catch { return fixtures.api.session.getAccountStatus().phase; } }")
                        assert result=="error",(kind,result)
                        stored=await context.request.get(endpoint,headers={"Authorization":"Bearer owner"})
                        assert (await stored.json())["fields"]=={"invalidFixture":{"booleanValue":True}},await stored.text()
                        names=await page.evaluate("async () => { const c=fixtures.api.session.getAccountStatus().context; const db=await fixtures.api.storage.getProgressDatabase(c); const tx=db.transaction('engagement','readonly'); return await fixtures.api.sync.idbResult(tx.objectStore('engagement').get('local-player')); }")
                        assert names is None,names
                    finally: await context.close()
                return "All four mandatory reads reject invalid server payloads; error state, no defaults installed or published."
            await run_case(2,"Mandatory server reads fail closed",case2)

            async def case3():
                context,page,_=await account(browser,"existing-device")
                try:
                    result=await page.evaluate("async () => { await fixtures.hydrate(); await fixtures.api.wallet.grantCoins('test:reward',30); const result=await fixtures.api.sync.flushAccount(); return {result, local:await fixtures.local(), user:await fixtures.remote(),wallet:await fixtures.remote('wallet')}; }")
                    assert result["result"]["status"]=="synced",result
                    assert result["user"]["displayName"]=="Perfil PC" and result["user"]["avatarId"]=="owl",result
                    assert result["wallet"]["equipped"]["skinTone"]=="tan",result
                    assert result["local"]["engagement"]["state"]["totalXp"]==1000,result
                    assert result["local"]["engagement"]["state"]["migrationVersion"]==1,result
                    await page.evaluate("localStorage.setItem('speakup-onboarding-v1-done:uid:'+fixtures.api.session.captureAccount().uid,'true')")
                    errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
                    for route,label,width,height in [('/perfil','profile-desktop',1360,765),('/loja','shop-desktop',1360,765),('/loja','shop-mobile',390,844)]:
                        await page.set_viewport_size({'width':width,'height':height});await page.goto(BASE+route)
                        await page.locator('.app-shell').wait_for()
                        if label != 'shop-mobile':
                            await page.get_by_text('Perfil PC',exact=True).filter(visible=True).first.wait_for()
                        await page.locator('svg image[href*="/tan"]').first.wait_for(state='attached')
                        assert await page.locator('svg image[href*="/tan"]').count()>0
                        await page.screenshot(path=str(out/(label+'.png')),full_page=True)
                    actual=await page.evaluate("async () => {window.fixtures=await import('/checks/auth-first/fixtures.ts');await fixtures.settle();return {local:await fixtures.local(),user:await fixtures.remote()};}")
                    assert actual['user']['totalXp']==1000 and actual['user']['displayName']=='Perfil PC' and actual['local']['wallet']['equipped']['skinTone']=='tan' and not errors,(actual,errors)
                    fresh_context,fresh,_=await account(browser,'first-account',seed=False)
                    try:
                        created=await fresh.evaluate("async () => { await fixtures.hydrate();await fixtures.api.wallet.completeStarterMission('mission-google-signin');await fixtures.api.engagement.updateLocalProfile('Primeiro perfil','cyan','fox');const result=await fixtures.settle();return {result,user:await fixtures.remote(),wallet:await fixtures.remote('wallet')};}")
                        assert created['result']['status']=='synced' and created['user']['displayName']=='Primeiro perfil' and created['user']['totalXp']==0 and created['wallet']['coins']==50,created
                    finally:await fresh_context.close()
                    race_context,race,_=await account(browser,'created-during-hydration',seed=False)
                    try:
                        raced=await race.evaluate("async () => { await fixtures.hydrate();await fixtures.setup('created-during-hydration',true);await fixtures.api.wallet.grantCoins('race-reward',10);const result=await fixtures.settle();return {result,user:await fixtures.remote(),wallet:await fixtures.remote('wallet')};}")
                        assert raced['result']['status']=='synced' and raced['user']['displayName']=='Perfil PC' and raced['user']['totalXp']==1000 and raced['wallet']['coins']==510 and raced['wallet']['equipped']['skinTone']=='tan',raced
                    finally:await race_context.close()
                    return "Existing Profile/Shop/header preserve the account; first profile creation and a remote account appearing after a missing read both succeed safely."
                finally: await context.close()
                    
            await run_case(3,"Second-device recovery and visual authority",case3)

            async def case4():
                context,page,_=await account(browser,"pending-return")
                try:
                    before=await page.evaluate("async () => { await fixtures.hydrate(); await fixtures.offline(); for(let n=0;n<10;n++) await fixtures.api.engagement.recordGrammarAnswerEngagement('pending:'+n,true); await fixtures.api.sync.flushAccount(); return await fixtures.local(); }")
                    assert before["engagement"]["state"]["totalXp"]==1100,before
                    assert len(before["metadata"]["xpEvents"])==10,before
                    await page.evaluate("fixtures.online()")
                    await page.reload(); await page.evaluate("async () => { window.fixtures=await import('/checks/auth-first/fixtures.ts'); await fixtures.setup('pending-return',false); await fixtures.hydrate(); }")
                    after=await page.evaluate("async () => { const before=await fixtures.local(); const first=await fixtures.api.sync.flushAccount(); const second=await fixtures.api.sync.flushAccount(); return {before,first,second,remote:await fixtures.remote()}; }")
                    assert after["before"]["engagement"]["state"]["totalXp"]==1100,after
                    assert after["remote"]["totalXp"]==1100,after
                    assert after["first"]["status"]=="synced" and after["second"]["status"]=="synced",after
                    logout=await page.evaluate("async () => fixtures.api.auth.signOutAccount()")
                    assert logout["status"]=="synced",logout
                    await page.evaluate("async () => { await fixtures.setup('pending-return',false); await fixtures.hydrate(); }")
                    assert await page.evaluate("async () => (await fixtures.local()).engagement.state.totalXp")==1100
                    await page.evaluate("async () => { fixtures.api.session.endAccount();await fixtures.setup('pending-overlap');await fixtures.hydrate();await fixtures.offline();for(let n=0;n<10;n++)await fixtures.api.engagement.recordGrammarAnswerEngagement('local-overlap:'+n,true);await fixtures.api.sync.flushAccount(); }")
                    other_context,other,_=await account(browser,'pending-overlap',seed=False)
                    try:
                        remote_advanced=await other.evaluate("async () => { await fixtures.hydrate();for(let n=0;n<20;n++)await fixtures.api.engagement.recordGrammarAnswerEngagement('other-overlap:'+n,true);await fixtures.settle();return await fixtures.remote(); }")
                        assert remote_advanced['totalXp']==1200,remote_advanced
                    finally:await other_context.close()
                    await page.evaluate("fixtures.online()")
                    await page.reload();await page.evaluate("async () => { window.fixtures=await import('/checks/auth-first/fixtures.ts');await fixtures.setup('pending-overlap',false);await fixtures.hydrate(); }")
                    merged=await page.evaluate("async () => { const local=await fixtures.local();await fixtures.settle();return {local,remote:await fixtures.remote()}; }")
                    assert merged['local']['engagement']['state']['totalXp']==1300 and merged['remote']['totalXp']==1300,merged
                    return "100 pending survives refresh/logout/replay; a second real device adds 200 concurrently and final total is 1300 without loss or double credit."
                finally: await context.close()
            await run_case(4,"Durable pending replay",case4)

            async def case5():
                context,page,_=await account(browser,"intent-revision")
                network = page.test_network
                release = network["release"]; entered = network["entered"]
                try:
                    await page.evaluate("fixtures.hydrate()")
                    network["pause_next"] = True
                    print("CASE 5 local edit starting",flush=True)
                    await page.evaluate("async () => { await fixtures.api.engagement.updateLocalProfile('First edit','green','owl'); window.firstSync=fixtures.api.sync.flushAccount(); }")
                    print("CASE 5 waiting for real commit",flush=True)
                    await asyncio.wait_for(entered.wait(),20)
                    print("CASE 5 real commit paused",flush=True)
                    newer=await page.evaluate("async () => { await fixtures.api.engagement.updateLocalProfile('Second edit','green','owl'); return (await fixtures.local()).metadata.intents['profile.displayName']; }")
                    release.set(); first=await page.evaluate("window.firstSync")
                    pending=await page.evaluate("async () => (await fixtures.local()).metadata.intents['profile.displayName']")
                    assert pending and pending["revision"]==newer["revision"] and pending["desiredValue"]=="Second edit",(first,newer,pending)
                    final=await page.evaluate("async () => { const result=await fixtures.api.sync.flushAccount(); return {result,remote:await fixtures.remote()}; }")
                    assert final["result"]["status"]=="synced" and final["remote"]["displayName"]=="Second edit",final
                    conflict=await page.evaluate("async () => { await fixtures.offline(); await fixtures.api.engagement.updateLocalProfile('Local choice','green','owl');await fixtures.api.sync.flushAccount();await fixtures.online();await fixtures.renameRemote('Other device'); const failed=await fixtures.api.sync.flushAccount(); const issue=fixtures.api.session.getAccountStatus().issue;const kept=await fixtures.api.sync.resolveAccountConflict(fixtures.api.session.captureAccount(),'local');return {failed,issue,kept,remote:await fixtures.remote()}; }")
                    assert conflict['failed']['status']=='failed' and conflict['issue']=='visual_conflict' and conflict['kept']['status']=='synced' and conflict['remote']['displayName']=='Local choice',conflict
                    discarded=await page.evaluate("async () => { await fixtures.offline(); await fixtures.api.engagement.updateLocalProfile('Discard this edit','green','owl');await fixtures.api.sync.flushAccount();await fixtures.online();await fixtures.renameRemote('Cloud choice');await fixtures.api.sync.flushAccount();const result=await fixtures.api.sync.resolveAccountConflict(fixtures.api.session.captureAccount(),'cloud');return {result,local:await fixtures.local(),remote:await fixtures.remote()}; }")
                    assert discarded['result']['status']=='synced' and discarded['local']['engagement']['profile']['displayName']=='Cloud choice' and discarded['remote']['displayName']=='Cloud choice',discarded
                    return "Held real commit preserves newer revision; both explicit conflict choices work after remote divergence."
                finally: release.set(); await asyncio.wait_for(context.close(),10)
            await run_case(5,"Immutable intent confirmation",case5)

            async def case6():
                context,page,_=await account(browser,"same-uid-tabs")
                try:
                    await page.evaluate("fixtures.hydrate()")
                    other=await context.new_page(); await load_fixtures(other)
                    await other.evaluate("fixtures.setup('same-uid-tabs',false)")
                    await asyncio.gather(other.evaluate("fixtures.hydrate()"),page.evaluate("fixtures.api.wallet.grantCoins('two-tab-event',50)"))
                    first=await page.evaluate("fixtures.local()")
                    second=await other.evaluate("fixtures.local()")
                    assert first["wallet"]["coins"]==550 and second["wallet"]["coins"]==550,(first,second)
                    assert "two-tab-event" in first["metadata"]["walletOps"],first
                    await asyncio.gather(page.evaluate("fixtures.api.courses.recordCourseAnswer('simple_present','tab-one-question',true)"),other.evaluate("fixtures.api.courses.recordCourseAnswer('simple_present','tab-two-question',true)"))
                    course=await page.evaluate("fixtures.api.courses.readGrammarCourseProgress().simple_present")
                    assert course['answerCount']==2 and len(course['practicedQuestionIds'])==2,course
                    return "Two real tabs preserve hydration, coin mutation and both concurrent course answers through IndexedDB atomic updates."
                finally: await context.close()
            await run_case(6,"Same-UID multi-tab hydration",case6)

            async def case7():
                context,page,_=await account(browser,"buy-account-a")
                try:
                    result=await page.evaluate("async () => { await fixtures.hydrate(); window.oldContext=fixtures.api.session.captureAccount(); window.item=fixtures.api.catalog.AVATAR_CATALOG.find(item=>!item.comingSoon&&!item.retired&&!fixtures.api.catalog.isBundleCatalogItem(item)&&item.price>0&&item.price<=500); if(!item)throw Error('No purchasable fixture'); const purchase=await fixtures.api.wallet.purchaseAvatarItem(item.id); return {purchase,item}; }")
                    assert result["purchase"]["ok"],result
                    await page.evaluate("async () => { fixtures.api.session.endAccount(); await fixtures.setup('buy-account-b'); await fixtures.hydrate(); await fixtures.api.wallet.purchaseAvatarItem(item.id); }")
                    before=await page.evaluate("fixtures.local()")
                    rejected=await page.evaluate("async () => { try { await fixtures.api.session.accountAction(oldContext,()=>fixtures.api.wallet.equipAvatarItem(item.slot,item.id)); return false; } catch { return true; } }")
                    after=await page.evaluate("fixtures.local()")
                    assert rejected and before==after,(before,after)
                    return "A buy continuation is rejected after switching to B, even when B owns the same item."
                finally: await context.close()
            await run_case(7,"Cross-account buy/equip continuation",case7)

            async def case8():
                context,page,_=await account(browser,"logout-failure")
                try:
                    result=await page.evaluate("async () => { await fixtures.hydrate(); await fixtures.offline(); await fixtures.api.wallet.grantCoins('offline-logout',5); const auth=fixtures.services().auth; const original=auth.signOut; auth.signOut=async()=>{throw Error('Injected provider signOut failure')}; const result=await fixtures.api.auth.signOutAccount(100); auth.signOut=original; return {result,status:fixtures.api.session.getAccountStatus(),local:await fixtures.local()}; }")
                    assert result["result"]["status"]=="failed" and result["status"]["phase"]=="ready",result
                    assert "offline-logout" in result["local"]["metadata"]["walletOps"],result
                    ended=await page.evaluate("async () => { const result=await fixtures.api.auth.signOutAccount(100); return {result,status:fixtures.api.session.getAccountStatus()}; }")
                    assert ended["result"]["status"] in ("failed","partial_pending") and ended["status"]["phase"]=="signed_out",ended
                    await page.evaluate("async () => { await fixtures.online(); await fixtures.setup('logout-failure',false); await fixtures.hydrate(); }")
                    assert await page.evaluate("async () => (await fixtures.local()).wallet.coins")==505
                    await page.evaluate("fixtures.settle()")
                    network=page.test_network;network['pattern']='batchget';network['pause_next']=True
                    await page.evaluate("async () => { await fixtures.api.wallet.grantCoins('timeout-logout',7);window.oldLogoutContext=fixtures.api.session.captureAccount();window.timeoutLogout=fixtures.api.auth.signOutAccount(500); }")
                    await asyncio.wait_for(network['entered'].wait(),20)
                    timed=await page.evaluate("timeoutLogout")
                    assert timed['status']=='partial_pending',timed
                    await page.evaluate("async () => { window.oldFlush=fixtures.api.sync.flushAccount(oldLogoutContext); await fixtures.setup('after-timeout-account');await fixtures.hydrate(); }")
                    before_new=await page.evaluate("fixtures.local()")
                    network['release'].set()
                    await page.evaluate("oldFlush")
                    after_new=await page.evaluate("fixtures.local()")
                    assert before_new==after_new,(before_new,after_new)
                    drain=await page.evaluate("async () => { const ctx=fixtures.api.session.captureAccount(); let release;const barrier=new Promise(resolve=>release=resolve);window.admittedAction=fixtures.api.session.runAccountAction(ctx,async owned=>{await barrier;await fixtures.api.session.accountAction(owned,()=>fixtures.api.wallet.grantCoins('admitted-reward',11))});const logout=fixtures.api.auth.signOutAccount(2000);let blocked=false;try{fixtures.api.session.captureAccount()}catch{blocked=true}release();await admittedAction;const result=await logout;await fixtures.setup('after-timeout-account',false);await fixtures.hydrate();return {blocked,result,local:await fixtures.local()}; }")
                    assert drain['blocked'] and drain['result']['status']=='synced' and drain['local']['wallet']['coins']==511,drain
                    return "Offline/provider failure and held-RPC timeout preserve pending work; late response cannot mutate B; admitted reward drains while new actions are blocked."
                finally: page.test_network["release"].set(); await context.close()
            await run_case(8,"Logout failure and preservation",case8)

            async def case9():
                context=await browser.new_context();await context.route("**/*",allow_local);page=await context.new_page()
                try:
                    await load_fixtures(page)
                    result=await page.evaluate("async () => { await fixtures.setup('blocked-open',false); const ctx=fixtures.api.session.getAccountStatus().context; const name='practice-progress:uid:'+ctx.uid; const blocker=await new Promise((resolve,reject)=>{const r=indexedDB.open(name,1);r.onupgradeneeded=()=>r.result.createObjectStore('sentinel');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)}); const saved=blocker.transaction('sentinel','readwrite');saved.objectStore('sentinel').put('preserved','value');await fixtures.api.sync.idbDone(saved); let blocked=false;try{await fixtures.api.storage.getProgressDatabase(ctx)}catch{blocked=true}blocker.close(); const db=await fixtures.api.storage.getProgressDatabase(ctx);const tx=db.transaction('sentinel','readonly');const value=await fixtures.api.sync.idbResult(tx.objectStore('sentinel').get('value'));const upgraded=await new Promise((resolve,reject)=>{const r=indexedDB.open(name,db.version+1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});let closed=false;try{db.transaction('sentinel')}catch{closed=true}let invalidated=false;try{await fixtures.api.storage.getProgressDatabase(ctx)}catch{invalidated=true}upgraded.close();return {blocked,value,closed,invalidated}; }")
                    assert result=={"blocked":True,"value":"preserved","closed":True,"invalidated":True},result
                    return "Real blocked open, abandoned completion and versionchange invalidate/close handles without deleting data."
                finally:await context.close()
            await run_case(9,"IndexedDB lifecycle",case9)

            async def case10():
                context,page,_=await account(browser,"catchup-limit")
                try:
                    result=await page.evaluate("async () => { await fixtures.hydrate(); await fixtures.offline(); for(let n=0;n<6;n++) await fixtures.api.engagement.recordGameRoundEngagement('chunk:'+n,'vocabulary',500,1); await fixtures.api.sync.flushAccount(); await fixtures.online(); const first=await fixtures.api.sync.flushAccount(); const intermediate=await fixtures.remote();const local=await fixtures.local();const second=await fixtures.api.sync.flushAccount();return {first,intermediate,local,second,remote:await fixtures.remote()}; }")
                    assert result["first"]["status"]=="partial_pending" and result["intermediate"]["totalXp"]==3500,result
                    assert result["local"]["engagement"]["state"]["totalXp"]==4000,result
                    assert result["second"]["status"]=="synced" and result["remote"]["totalXp"]==4000,result
                    overflow=await page.evaluate("async () => { const db=await fixtures.api.storage.getProgressDatabase();const tx=db.transaction(['srsItems','accountSync'],'readwrite');for(let n=0;n<701;n++)tx.objectStore('srsItems').put(fixtures.api.srs.computeNextSrsRecord(undefined,{itemId:'overflow:'+n,kind:'grammar',topicOrSetId:'test',correct:true}));const meta=await fixtures.api.sync.idbResult(tx.objectStore('accountSync').get('active'));meta.pending.srs='overflow-revision';meta.revision='overflow-revision';tx.objectStore('accountSync').put(meta);await fixtures.api.sync.idbDone(tx);const result=await fixtures.api.sync.flushAccount();return {result,count:Object.keys((await fixtures.local()).srs).length,remote:await fixtures.remote('srs')}; }")
                    assert overflow["result"]["status"]=="partial_pending" and overflow["count"]==701 and not overflow["remote"]["items"],overflow
                finally: await context.close()
                context,page,_=await account(browser,"wallet-catchup",coins=5000)
                try:
                    paid=await page.evaluate("async () => { await fixtures.hydrate();const before=(await fixtures.local()).wallet;const after={...before,coins:500,lifetimeCoinsSpent:4500,ownedItemIds:['outfit-moletom-urbano']};const db=await fixtures.api.storage.getProgressDatabase();const tx=fixtures.api.metadata.progressTransaction(db,'avatarWallet','readwrite');const done=fixtures.api.sync.idbDone(tx);fixtures.api.metadata.recordWalletDelta(tx,before,after);tx.objectStore('avatarWallet').put(after);await done;const result=await fixtures.settle();return {result,remote:await fixtures.remote('wallet')}; }")
                    assert paid['result']['status']=='failed' and paid['remote']['coins']==5000 and paid['remote']['lifetimeCoinsSpent']==0,paid
                    # This old synthetic fixture has no purchase identity. The new
                    # contract preserves it for review instead of inferring a debit.
                    await page.evaluate("async()=>{fixtures.api.session.endAccount();await fixtures.setup('inventory-cap');await fixtures.hydrate()}")
                    inventory=await page.evaluate("async () => { const before=(await fixtures.local()).wallet;const db=await fixtures.api.storage.getProgressDatabase();const tx=fixtures.api.metadata.progressTransaction(db,'avatarWallet','readwrite');const done=fixtures.api.sync.idbDone(tx);tx.objectStore('avatarWallet').put({...before,ownedItemIds:Array.from({length:101},(_,n)=>'retained-item-'+n)});await done;const result=await fixtures.api.sync.flushAccount();return {result,local:await fixtures.local(),remote:await fixtures.remote('wallet')}; }")
                    assert inventory['result']['status']=='partial_pending' and len(inventory['local']['wallet']['ownedItemIds'])==101 and len(inventory['remote']['ownedItemIds'])==0,inventory
                finally:await context.close()
                context,page,_=await account(browser,'competing-wallets')
                try:
                    await page.evaluate("async () => {await fixtures.hydrate();await fixtures.api.wallet.purchaseAvatarItem('outfit-manto-arcano');}")
                    original=await page.evaluate('fixtures.local()')
                    competitor_context,competitor,_=await account(browser,'competing-wallets',seed=False)
                    try:
                        paid_other=await competitor.evaluate("async () => {await fixtures.hydrate();await fixtures.api.wallet.purchaseAvatarItem('outfit-casaco-noturno');await fixtures.settle();return await fixtures.remote('wallet');}")
                        assert paid_other['lifetimeCoinsSpent']==220,paid_other
                    finally:await competitor_context.close()
                    blocked=await page.evaluate("async () => {const uid=fixtures.api.session.captureAccount().uid;fixtures.api.session.endAccount();fixtures.api.session.beginAccount(uid);let failed=false;try{await fixtures.hydrate()}catch{failed=true}return {failed,phase:fixtures.api.session.getAccountStatus().phase,local:await fixtures.local(),remote:await fixtures.remote('wallet')};}")
                    assert blocked['failed'] and blocked['phase']=='error' and blocked['local']['wallet']==original['wallet'] and blocked['remote']['lifetimeCoinsSpent']==220,blocked
                finally:await context.close()
                context,page,_=await account(browser,"period-boundary")
                try:
                    result=await page.evaluate("async () => { await fixtures.hydrate(); await fixtures.offline();const old=new Date();old.setUTCMonth(old.getUTCMonth()-1);await fixtures.api.engagement.recordGameRoundEngagement('closed-month-event','vocabulary',20,1,old);await fixtures.api.sync.flushAccount();await fixtures.online();const result=await fixtures.api.sync.flushAccount();return {result,local:await fixtures.local(),remote:await fixtures.remote(),monthly:await fixtures.remote('monthly')}; }")
                    assert result["monthly"]["monthlyXp"]==1000 and result["remote"]["totalXp"]==1020,result
                    assert result["result"]["status"]=="partial_pending" and result["local"]["metadata"]["deferredPeriods"],result
                    return "Catch-up and 100/700 capacity remainders persist; competing purchases fail closed without installing negative balance; closed-period XP stays separate."
                finally: await context.close()
            await run_case(10,"Catch-up, capacity and period boundaries",case10)

            async def case11():
                agents=["Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Instagram", "Mozilla/5.0 Android FBAN/FB4A FBAV/123", "Mozilla/5.0 Android TikTok", "Mozilla/5.0 iPhone Line/12", "Mozilla/5.0 Android WhatsApp", "Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit Version/4.0 Chrome Safari"]
                for agent in agents:
                    context=await browser.new_context(user_agent=agent);await context.route("**/*",allow_local)
                    try:
                        page=await context.new_page();attempts=[]
                        page.on("popup",lambda popup: attempts.append(popup.url))
                        await page.goto(BASE+"/login");await page.locator('[data-login-state="webview_blocked"]').wait_for()
                        assert await page.locator('.login-google').count()==0
                        assert await page.locator('.login-email').count()==0
                        blocked_email = await page.evaluate("async()=>{const auth=await import('/src/services/firebase/auth.ts');return await Promise.all([auth.signInWithEmail('blocked@example.test','Local-check-123!'),auth.signUpWithEmail('blocked@example.test','Local-check-123!'),auth.resetPassword('blocked@example.test')])}")
                        assert all(result['status']=='error' and 'Chrome ou Safari' in result['message'] for result in blocked_email),blocked_email
                        assert await page.get_by_role('button',name='Copiar link').count()==1
                        assert not attempts
                        await page.evaluate("Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('clipboard denied')}},configurable:true})")
                        await page.get_by_role('button',name='Copiar link').click()
                        assert await page.locator('.login-browser-help input').input_value()==BASE+'/login'
                    finally:await context.close()
                context=await browser.new_context();await context.route("**/*",allow_local)
                try:
                    page=await context.new_page();await page.goto(BASE+"/login");await page.locator('.login-google').wait_for()
                    await page.evaluate("async () => { const auth=await import('/src/services/firebase/auth.ts'); auth.googleSignIn.popup=async()=>{throw Object.assign(new Error('Blocked popup'),{code:'auth/popup-blocked'})}; }")
                    await page.locator('.login-google').click();await page.locator('[data-login-state="error"]').wait_for()
                    assert 'bloqueou' in await page.locator('.login-status').inner_text()
                    assert page.url==BASE+"/login",page.url
                finally:await context.close()
                context=await browser.new_context(user_agent='Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36');await context.route('**/*',allow_local)
                try:
                    page=await context.new_page();await page.goto(BASE+'/login');await page.locator('.login-google').wait_for()
                    await page.evaluate("async () => {const auth=await import('/src/services/firebase/auth.ts');window.oauthCalls={redirect:0,popup:0};auth.googleSignIn.redirect=async()=>{oauthCalls.redirect++;throw Error('Injected redirect error')};auth.googleSignIn.popup=async()=>{oauthCalls.popup++;throw Error('Unexpected popup')};}")
                    await page.locator('.login-google').click();await page.locator('[data-login-state=error]').wait_for()
                    assert await page.evaluate('oauthCalls')=={'redirect':1,'popup':0}
                    await page.locator('.login-google').click();await page.locator('[data-login-state=error]').wait_for()
                    assert await page.evaluate('oauthCalls')=={'redirect':2,'popup':0}
                finally:await context.close()
                context=await browser.new_context();await context.route('**/*',allow_local)
                try:
                    page=await context.new_page();await page.goto(BASE+'/__account-check');await page.set_content('<iframe src="'+BASE+'/login" width="400" height="700"></iframe>')
                    await page.frame_locator('iframe').locator('[data-login-state=webview_blocked]').wait_for()
                    assert await page.frame_locator('iframe').locator('.login-google').count()==0
                    return "Six WebViews and iframe block OAuth; clipboard failure exposes only app URL; popup/redirect failures require a new click and never loop."
                finally:await context.close()
            await run_case(11,"WebView and popup policy",case11)

            async def case12():
                sizes=[(1360,765),(1440,900),(390,844),(360,800),(844,390)]
                context=await browser.new_context();await context.route("**/*",allow_local)
                try:
                    page=await context.new_page();await page.goto(BASE+"/login");await page.locator('.login-google').wait_for()
                    for width,height in sizes:
                        await page.set_viewport_size({"width":width,"height":height})
                        await page.screenshot(path=str(out/f'login-{width}-{height}-idle.png'),full_page=True)
                        await page.screenshot(path=str(out/f'login-{width}-{height}-idle-viewport.png'))
                        metrics=await page.evaluate("""() => ({width:innerWidth,scroll:document.documentElement.scrollWidth,card:document.body.innerText.includes('Seu progresso na nuvem'),google:document.querySelector('.login-google img').naturalWidth,fonts:document.fonts.check('700 38px "Login Pixelify"'),body:parseFloat(getComputedStyle(document.querySelector('.login-welcome>p')).fontSize)})""")
                        assert metrics['scroll']<=width and not metrics['card'] and metrics['google']>0 and metrics['fonts'] and metrics['body']>=16,metrics
                        divider=await page.locator('.login-divider').evaluate("el=>{const s=getComputedStyle(el),r=el.getBoundingClientRect();return {image:s.backgroundImage,color:s.backgroundColor,width:r.width,height:r.height}}")
                        assert divider['image']=='none' and divider['color']=='rgb(26, 15, 48)' and 3<=divider['width' if width>=1024 else 'height']<=4,divider
                        assert await page.locator('.login-scene__copy p').inner_text()=='Pratique vocabulário e gramática em desafios rápidos, ganhe moedas, personalize seu avatar e suba nas ligas da Speak UP.'
                        assert await page.locator('#login-email').count()==1 and await page.locator('#login-password').count()==1
                        frame=await page.evaluate("""() => {const image=document.querySelector('.login-scene__art'),box=image.getBoundingClientRect(),style=getComputedStyle(image);const scale=style.objectFit==='contain'?Math.min(box.width/image.naturalWidth,box.height/image.naturalHeight):Math.max(box.width/image.naturalWidth,box.height/image.naturalHeight);const [x,y]=style.objectPosition.split(' ').map(parseFloat);const width=image.naturalWidth*scale,height=image.naturalHeight*scale;const left=box.left+(box.width-width)*x/100,top=box.top+(box.height-height)*y/100;return {box:{left:box.left,top:box.top,right:box.right,bottom:box.bottom},character:{left:left+width*.39,right:left+width*.615,top:top+height*.57,bottom:top+height*.935},castle:{left:left+width*.71,right:left+width*.947,top:top+height*.35,bottom:top+height*.61}}}""")
                        for feature in ['character','castle']:
                            assert frame[feature]['left']>=frame['box']['left']-1 and frame[feature]['right']<=frame['box']['right']+1 and frame[feature]['top']>=frame['box']['top']-1 and frame[feature]['bottom']<=frame['box']['bottom']+1,(width,height,feature,frame)
                        await page.locator('.login-footer a').first.hover()
                        contrast=await page.evaluate("""() => {const channels=color=>color.match(/[0-9.]+/g).slice(0,3).map(Number).map(value=>{const v=value/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});const lum=color=>channels(color).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0);const a=lum(getComputedStyle(document.querySelector('.login-footer a')).color),b=lum(getComputedStyle(document.querySelector('.login-page')).backgroundColor);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)}""")
                        assert contrast>=4.5,contrast
                    await page.evaluate("async()=>{const session=await import('/src/services/progress/accountSession.ts');window.uiSession=session;window.uiContext=session.beginAccount('ui-states')}")
                    await page.locator('[data-login-state="loading_cloud"]').wait_for()
                    for width,height in sizes:
                        await page.set_viewport_size({'width':width,'height':height})
                        await page.screenshot(path=str(out/f'login-{width}-{height}-loading-cloud.png'),full_page=True)
                        assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                    await page.evaluate("uiSession.setAccountPhase(uiContext,'error','Falha de rede. Seus dados foram preservados.')")
                    await page.locator('[data-login-state="error"]').wait_for()
                    for width,height in sizes:
                        await page.set_viewport_size({'width':width,'height':height})
                        await page.screenshot(path=str(out/f'login-{width}-{height}-error.png'),full_page=True)
                        assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                    await page.evaluate("uiSession.endAccount()")
                    await page.set_viewport_size({"width":1360,"height":765})
                    await page.evaluate("async () => { const auth=await import('/src/services/firebase/auth.ts'); auth.googleSignIn.popup=()=>new Promise((resolve,reject)=>{window.rejectProviderPopup=reject}); }")
                    await page.locator('.login-google').click()
                    await page.locator('[data-login-state="authenticating"]').wait_for()
                    for width,height in sizes:
                        await page.set_viewport_size({'width':width,'height':height})
                        await page.screenshot(path=str(out/f'login-{width}-{height}-authenticating.png'),full_page=True)
                        assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                    await page.evaluate("rejectProviderPopup(Object.assign(new Error('Cancelled'),{code:'auth/popup-closed-by-user'}))")
                finally:await context.close()
                context=await browser.new_context(user_agent='Mozilla/5.0 iPhone Instagram',viewport={"width":390,"height":844});await context.route("**/*",allow_local)
                try:
                    page=await context.new_page();await page.goto(BASE+"/login");await page.locator('[data-login-state="webview_blocked"]').wait_for()
                    for width,height in sizes:
                        await page.set_viewport_size({'width':width,'height':height})
                        await page.screenshot(path=str(out/f'login-{width}-{height}-webview-blocked.png'),full_page=True)
                        assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                    return "All five login states at all five required viewports (25 captures); character/castle bounds, hover contrast, local fonts and official Google asset verified."
                finally:await context.close()
            await run_case(12,"Responsive visual states",case12)
            from email_checks import email_flow, email_errors, rejected_providers
            await run_case(13,"Email signup, reset, signin and gate",lambda: email_flow(browser,BASE,PROJECT,out,allow_local))
            await run_case(14,"Email validation and provider errors",lambda: email_errors(browser,BASE,allow_local))
            await run_case(15,"Anonymous and unsupported providers rejected",lambda: rejected_providers(browser,BASE,allow_local))
            from v1_login import v1_login_checks
            await v1_login_checks(browser,run_case,BASE,PROJECT,out,allow_local)
            from regressions import contract_checks
            await contract_checks(browser,account,run_case,BASE,PROJECT,allow_local)
            from review_regressions import review_regressions
            await review_regressions(browser,account,run_case,BASE,PROJECT)
            from ux_slices import ux_slices
            await ux_slices(browser, account, run_case, out)
            from onboarding_checks import onboarding_checks
            await onboarding_checks(browser, account, run_case, BASE, out)
            from batch1a_checks import batch1a_checks
            await batch1a_checks(browser, account, run_case, BASE, allow_local)
            from batch1b_checks import batch1b_checks
            await batch1b_checks(browser, account, run_case, BASE, PROJECT)
            from batch2_checks import batch2_checks
            await batch2_checks(browser, account, run_case, BASE, PROJECT)
            from batch3_checks import batch3_checks
            await batch3_checks(browser, account, run_case, BASE, allow_local)
            from product_batch1_checks import product_batch1_checks
            await product_batch1_checks(browser, account, run_case, BASE)
        finally:
            write_error = None
            try:
                (out/'results.json').write_text(json.dumps(RESULTS,ensure_ascii=False,indent=2),encoding='utf-8')
            except Exception as error:
                write_error = error
                print(f"RESULTS_WRITE_ERROR {error}", file=sys.stderr, flush=True)
            finally:
                if browser is not None:
                    try:
                        cdp = await asyncio.wait_for(browser.new_browser_cdp_session(), timeout=2.0)
                        await asyncio.wait_for(cdp.send("Browser.close"), timeout=2.0)
                    except Exception:
                        pass
                    try:
                        await asyncio.wait_for(browser.close(), timeout=5.0)
                    except Exception:
                        pass
                _teardown_owned_chrome(chrome_proc, chrome_job, chrome_profile)
            if write_error is not None and sys.exc_info()[0] is None:
                raise write_error
    if any(result['status']!='PASS' for result in RESULTS): raise SystemExit(1)

if __name__=='__main__': asyncio.run(main())
