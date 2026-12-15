"""Batch 3 Option 2: Firestore provider lock (B3-01), ErrorBoundary/lazyWithRetry (B3-04/B3-07),
persistence error surfacing (B3-05), and hook cross-account isolation (B3-06)."""
import asyncio


async def batch3_checks(browser, account, run_case, base, allow_local):
    async def provider_lock_rules():
        context = await browser.new_context()
        await context.route('**/*', allow_local)
        try:
            page = await context.new_page()
            await page.goto(base + '/__account-check')
            await page.evaluate("async()=>{ window.fixtures = await import('/checks/auth-first/fixtures.ts'); }")

            # Anonymous and custom-token sessions must be denied server-side by Firestore Rules
            # across all authenticated collections (users, wallet, srs, weekly & monthly leaderboards).
            for kind in ('anonymous', 'custom'):
                results = await page.evaluate("""async kind => {
                    const fs = fixtures.firestore;
                    await fixtures.rejectedProvider(kind);
                    const services = fixtures.services();
                    const uid = services.auth.currentUser?.uid;
                    if (!uid) throw Error('Expected signed-in rejected provider for ' + kind);
                    const weekKey = fixtures.api.engagement.getWeekKey();
                    const monthKey = fixtures.api.engagement.getMonthKey();
                    const probes = [
                        ['read-user', () => fs.getDocFromServer(fs.doc(services.db, 'users', uid))],
                        ['write-user', () => fs.setDoc(fs.doc(services.db, 'users', uid), {
                            displayName: 'AnonBlocked',
                            avatarId: 'owl',
                            avatarTone: 'green',
                            totalXp: 10,
                            weeklyXp: 10,
                            weekKey,
                            processedEventIds: [],
                            updatedAt: fs.serverTimestamp(),
                        })],
                        ['read-wallet', () => fs.getDocFromServer(fs.doc(services.db, 'users', uid, 'wallet', 'avatar'))],
                        ['read-srs', () => fs.getDocFromServer(fs.doc(services.db, 'users', uid, 'srs', 'intro'))],
                        ['read-weekly', () => fs.getDocFromServer(fs.doc(services.db, 'leaderboard_weekly', weekKey, 'entries', uid))],
                        ['read-monthly', () => fs.getDocFromServer(fs.doc(services.db, 'leaderboard_monthly', monthKey, 'entries', uid))],
                    ];
                    const outcomes = [];
                    for (const [label, fn] of probes) {
                        try {
                            await fn();
                            outcomes.push({ label, ok: true, code: null });
                        } catch (error) {
                            outcomes.push({ label, ok: false, code: error?.code ?? String(error) });
                        }
                    }
                    return outcomes;
                }""", kind)
                denied = [item for item in results if (not item['ok']) and item['code'] == 'permission-denied']
                assert len(denied) == len(results), f'{kind} provider was not denied on all probes: {results}'

            # Allowed providers (google.com and password) must continue reading and writing cleanly.
            allowed_results = await page.evaluate("""async()=>{
                sessionStorage.removeItem('auth-first-provider');
                await fixtures.setup('b301-google-ok', true, 500);
                await fixtures.hydrate();
                const gUser = await fixtures.remote('user');
                await fixtures.api.auth.signOutAccount();

                sessionStorage.setItem('auth-first-provider', 'password');
                await fixtures.setup('b301-pass-ok', true, 500);
                await fixtures.hydrate();
                const pUser = await fixtures.remote('user');
                await fixtures.api.auth.signOutAccount();
                sessionStorage.removeItem('auth-first-provider');
                return { gXp: gUser?.totalXp, pXp: pUser?.totalXp };
            }""")
            assert allowed_results['gXp'] == 1000 and allowed_results['pXp'] == 1000, allowed_results
            return 'Firestore Rules deny anonymous and custom-token clients server-side across all collections while google.com and password sessions succeed.'
        finally:
            await context.close()

    async def error_boundary_and_lazy_routes():
        context = await browser.new_context()
        await context.route('**/*', allow_local)
        try:
            page = await context.new_page()
            await page.goto(base + '/__account-check')
            unit = await page.evaluate("""async()=>{
                const fixtures = await import('/checks/auth-first/fixtures.ts');
                const { React, createRoot, MemoryRouter } = await fixtures.reactModules();
                const { default: ErrorBoundary } = await import('/src/components/ErrorBoundary.tsx');
                const { loadWithRetry } = await import('/src/utils/lazyWithRetry.ts');

                // 1. ErrorBoundary catches render error, shows PT-BR CTAs, and resets on resetKey change.
                const host = document.createElement('div');
                document.body.appendChild(host);
                const root = createRoot(host);
                function Boom({ shouldThrow }) {
                    if (shouldThrow) throw new Error('Falha simulada de renderização');
                    return React.createElement('p', { 'data-testid': 'recovered' }, 'Recuperado');
                }
                const origError = console.error;
                console.error = () => {};
                try {
                    root.render(React.createElement(MemoryRouter, null,
                        React.createElement(ErrorBoundary, { resetKey: 'route-a' },
                            React.createElement(Boom, { shouldThrow: true })
                        )
                    ));
                    await new Promise(r => setTimeout(r, 80));
                } finally {
                    console.error = origError;
                }
                const fallbackText = host.textContent || '';
                const hasReloadBtn = Boolean(Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('Recarregar página')));
                const hasHomeBtn = Boolean(Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('Voltar ao início')));

                root.render(React.createElement(MemoryRouter, null,
                    React.createElement(ErrorBoundary, { resetKey: 'route-b' },
                        React.createElement(Boom, { shouldThrow: false })
                    )
                ));
                await new Promise(r => setTimeout(r, 80));
                const recoveredText = host.querySelector('[data-testid="recovered"]')?.textContent || '';
                root.unmount();
                host.remove();

                // 2. loadWithRetry performs at most one sessionStorage-guarded reload, then rejects cleanly.
                sessionStorage.removeItem('speakup-chunk-reload:b304-unit');
                let reloadCount = 0;
                const fakeReload = () => { reloadCount += 1; };
                const firstOutcome = await Promise.race([
                    loadWithRetry(() => Promise.reject(new Error('Failed to fetch dynamically imported module')), 'b304-unit', fakeReload).then(() => 'resolved', () => 'rejected'),
                    new Promise(r => setTimeout(() => r('pending-reload'), 60)),
                ]);
                const flagAfterFirst = sessionStorage.getItem('speakup-chunk-reload:b304-unit');

                let secondRejected = false;
                try {
                    await loadWithRetry(() => Promise.reject(new Error('Failed to fetch dynamically imported module')), 'b304-unit', fakeReload);
                } catch {
                    secondRejected = true;
                }
                const reloadAfterSecond = reloadCount;

                // 3. Successful load clears the reload guard.
                const okVal = await loadWithRetry(() => Promise.resolve({ default: 'ok' }), 'b304-unit', fakeReload);
                const flagAfterSuccess = sessionStorage.getItem('speakup-chunk-reload:b304-unit');

                // 4. Restricted sessionStorage must NOT trigger an unbounded reload loop.
                let restrictedReloads = 0;
                let restrictedRejected = false;
                const throwingStorage = {
                    getItem() { throw new Error('SecurityError'); },
                    setItem() { throw new Error('SecurityError'); },
                    removeItem() { throw new Error('SecurityError'); },
                };
                try {
                    await loadWithRetry(() => Promise.reject(new Error('ChunkLoadError')), 'b304-restricted', () => { restrictedReloads += 1; }, throwingStorage);
                } catch {
                    restrictedRejected = true;
                }

                return {
                    fallbackText,
                    hasReloadBtn,
                    hasHomeBtn,
                    recoveredText,
                    firstOutcome,
                    reloadCount,
                    flagAfterFirst,
                    secondRejected,
                    reloadAfterSecond,
                    okDefault: okVal?.default,
                    flagAfterSuccess,
                    restrictedReloads,
                    restrictedRejected,
                };
            }""")
            assert unit['hasReloadBtn'] and unit['hasHomeBtn'], unit
            assert unit['recoveredText'] == 'Recuperado', unit
            assert unit['firstOutcome'] == 'pending-reload' and unit['reloadCount'] == 1, unit
            assert unit['flagAfterFirst'] == '1', unit
            assert unit['secondRejected'] and unit['reloadAfterSecond'] == 1, unit
            assert unit['okDefault'] == 'ok' and unit['flagAfterSuccess'] is None, unit
            assert unit['restrictedRejected'] and unit['restrictedReloads'] == 0, unit
        finally:
            await context.close()

        # Navigate real lazy-loaded authenticated routes inside AccountGate with zero pageerror.
        ctx, app_page, _ = await account(browser, 'b304-lazy-routes')
        page_errors = []
        app_page.on('pageerror', lambda err: page_errors.append(str(err)))
        try:
            await app_page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.settle();
            }""")
            for path, selector in (
                ('/', '.app-shell'),
                ('/estudar', '.app-shell'),
                ('/loja', '.app-shell'),
                ('/liga', '.league-page'),
                ('/progresso', '.app-shell'),
                ('/perfil', '.app-shell'),
            ):
                await app_page.goto(base + path)
                await app_page.locator(selector).wait_for(timeout=20000)
                await app_page.wait_for_function("async()=>{const s = await import('/src/services/progress/accountSession.ts'); return s.getAccountStatus().phase === 'ready';}")
            assert not page_errors, f'Unexpected pageerror during lazy route navigation: {page_errors}'
            return 'ErrorBoundary renders PT-BR recovery UI and resets on route change; lazyWithRetry reloads once safely without offline/storage loops; lazy routes load cleanly inside AccountGate.'
        finally:
            await ctx.close()

    async def persistence_errors_and_hook_isolation():
        # Part A (B3-05): Failed persistence on flashcard flip and SRS rating surfaces in AccountGate
        # with zero unhandled promise rejections.
        ctx, page, _ = await account(browser, 'b305-persist')
        unhandled = []
        page_errors = []
        page.on('pageerror', lambda err: page_errors.append(str(err)))
        try:
            await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.settle();
            }""")
            await page.goto(base + '/livro/intro/vocabulario/titles-mr-ms-mrs/flashcards')
            await page.locator('.fc-flip-btn').wait_for(timeout=20000)
            await page.evaluate("""()=>{
                window.__b305Unhandled = [];
                window.addEventListener('unhandledrejection', event => {
                    window.__b305Unhandled.push(String(event.reason));
                });
                const origTx = IDBDatabase.prototype.transaction;
                window.__origIdbTx = origTx;
                window.__failStore = 'engagement';
                IDBDatabase.prototype.transaction = function(stores, mode) {
                    const list = Array.isArray(stores) ? stores : [stores];
                    if (mode === 'readwrite' && window.__failStore && list.includes(window.__failStore)) {
                        window.__failStore = null;
                        throw new Error('Falha simulada de persistência local');
                    }
                    return origTx.call(this, stores, mode);
                };
            }""")
            await page.locator('.fc-flip-btn').click()
            await page.locator('.account-notice[role="alert"]').wait_for(timeout=10000)
            flip_alert = await page.locator('.account-notice[role="alert"]').text_content()
            assert 'Falha simulada de persistência local' in (flip_alert or ''), flip_alert

            # Now test SRS rating write failure on the flipped card (previously swallowed by .catch(() => undefined)).
            await page.evaluate("""()=>{
                window.dispatchEvent(new CustomEvent('speakup-persistence-error', { detail: '' }));
                window.__failStore = 'srsItems';
            }""")
            await asyncio.sleep(0.1)
            await page.locator('.fc-srs-btn--good').click()
            await page.locator('.account-notice[role="alert"]').wait_for(timeout=10000)
            srs_alert = await page.locator('.account-notice[role="alert"]').text_content()
            assert 'Falha simulada de persistência local' in (srs_alert or ''), srs_alert

            unhandled = await page.evaluate("()=>{ IDBDatabase.prototype.transaction = window.__origIdbTx; return window.__b305Unhandled; }")
            assert not unhandled, f'Unhandled promise rejections on persistence error: {unhandled}'
            assert not page_errors, f'Page errors on persistence error: {page_errors}'
        finally:
            await ctx.close()

        # Part B (B3-06): Delayed IndexedDB reads in useProgressSummary and useSpacedRepetition
        # under Account A must never commit into React state after switching to Account B.
        iso_ctx = await browser.new_context()
        await iso_ctx.route('**/*', allow_local)
        try:
            iso_page = await iso_ctx.new_page()
            await iso_page.goto(base + '/__account-check')
            iso_result = await iso_page.evaluate("""async()=>{
                const fixtures = await import('/checks/auth-first/fixtures.ts');
                const { React, createRoot } = await fixtures.reactModules();
                const { useProgressSummary } = await import('/src/services/progress/useProgressSummary.ts');
                const { useSpacedRepetition } = await import('/src/services/progress/useSpacedRepetition.ts');

                await fixtures.setup('b306-iso-a', true, 500);
                await fixtures.hydrate();
                await fixtures.api.storage.recordQuestionAnswer({
                    questionId: 'b306-q-a',
                    topicId: 'present_tobe',
                    difficulty: 'easy',
                    correct: true,
                    answeredAt: new Date().toISOString(),
                });
                await fixtures.api.srs.recordSrsReview({
                    itemId: 'b306-srs-a',
                    kind: 'vocabulary',
                    topicOrSetId: 'titles-mr-ms-mrs',
                    correct: true,
                });
                await fixtures.settle();

                const snapshots = [];
                function Probe() {
                    const progress = useProgressSummary();
                    const srs = useSpacedRepetition();
                    snapshots.push({
                        uid: fixtures.api.session.getAccountStatus().context?.uid ?? null,
                        uniqueQuestions: progress.summary?.uniqueQuestions ?? null,
                        srsKeys: Object.keys(srs.itemsById),
                    });
                    return null;
                }
                const host = document.createElement('div');
                document.body.appendChild(host);
                const root = createRoot(host);
                root.render(React.createElement(Probe));
                await new Promise(r => setTimeout(r, 150));

                const initial = snapshots[snapshots.length - 1];
                if (!initial || initial.uniqueQuestions !== 1 || !initial.srsKeys.includes('b306-srs-a')) {
                    throw Error('Initial Account A state did not load: ' + JSON.stringify(initial));
                }

                // Pause Account A's next getAll() callbacks until after Account B becomes active.
                const origGetAll = IDBObjectStore.prototype.getAll;
                const deferred = [];
                let holdReads = true;
                IDBObjectStore.prototype.getAll = function(...args) {
                    const req = origGetAll.apply(this, args);
                    if (!holdReads) return req;
                    const proxy = { result: undefined, error: null, onsuccess: null, onerror: null };
                    req.onsuccess = () => {
                        proxy.result = req.result;
                        deferred.push(() => proxy.onsuccess?.({ target: proxy }));
                    };
                    req.onerror = () => {
                        proxy.error = req.error;
                        deferred.push(() => proxy.onerror?.({ target: proxy }));
                    };
                    return proxy;
                };

                window.dispatchEvent(new CustomEvent(fixtures.api.storage.PROGRESS_UPDATED_EVENT));
                window.dispatchEvent(new CustomEvent(fixtures.api.srs.SRS_UPDATED_EVENT));
                await new Promise(r => setTimeout(r, 150));
                const pausedCount = deferred.length;

                // Switch to Account B while Account A's reads are still in flight.
                holdReads = false;
                IDBObjectStore.prototype.getAll = origGetAll;
                fixtures.api.session.endAccount();
                await fixtures.setup('b306-iso-b', true, 500);
                await fixtures.hydrate();
                const uidB = fixtures.api.session.getAccountStatus().context?.uid;

                snapshots.length = 0;
                for (const release of deferred) release();
                await new Promise(r => setTimeout(r, 150));

                root.unmount();
                host.remove();
                const leakedProgress = snapshots.some(s => s.uid === uidB && s.uniqueQuestions === 1);
                const leakedSrs = snapshots.some(s => s.uid === uidB && s.srsKeys.includes('b306-srs-a'));
                return { pausedCount, uidB, leakedProgress, leakedSrs, snapshots };
            }""")
            assert iso_result['pausedCount'] >= 2, f'Expected paused Account A IDB reads, got {iso_result}'
            assert not iso_result['leakedProgress'], f'Account A progress leaked into Account B: {iso_result}'
            assert not iso_result['leakedSrs'], f'Account A SRS leaked into Account B: {iso_result}'
            return 'Flashcard/SRS persistence failures surface via AccountGate alert with zero unhandled rejections; delayed Account A hook reads never commit after switching to Account B.'
        finally:
            await iso_ctx.close()

    for number, name, operation in [
        (66, 'B3-01 Firestore Rules enforce google.com/password provider lock', provider_lock_rules),
        (67, 'B3-04/B3-07 ErrorBoundary, one-shot lazyWithRetry, and lazy routes inside AccountGate', error_boundary_and_lazy_routes),
        (68, 'B3-05 persistence error surfacing and B3-06 hook cross-account isolation', persistence_errors_and_hook_isolation),
    ]:
        await run_case(number, name, operation)
