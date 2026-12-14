"""Batch 2 (R2-01): Flush coalescing, dirty-doc writes, and UID-scoped leaderboard caching."""
import asyncio
import json
from urllib.parse import unquote


def _update_doc_paths(post_data):
    payload = json.loads(post_data or '{}')
    return [write['update']['name'] for write in payload.get('writes', []) if 'update' in write]


async def batch2_checks(browser, account, run_case, base, project):
    headers = {'Authorization': 'Bearer owner'}
    root = f'http://127.0.0.1:18081/v1/projects/{project}/databases/(default)/documents'

    async def flush_coalescing_and_dirty_writes():
        context, page, _ = await account(browser, 'r201-coalesce')
        try:
            await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.settle();
            }""")
            await page.goto(base + '/')
            await page.locator('.app-shell').wait_for(timeout=20000)
            await page.wait_for_function("async()=>{const s = await import('/src/services/progress/accountSession.ts'); return s.getAccountStatus().phase === 'ready';}")
            await page.evaluate("""async()=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                await fixtures.settle();
            }""")

            write_commits = []
            readonly_commits = 0
            hold_next_commit = False
            commit_entered = asyncio.Event()
            commit_release = asyncio.Event()

            async def track_firestore(route):
                nonlocal readonly_commits, hold_next_commit
                url = route.request.url.lower()
                if '127.0.0.1:18081' in url and 'commit' in url:
                    paths = _update_doc_paths(route.request.post_data)
                    if paths:
                        write_commits.append(paths)
                        if hold_next_commit:
                            hold_next_commit = False
                            commit_entered.set()
                            await commit_release.wait()
                    else:
                        readonly_commits += 1
                await route.fallback()

            await context.route('**/*', track_firestore)

            # Part A: Rapid burst (300ms apart, well within 2000ms window) of XP + flashcard + SRS + wallet coin grant
            # must coalesce into 1 write commit and 1 read-only pre-chunk transaction.
            await page.evaluate("""async()=>{
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r201-burst-1', true);
                await new Promise(r => setTimeout(r, 400));
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r201-burst-2', true);
                await new Promise(r => setTimeout(r, 400));
                await fixtures.api.engagement.recordFlashcardReveal('r201-card-1');
                await fixtures.api.srs.recordSrsReview({ itemId: 'r201-srs-1', kind: 'grammar', topicOrSetId: 'to-be-intro', correct: true });
                await fixtures.api.wallet.grantCoins('r201-coin-1', 15);
            }""")
            await asyncio.sleep(3.2)
            after_burst = await page.evaluate("""async()=>({
                user: await fixtures.remote('user'),
                wallet: await fixtures.remote('wallet'),
                srs: await fixtures.remote('srs'),
            })""")
            assert after_burst['user']['totalXp'] == 1023, after_burst['user']
            assert after_burst['wallet']['coins'] == 515, after_burst['wallet']
            assert 'r201-srs-1' in (after_burst['srs'].get('items') or {}), after_burst['srs']
            assert len(write_commits) == 1, f'Expected 1 coalesced write commit for rapid burst, got {len(write_commits)} (readonly={readonly_commits}): {write_commits}'
            assert readonly_commits == 1, f'Expected 1 read-only pre-chunk transaction (no post-commit refreshAccount), got {readonly_commits}'

            # Part B: XP-only flush must NOT rewrite unchanged srs/intro or wallet/avatar,
            # and immediate flushAccount() must cancel any pending coalescing timer.
            write_commits.clear()
            readonly_commits = 0
            await page.evaluate("""async()=>{
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r201-xp-only', true);
                const result = await fixtures.api.sync.flushAccount();
                if (result.status !== 'synced') throw Error('Expected synced: ' + JSON.stringify(result));
            }""")
            await asyncio.sleep(2.5)
            xp_only_user = await page.evaluate("fixtures.remote('user')")
            assert xp_only_user['totalXp'] == 1033, xp_only_user
            assert len(write_commits) == 1, f'Expected 1 write commit (timer cancelled), got {len(write_commits)}: {write_commits}'
            assert readonly_commits == 1, f'Expected 1 read-only transaction (no post-commit refreshAccount), got {readonly_commits}'
            written_paths = write_commits[0]
            assert any('/users/' in p and '/wallet/' not in p and '/srs/' not in p for p in written_paths), written_paths
            assert not any('/srs/intro' in p for p in written_paths), f'Unchanged srs/intro should not be rewritten on XP-only sync: {written_paths}'
            assert not any('/wallet/avatar' in p for p in written_paths), f'Unchanged wallet/avatar should not be rewritten on XP-only sync: {written_paths}'

            # Part C: visibilitychange(hidden) drains coalesced work immediately without waiting 2000ms.
            write_commits.clear()
            await page.evaluate("""async()=>{
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r201-hide-drain', true);
            }""")
            await asyncio.sleep(0.15)
            assert len(write_commits) == 0, f'Expected answer engagement to stay coalesced before 2000ms, got {len(write_commits)}'
            await page.evaluate("""()=>{
                Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
                document.dispatchEvent(new Event('visibilitychange'));
            }""")
            deadline = asyncio.get_event_loop().time() + 1.4
            while len(write_commits) == 0 and asyncio.get_event_loop().time() < deadline:
                await asyncio.sleep(0.05)
            assert len(write_commits) == 1, f'Expected visibilitychange(hidden) to drain immediately, got {len(write_commits)}'
            after_hide = await page.evaluate("fixtures.remote('user')")
            assert after_hide['totalXp'] == 1043, after_hide

            # Restore visibility and verify F1: immediate drain while F1 flush is in flight
            # must chain a single coalesced follow-up flush so M2 is never stranded as partial_pending.
            await page.evaluate("""()=>{
                Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
            }""")
            write_commits.clear()
            commit_entered.clear()
            commit_release.clear()
            hold_next_commit = True
            await page.evaluate("""async()=>{
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r201-f1-m1', true);
                window.__f1First = fixtures.api.sync.flushAccount();
            }""")
            await asyncio.wait_for(commit_entered.wait(), 15)
            # While M1 is held mid-commit, queue M2 (arming 2000ms timer) and trigger immediate drain.
            await page.evaluate("""async()=>{
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r201-f1-m2', true);
                Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
                document.dispatchEvent(new Event('visibilitychange'));
                window.__f1Second = fixtures.api.sync.flushAccount();
            }""")
            commit_release.set()
            f1_outcome = await page.evaluate("""async()=>{
                const first = await window.__f1First;
                const second = await window.__f1Second;
                return {
                    first,
                    second,
                    status: fixtures.api.session.getAccountStatus(),
                    local: await fixtures.local(),
                    user: await fixtures.remote('user'),
                };
            }""")
            assert f1_outcome['second']['status'] == 'synced', f1_outcome
            assert f1_outcome['user']['totalXp'] == 1063, f1_outcome['user']
            assert not (f1_outcome['local']['metadata'].get('xpEvents') or {}), f1_outcome['local']['metadata']
            assert f1_outcome['status'].get('issue') != 'sync', f1_outcome['status']
            assert len(write_commits) == 2, f'Expected exactly 2 commits (M1 + single coalesced follow-up for M2), got {len(write_commits)}'

            # Restore visibility and verify signOutAccount() also drains pending coalesced work immediately.
            await page.evaluate("""()=>{
                Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
            }""")
            uid = await page.evaluate("fixtures.api.session.captureAccount().uid")
            signout_result = await page.evaluate("""async()=>{
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r201-logout-drain', true);
                return await fixtures.api.auth.signOutAccount();
            }""")
            await context.unroute('**/*', track_firestore)
            assert signout_result['status'] == 'synced', signout_result
            resp = await context.request.get(f'{root}/users/{uid}', headers=headers)
            assert resp.ok, await resp.text()
            final_xp = int((await resp.json())['fields']['totalXp']['integerValue'])
            assert final_xp == 1073, final_xp
            return 'Rapid XP+flashcard+SRS+wallet burst coalesced into 1 write commit and 1 read-only tx; XP-only sync skipped unchanged srs/wallet; in-flight drain chained follow-up for M2; visibilitychange(hidden) and signOutAccount() drained immediately.'
        finally:
            commit_release.set()
            await context.close()

    async def leaderboard_cache_and_lazy_monthly():
        context, page, info_a = await account(browser, 'r201-league-a')
        try:
            prev_month = await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.settle();
                const current = fixtures.api.engagement.getMonthKey();
                const [y, m] = current.split('-').map(Number);
                return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
            }""")
            # Seed a frozen past-month entry for Account A so Hall of Fame query has real data.
            resp = await context.request.patch(
                f'{root}/leaderboard_monthly/{prev_month}/entries/{info_a["uid"]}',
                headers=headers,
                data={'fields': {
                    'displayName': {'stringValue': 'Perfil PC'},
                    'avatarId': {'stringValue': 'owl'},
                    'avatarTone': {'stringValue': 'green'},
                    'totalXp': {'integerValue': '900'},
                    'monthlyXp': {'integerValue': '900'},
                    'monthKey': {'stringValue': prev_month},
                    'xpUpdatedAt': {'timestampValue': '2026-11-28T12:00:00Z'},
                    'updatedAt': {'timestampValue': '2026-11-28T12:00:00Z'},
                }},
            )
            assert resp.ok, await resp.text()

            weekly_queries = 0
            monthly_queries = 0

            async def count_queries(route):
                nonlocal weekly_queries, monthly_queries
                url = route.request.url
                body = unquote(route.request.post_data or '')
                if '127.0.0.1:18081' in url and ('listen/channel' in url.lower() or ':runquery' in url.lower()):
                    if 'addTarget' in body:
                        weekly_queries += body.count('leaderboard_weekly')
                        monthly_queries += body.count('leaderboard_monthly')
                    elif ':runQuery' in url:
                        if 'leaderboard_weekly' in url:
                            weekly_queries += 1
                        if 'leaderboard_monthly' in url:
                            monthly_queries += 1
                await route.fallback()

            await context.route('**/*', count_queries)

            # Visit /liga (default tab = semanal): weekly runs once, monthly/frozen must NOT run yet.
            await page.goto(base + '/liga')
            await page.locator('.league-page').wait_for(timeout=20000)
            await asyncio.sleep(0.8)
            assert weekly_queries == 1, f'Expected 1 weekly query on /liga semanal, got {weekly_queries}'
            assert monthly_queries == 0, f'Expected 0 monthly queries while on semanal tab, got {monthly_queries}'

            # Repeated window focus + route hops (/ -> /estudar -> /liga) must hit 60s cache (zero extra queries).
            await page.evaluate("()=>{ window.dispatchEvent(new Event('focus')); }")
            await asyncio.sleep(0.4)
            await page.evaluate("()=>{ window.dispatchEvent(new Event('focus')); }")
            await asyncio.sleep(0.4)
            await page.get_by_role('button', name='Início', exact=True).first.click()
            await page.locator('.home-league-card').wait_for(timeout=15000)
            await asyncio.sleep(0.4)
            await page.get_by_role('button', name='Estudar', exact=True).first.click()
            await page.locator('.leaderboard-card__crest-banner').wait_for(timeout=15000)
            await asyncio.sleep(0.4)
            await page.locator('.leaderboard-card__crest-banner').click()
            await page.locator('.league-page').wait_for(timeout=15000)
            await asyncio.sleep(0.5)
            assert weekly_queries == 1, f'Expected 60s weekly cache hit across focus/navigation, got {weekly_queries}'
            assert monthly_queries == 0, f'Expected 0 monthly queries before opening Mensal tab, got {monthly_queries}'

            # Patching current user's local XP must reflect immediately without re-querying Firestore.
            patched = await page.evaluate("""async()=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                const lb = await import('/src/services/firebase/leaderboardSync.ts');
                const snap = await fixtures.api.engagement.recordGrammarAnswerEngagement('r201-local-patch', true);
                const fallback = fixtures.api.engagement.getLeagueStandings(snap);
                return await lb.fetchGlobalWeeklyStandings(snap, fallback);
            }""")
            me_a = next((row for row in patched['standings'] if row['isPlayer']), None)
            assert me_a and me_a['xp'] == 1010, patched
            assert weekly_queries == 1, f'Expected local row patch without extra Firestore query, got {weekly_queries}'

            # Switch to Mensal tab: monthly + frozen Top 5 run once, then cache hits on re-open / focus.
            await page.get_by_role('tab', name='Mensal').click()
            await asyncio.sleep(0.8)
            assert monthly_queries == 2, f'Expected 2 monthly queries (current + frozen Top 5) on Mensal tab, got {monthly_queries}'
            await page.get_by_role('tab', name='Semanal').click()
            await asyncio.sleep(0.3)
            await page.get_by_role('tab', name='Mensal').click()
            await page.evaluate("()=>{ window.dispatchEvent(new Event('focus')); }")
            await asyncio.sleep(0.5)
            assert monthly_queries == 2, f'Expected monthly + frozen cache hits on tab toggle and focus, got {monthly_queries}'

            # Account switch in the same tab must clear cache completely (zero Account A leakage into Account B).
            b_result = await page.evaluate("""async()=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                const lb = await import('/src/services/firebase/leaderboardSync.ts');
                await fixtures.api.auth.signOutAccount();
                await fixtures.setup('r201-league-b', true, 500, { user: { displayName: 'Jogador B', totalXp: 500, weeklyXp: 500 } });
                await fixtures.hydrate();
                await fixtures.settle();
                const snap = await fixtures.api.engagement.getEngagementSnapshot();
                const fallback = fixtures.api.engagement.getLeagueStandings(snap);
                return await lb.fetchGlobalWeeklyStandings(snap, fallback);
            }""")
            await context.unroute('**/*', count_queries)
            assert weekly_queries >= 2, f'Expected fresh weekly query after account switch, got {weekly_queries}'
            me_b = next((row for row in b_result['standings'] if row['isPlayer']), None)
            assert me_b and me_b['name'] == 'Jogador B' and me_b['xp'] == 500, b_result
            assert not any(row['isPlayer'] and row['name'] == 'Perfil PC' for row in b_result['standings']), b_result
            return 'Weekly/monthly/frozen leaderboard queries hit UID-scoped cache across focus and navigation, lazy-load Mensal tab only on demand, patch local player row, and clear completely on account switch.'
        finally:
            await context.close()

    for number, name, operation in [
        (64, 'R2-01 flush coalescing, dirty-doc writes, and drain-on-exit', flush_coalescing_and_dirty_writes),
        (65, 'R2-01 UID-scoped 60s leaderboard cache and lazy monthly tab', leaderboard_cache_and_lazy_monthly),
    ]:
        await run_case(number, name, operation)
