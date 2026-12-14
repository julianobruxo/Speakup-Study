"""Batch 1B (R1-01): Transaction failure recovery & ambiguous operation quarantine."""
import json


def _meta_summary(meta):
    return {
        key: meta.get(key)
        for key in ('pending', 'intents', 'xpEvents', 'walletOps', 'attempted', 'quarantined', 'quarantineNotice', 'projections')
        if key in meta
    }


def _has_update_write(post_data):
    payload = json.loads(post_data or '{}')
    return any('update' in write for write in payload.get('writes', []))


async def batch1b_checks(browser, account, run_case, base, project):
    headers = {'Authorization': 'Bearer owner'}
    root = f'http://127.0.0.1:18081/v1/projects/{project}/databases/(default)/documents'

    async def precommit_recovery():
        context, page, _ = await account(browser, 'r101-precommit')
        try:
            await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.offline();
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r101-precommit-xp', true);
                await fixtures.api.wallet.grantCoins('r101-precommit-coins', 15);
                await fixtures.api.sync.flushAccount();
                await fixtures.online();
            }""")
            # Let readCloudAccount's read-only transaction finish (its commit has no update writes),
            # then fail the write transaction's batchGet BEFORE any tx.set can run.
            seen_readonly_commit = False
            injected_precommit = 0

            async def fail_precommit_read(route):
                nonlocal seen_readonly_commit, injected_precommit
                url = route.request.url.lower()
                if 'commit' in url:
                    if not _has_update_write(route.request.post_data):
                        seen_readonly_commit = True
                elif seen_readonly_commit and 'batchget' in url:
                    injected_precommit += 1
                    await route.fulfill(
                        status=400,
                        content_type='application/json',
                        body=json.dumps({'error': {'code': 400, 'message': 'Injected pre-commit failure', 'status': 'FAILED_PRECONDITION'}}),
                    )
                    return
                await route.fallback()

            await context.route('**/*', fail_precommit_read)
            first = await page.evaluate("""async()=>{
                const result = await fixtures.api.sync.flushAccount();
                return { result, local: await fixtures.local(), user: await fixtures.remote(), wallet: await fixtures.remote('wallet') };
            }""")
            await context.unroute('**/*', fail_precommit_read)
            assert injected_precommit > 0, 'Expected pre-commit batchGet failure to fire'
            assert first['result']['status'] == 'failed', first['result']
            assert first['user']['totalXp'] == 1000 and first['wallet']['coins'] == 500, (first['user'], first['wallet'])
            # Pre-commit failure must clear attempted markers cleanly so retry/reload never bricks.
            meta = first['local']['metadata']
            attempted = meta.get('attempted', {})
            assert not attempted.get('xp', {}).get('r101-precommit-xp'), _meta_summary(meta)
            assert not attempted.get('wallet', {}).get('r101-precommit-coins'), _meta_summary(meta)
            assert 'r101-precommit-xp' in (meta.get('xpEvents') or {}), _meta_summary(meta)
            assert 'r101-precommit-coins' in (meta.get('walletOps') or {}), _meta_summary(meta)
            for period, target in (meta.get('projections') or {}).items():
                assert target['totalXp'] <= 1000 and target['periodXp'] <= 1000, (period, target)

            await page.reload()
            recovered = await page.evaluate("""async()=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                await fixtures.setup('r101-precommit', false);
                await fixtures.hydrate();
                const status = fixtures.api.session.getAccountStatus();
                const result = await fixtures.settle();
                return { status, result, local: await fixtures.local(), user: await fixtures.remote(), wallet: await fixtures.remote('wallet') };
            }""")
            assert recovered['status']['phase'] == 'ready', recovered['status']
            assert recovered['result']['status'] == 'synced', recovered['result']
            assert recovered['user']['totalXp'] == 1010 and recovered['wallet']['coins'] == 515, (recovered['user'], recovered['wallet'])
            assert not (recovered['local']['metadata'].get('quarantined') or []), _meta_summary(recovered['local']['metadata'])
            return 'Provably non-committed pre-write transaction failure clears attempted markers, hydrates cleanly on reload, and commits XP + coins exactly once.'
        finally:
            await context.close()

    async def midflight_xp_quarantine():
        context, page, _ = await account(browser, 'r101-midflight-xp')
        try:
            await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.offline();
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r101-midflight-xp', true);
                await fixtures.api.sync.flushAccount();
                await fixtures.online();
            }""")
            injected_commit = 0

            async def drop_write_commit(route):
                nonlocal injected_commit
                if 'commit' in route.request.url.lower() and _has_update_write(route.request.post_data):
                    injected_commit += 1
                    await route.fulfill(
                        status=503,
                        content_type='application/json',
                        body=json.dumps({'error': {'code': 503, 'message': 'Injected uncertain commit drop', 'status': 'UNAVAILABLE'}}),
                    )
                    return
                await route.fallback()

            await context.route('**/*', drop_write_commit)
            failed = await page.evaluate("""async()=>{
                const result = await fixtures.api.sync.flushAccount();
                return { result, local: await fixtures.local(), user: await fixtures.remote() };
            }""")
            await context.unroute('**/*', drop_write_commit)
            assert injected_commit > 0, 'Expected write commit interception'
            assert failed['result']['status'] == 'failed', failed['result']
            assert failed['local']['metadata'].get('attempted', {}).get('xp', {}).get('r101-midflight-xp'), _meta_summary(failed['local']['metadata'])
            assert failed['user']['totalXp'] == 1000, failed['user']

            await page.reload()
            hydrated = await page.evaluate("""async()=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                await fixtures.setup('r101-midflight-xp', false);
                await fixtures.hydrate();
                const status = fixtures.api.session.getAccountStatus();
                const flushResult = await fixtures.api.sync.flushAccount();
                return { status, flushResult, local: await fixtures.local(), user: await fixtures.remote() };
            }""")
            assert hydrated['status']['phase'] == 'ready', hydrated['status']
            assert hydrated['status'].get('issue') == 'quarantine' and hydrated['status'].get('message'), hydrated['status']
            assert hydrated['flushResult']['status'] == 'synced', hydrated['flushResult']
            quarantined = hydrated['local']['metadata'].get('quarantined') or []
            assert any(item['id'] == 'r101-midflight-xp' and item['kind'] == 'xp' and item['reason'] == 'ambiguous_commit' for item in quarantined), quarantined
            assert 'r101-midflight-xp' not in (hydrated['local']['metadata'].get('xpEvents') or {}), _meta_summary(hydrated['local']['metadata'])
            assert not hydrated['local']['metadata'].get('attempted', {}).get('xp', {}).get('r101-midflight-xp'), _meta_summary(hydrated['local']['metadata'])
            assert hydrated['local']['engagement']['state']['totalXp'] == 1000 and hydrated['user']['totalXp'] == 1000, (hydrated['local']['engagement']['state'], hydrated['user'])
            assert hydrated['local']['engagement']['state']['weeklyXp'] == 1000 and hydrated['local']['engagement']['state']['monthlyXp'] == 1000, hydrated['local']['engagement']['state']

            # Verify discreet non-blocking UI notice on real app route and dismissal persistence.
            await page.goto(base + '/')
            await page.locator('.app-shell').wait_for(timeout=20000)
            notice = page.locator('.account-notice[role="status"]')
            await notice.wait_for(timeout=10000)
            dismiss = notice.get_by_role('button', name='Entendi', exact=True)
            await dismiss.click()
            await page.wait_for_function("() => !document.querySelector('.account-notice[role=\"status\"]')")

            # Subsequent brand-new XP must sync cleanly without replaying the quarantined op.
            after = await page.evaluate("""async()=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r101-after-quarantine', true);
                const result = await fixtures.settle();
                return { result, local: await fixtures.local(), user: await fixtures.remote() };
            }""")
            assert after['result']['status'] == 'synced', after['result']
            assert after['user']['totalXp'] == 1010 and after['local']['engagement']['state']['totalXp'] == 1010, (after['user'], after['local']['engagement']['state'])
            assert any(item['id'] == 'r101-midflight-xp' for item in (after['local']['metadata'].get('quarantined') or [])), _meta_summary(after['local']['metadata'])
            assert not after['local']['metadata'].get('quarantineNotice'), _meta_summary(after['local']['metadata'])
            return 'Uncertain mid-commit XP drop keeps attempted marker, quarantines on reload into ready phase with discreet dismissible notice, never replays, and syncs new XP cleanly.'
        finally:
            await context.close()

    async def wallet_quarantine_symmetry():
        context, page, _ = await account(browser, 'r101-ambig-wallet')
        try:
            picked = await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.offline();
                await fixtures.api.wallet.grantCoins('r101-ambig-earn', 25);
                const item = fixtures.api.catalog.AVATAR_CATALOG.find(i => !i.retired && !i.comingSoon && !i.bundleItemIds && i.price === 35);
                if (!item) throw Error('Missing 35-coin avatar item');
                const bought = await fixtures.api.wallet.purchaseAvatarItem(item.id);
                if (!bought.ok) throw Error('Local purchase failed');
                await fixtures.api.wallet.equipAvatarItem(item.id);
                await fixtures.api.sync.flushAccount();
                await fixtures.online();
                return { itemId: item.id, slot: item.slot };
            }""")

            async def drop_write_commit(route):
                if 'commit' in route.request.url.lower() and _has_update_write(route.request.post_data):
                    await route.fulfill(
                        status=503,
                        content_type='application/json',
                        body=json.dumps({'error': {'code': 503, 'message': 'Injected uncertain wallet commit drop', 'status': 'UNAVAILABLE'}}),
                    )
                    return
                await route.fallback()

            await context.route('**/*', drop_write_commit)
            failed = await page.evaluate("""async()=>{
                const result = await fixtures.api.sync.flushAccount();
                return { result, local: await fixtures.local(), wallet: await fixtures.remote('wallet') };
            }""")
            await context.unroute('**/*', drop_write_commit)
            assert failed['result']['status'] == 'failed', failed['result']
            assert failed['local']['metadata'].get('attempted', {}).get('wallet'), _meta_summary(failed['local']['metadata'])
            assert failed['wallet']['coins'] == 500, failed['wallet']

            await page.reload()
            recovered = await page.evaluate("""async itemId=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                await fixtures.setup('r101-ambig-wallet', false);
                await fixtures.hydrate();
                const status = fixtures.api.session.getAccountStatus();
                const settled = await fixtures.settle();
                const afterHydrate = await fixtures.local();
                await fixtures.api.wallet.grantCoins('r101-post-wallet', 15);
                const nextSync = await fixtures.settle();
                return { status, settled, afterHydrate, nextSync, local: await fixtures.local(), wallet: await fixtures.remote('wallet') };
            }""", picked['itemId'])
            assert recovered['status']['phase'] == 'ready', recovered['status']
            assert recovered['status'].get('issue') == 'quarantine', recovered['status']
            assert recovered['settled']['status'] == 'synced', recovered['settled']
            quarantined = recovered['afterHydrate']['metadata'].get('quarantined') or []
            wallet_q = [item for item in quarantined if item['kind'] == 'wallet' and item['reason'] == 'ambiguous_commit']
            assert len(wallet_q) >= 2 and any(item['id'] == 'r101-ambig-earn' for item in wallet_q), quarantined
            assert not (recovered['afterHydrate']['metadata'].get('walletOps') or {}), _meta_summary(recovered['afterHydrate']['metadata'])
            assert picked['itemId'] not in recovered['afterHydrate']['wallet']['ownedItemIds'], recovered['afterHydrate']['wallet']
            assert recovered['afterHydrate']['wallet']['equipped'].get(picked['slot']) != picked['itemId'], recovered['afterHydrate']['wallet']['equipped']
            assert f"equipped.{picked['slot']}" not in (recovered['afterHydrate']['metadata'].get('intents') or {}), _meta_summary(recovered['afterHydrate']['metadata'])
            assert recovered['nextSync']['status'] == 'synced' and recovered['wallet']['coins'] == 515, (recovered['nextSync'], recovered['wallet'])
            return 'Ambiguous wallet earn + purchase quarantine symmetrically into ready phase, revert unowned equipped intent safely, never replay, and allow new wallet grants to sync.'
        finally:
            await context.close()

    async def permanent_rejection_and_guards():
        context, page, info = await account(browser, 'r101-perm-reject')
        try:
            await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.settle();
                await fixtures.offline();
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r101-perm-xp', true);
                await fixtures.api.sync.flushAccount();
                await fixtures.online();
            }""")
            reject_calls = 0

            async def reject_commit(route):
                nonlocal reject_calls
                if 'commit' in route.request.url.lower() and _has_update_write(route.request.post_data):
                    reject_calls += 1
                    await route.fulfill(
                        status=403,
                        content_type='application/json',
                        body=json.dumps({'error': {'code': 403, 'message': 'Missing or insufficient permissions.', 'status': 'PERMISSION_DENIED'}}),
                    )
                    return
                await route.fallback()

            await context.route('**/*', reject_commit)
            first = await page.evaluate("""async()=>{
                const result = await fixtures.api.sync.flushAccount();
                const second = await fixtures.api.sync.flushAccount();
                return { result, second, status: fixtures.api.session.getAccountStatus(), local: await fixtures.local(), user: await fixtures.remote() };
            }""")
            await context.unroute('**/*', reject_commit)
            assert reject_calls == 1, f'Expected single permanent rejection without retry loop, got {reject_calls}'
            assert first['result']['status'] == 'synced', first['result']
            assert first['second']['status'] == 'synced', first['second']
            assert first['status']['phase'] == 'ready' and first['status'].get('issue') == 'quarantine', first['status']
            quarantined = first['local']['metadata'].get('quarantined') or []
            assert any(item['id'] == 'r101-perm-xp' and item['reason'] == 'permanent_rejection' and item.get('errorCode') == 'permission-denied' for item in quarantined), quarantined
            assert first['user']['totalXp'] == 1000, first['user']

            valid = await page.evaluate("""async()=>{
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r101-after-perm', true);
                const result = await fixtures.settle();
                return { result, user: await fixtures.remote() };
            }""")
            assert valid['result']['status'] == 'synced' and valid['user']['totalXp'] == 1010, valid

            # Unrelated hydration safety guard: orphaned partial cloud account must STILL fail closed to phase='error'.
            response = await context.request.delete(f'{root}/users/{info["uid"]}', headers=headers)
            assert response.ok, await response.text()
            await page.reload()
            partial = await page.evaluate("""async()=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                await fixtures.setup('r101-perm-reject', false);
                try { await fixtures.hydrate(); return { blocked: false, phase: fixtures.api.session.getAccountStatus().phase }; }
                catch { return { blocked: true, phase: fixtures.api.session.getAccountStatus().phase }; }
            }""")
            assert partial['blocked'] and partial['phase'] == 'error', partial
            return 'Permanent permission-denied rejection quarantines once without retry loop, allows subsequent XP sync, and preserves fail-closed hydration on orphaned partial cloud accounts.'
        finally:
            await context.close()

    async def mixed_xp_and_concurrent_revision():
        context, page, _ = await account(browser, 'r101-mixed-xp')
        try:
            await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.settle();
                await fixtures.offline();
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r101-mixed-ambig-xp', true);
                await fixtures.api.sync.flushAccount();
                await fixtures.online();
            }""")

            async def drop_write_commit(route):
                if 'commit' in route.request.url.lower() and _has_update_write(route.request.post_data):
                    await route.fulfill(
                        status=503,
                        content_type='application/json',
                        body=json.dumps({'error': {'code': 503, 'message': 'Injected uncertain commit drop', 'status': 'UNAVAILABLE'}}),
                    )
                    return
                await route.fallback()

            await context.route('**/*', drop_write_commit)
            await page.evaluate("fixtures.api.sync.flushAccount()")
            await context.unroute('**/*', drop_write_commit)

            # Queue a second legitimate unattempted XP event before reload.
            await page.evaluate("""async()=>{
                await fixtures.offline();
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r101-mixed-valid-xp', true);
                await fixtures.online();
            }""")
            await page.reload()
            mixed = await page.evaluate("""async()=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                await fixtures.setup('r101-mixed-xp', false);
                await fixtures.hydrate();
                const afterHydrate = await fixtures.local();
                const status = fixtures.api.session.getAccountStatus();
                const flushResult = await fixtures.api.sync.flushAccount();
                return { status, afterHydrate, flushResult, local: await fixtures.local(), user: await fixtures.remote(), monthly: await fixtures.remote('monthly') };
            }""")
            assert mixed['status']['phase'] == 'ready' and mixed['status'].get('issue') == 'quarantine', mixed['status']
            q_ids = [item['id'] for item in (mixed['afterHydrate']['metadata'].get('quarantined') or [])]
            assert 'r101-mixed-ambig-xp' in q_ids and 'r101-mixed-valid-xp' not in q_ids, q_ids
            assert 'r101-mixed-valid-xp' in (mixed['afterHydrate']['metadata'].get('xpEvents') or {}), _meta_summary(mixed['afterHydrate']['metadata'])
            assert mixed['afterHydrate']['engagement']['state']['totalXp'] == 1010, mixed['afterHydrate']['engagement']['state']
            assert mixed['afterHydrate']['engagement']['state']['weeklyXp'] == 1010, mixed['afterHydrate']['engagement']['state']
            assert mixed['afterHydrate']['engagement']['state']['monthlyXp'] == 1010, mixed['afterHydrate']['engagement']['state']
            assert mixed['afterHydrate']['engagement']['state']['processedEvents'].get('r101-mixed-ambig-xp') is True, mixed['afterHydrate']['engagement']['state']['processedEvents']
            assert mixed['flushResult']['status'] == 'synced', mixed['flushResult']
            assert mixed['user']['totalXp'] == 1010 and mixed['monthly']['monthlyXp'] == 1010, (mixed['user'], mixed['monthly'])

            # Defect 2.2: Concurrent revision bump during permanent rejection must not leave stale 1020 projection.
            await page.evaluate("""async()=>{
                await fixtures.offline();
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r101-concurrent-perm-xp', true);
                await fixtures.api.sync.flushAccount();
                await fixtures.online();
            }""")

            async def bump_revision_then_reject(route):
                if 'commit' in route.request.url.lower() and _has_update_write(route.request.post_data):
                    await page.evaluate("""async()=>{
                        const db = await fixtures.api.storage.getProgressDatabase();
                        const tx = db.transaction('accountSync', 'readwrite'), done = fixtures.api.sync.idbDone(tx);
                        const meta = await fixtures.api.sync.idbResult(tx.objectStore('accountSync').get('active'));
                        meta.revision = 'peer-tab-bumped-' + crypto.randomUUID();
                        tx.objectStore('accountSync').put(meta);
                        await done;
                    }""")
                    await route.fulfill(
                        status=403,
                        content_type='application/json',
                        body=json.dumps({'error': {'code': 403, 'message': 'Permission denied', 'status': 'PERMISSION_DENIED'}}),
                    )
                    return
                await route.fallback()

            await context.route('**/*', bump_revision_then_reject)
            concurrent = await page.evaluate("""async()=>{
                const result = await fixtures.api.sync.flushAccount();
                return { result, local: await fixtures.local(), user: await fixtures.remote(), monthly: await fixtures.remote('monthly') };
            }""")
            await context.unroute('**/*', bump_revision_then_reject)
            assert concurrent['result']['status'] == 'synced', concurrent['result']
            assert concurrent['user']['totalXp'] == 1010 and concurrent['monthly']['monthlyXp'] == 1010, (concurrent['user'], concurrent['monthly'])
            for period, target in (concurrent['local']['metadata'].get('projections') or {}).items():
                assert target['totalXp'] <= 1010 and target['periodXp'] <= 1010, (period, target)
            return 'Mixed XP queue quarantines only ambiguous op while committing valid pending XP once; concurrent revision bump during permanent rejection never leaves inflated projections.'
        finally:
            await context.close()

    async def mixed_wallet_and_null_remote():
        # Part A (Defect 2.1): Quarantined coin grant + unattempted dependent purchase must not brick hydration.
        context, page, _ = await account(browser, 'r101-mixed-wallet', coins=20)
        try:
            await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.settle();
                await fixtures.offline();
                await fixtures.api.wallet.grantCoins('r101-mixed-grant', 25);
                await fixtures.api.sync.flushAccount();
                await fixtures.online();
            }""")

            async def drop_write_commit(route):
                if 'commit' in route.request.url.lower() and _has_update_write(route.request.post_data):
                    await route.fulfill(
                        status=503,
                        content_type='application/json',
                        body=json.dumps({'error': {'code': 503, 'message': 'Injected uncertain grant drop', 'status': 'UNAVAILABLE'}}),
                    )
                    return
                await route.fallback()

            await context.route('**/*', drop_write_commit)
            await page.evaluate("fixtures.api.sync.flushAccount()")
            await context.unroute('**/*', drop_write_commit)

            picked = await page.evaluate("""async()=>{
                await fixtures.offline();
                const item = fixtures.api.catalog.AVATAR_CATALOG.find(i => !i.retired && !i.comingSoon && !i.bundleItemIds && i.price === 35);
                if (!item) throw Error('Missing 35-coin avatar item');
                const bought = await fixtures.api.wallet.purchaseAvatarItem(item.id);
                if (!bought.ok) throw Error('Expected local purchase to succeed with 45 coins');
                await fixtures.api.wallet.equipAvatarItem(item.id);
                await fixtures.online();
                return { itemId: item.id, slot: item.slot };
            }""")
            await page.reload()
            recovered = await page.evaluate("""async()=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                await fixtures.setup('r101-mixed-wallet', false);
                await fixtures.hydrate();
                const status = fixtures.api.session.getAccountStatus();
                const afterHydrate = await fixtures.local();
                const flushResult = await fixtures.api.sync.flushAccount();
                return { status, afterHydrate, flushResult, wallet: await fixtures.remote('wallet') };
            }""")
            assert recovered['status']['phase'] == 'ready' and recovered['status'].get('issue') == 'quarantine', recovered['status']
            assert recovered['flushResult']['status'] == 'synced', recovered['flushResult']
            q_wallet = [item for item in (recovered['afterHydrate']['metadata'].get('quarantined') or []) if item['kind'] == 'wallet']
            assert any(item['id'] == 'r101-mixed-grant' for item in q_wallet) and any(item['id'].startswith('purchase:') for item in q_wallet), q_wallet
            assert not (recovered['afterHydrate']['metadata'].get('walletOps') or {}), _meta_summary(recovered['afterHydrate']['metadata'])
            assert recovered['afterHydrate']['wallet']['coins'] == 20 and recovered['wallet']['coins'] == 20, (recovered['afterHydrate']['wallet'], recovered['wallet'])
            assert picked['itemId'] not in recovered['afterHydrate']['wallet']['ownedItemIds'], recovered['afterHydrate']['wallet']
            assert recovered['afterHydrate']['wallet']['equipped'].get(picked['slot']) != picked['itemId'], recovered['afterHydrate']['wallet']['equipped']
            assert f"equipped.{picked['slot']}" not in (recovered['afterHydrate']['metadata'].get('intents') or {}), _meta_summary(recovered['afterHydrate']['metadata'])
            assert recovered['afterHydrate']['wallet']['processedCoinEvents'].get('r101-mixed-grant') is True, recovered['afterHydrate']['wallet']['processedCoinEvents']
        finally:
            await context.close()

        # Part B (Defect 2.3): Brand-new account with remote.wallet === null resets local wallet on quarantine.
        context, page, _ = await account(browser, 'r101-null-wallet', seed=False)
        try:
            picked = await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.offline();
                await fixtures.api.wallet.grantCoins('r101-null-grant', 50);
                const item = fixtures.api.catalog.AVATAR_CATALOG.find(i => !i.retired && !i.comingSoon && !i.bundleItemIds && i.price === 35);
                if (!item) throw Error('Missing 35-coin avatar item');
                const bought = await fixtures.api.wallet.purchaseAvatarItem(item.id);
                if (!bought.ok) throw Error('Expected local purchase to succeed');
                await fixtures.api.wallet.equipAvatarItem(item.id);
                await fixtures.api.sync.flushAccount();
                await fixtures.online();
                return { itemId: item.id, slot: item.slot };
            }""")

            async def drop_first_commit(route):
                if 'commit' in route.request.url.lower() and _has_update_write(route.request.post_data):
                    await route.fulfill(
                        status=503,
                        content_type='application/json',
                        body=json.dumps({'error': {'code': 503, 'message': 'Injected first-sync drop', 'status': 'UNAVAILABLE'}}),
                    )
                    return
                await route.fallback()

            await context.route('**/*', drop_first_commit)
            await page.evaluate("fixtures.api.sync.flushAccount()")
            await context.unroute('**/*', drop_first_commit)

            await page.reload()
            reset_state = await page.evaluate("""async()=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                await fixtures.setup('r101-null-wallet', false);
                await fixtures.hydrate();
                const status = fixtures.api.session.getAccountStatus();
                const afterHydrate = await fixtures.local();
                await fixtures.api.wallet.grantCoins('r101-null-after', 15);
                const nextSync = await fixtures.settle();
                return { status, afterHydrate, nextSync, wallet: await fixtures.remote('wallet') };
            }""")
            assert reset_state['status']['phase'] == 'ready' and reset_state['status'].get('issue') == 'quarantine', reset_state['status']
            assert reset_state['afterHydrate']['wallet']['coins'] == 0, reset_state['afterHydrate']['wallet']
            assert reset_state['afterHydrate']['wallet']['ownedItemIds'] == [], reset_state['afterHydrate']['wallet']
            assert reset_state['afterHydrate']['wallet']['equipped'].get(picked['slot']) != picked['itemId'], reset_state['afterHydrate']['wallet']['equipped']
            assert f"equipped.{picked['slot']}" not in (reset_state['afterHydrate']['metadata'].get('intents') or {}), _meta_summary(reset_state['afterHydrate']['metadata'])
            assert reset_state['nextSync']['status'] == 'synced' and reset_state['wallet']['coins'] == 15, (reset_state['nextSync'], reset_state['wallet'])
            return 'Mixed wallet queue cascade-quarantines unaffordable dependent purchase without bricking; brand-new null remote wallet resets cleanly and allows subsequent sync.'
        finally:
            await context.close()

    async def sdk_retry_preserves_attempted():
        # Defect 3.1: Attempt 1 write commit UNAVAILABLE followed by Attempt 2 pre-write FAILED_PRECONDITION
        # must NEVER wipe attempted markers.
        context, page, _ = await account(browser, 'r101-sdk-retry')
        try:
            await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.settle();
                await fixtures.offline();
                await fixtures.api.engagement.recordGrammarAnswerEngagement('r101-sdk-retry-xp', true);
                await fixtures.api.sync.flushAccount();
                await fixtures.online();
            }""")
            commit_503 = 0

            async def fail_503_then_400(route):
                nonlocal commit_503
                url = route.request.url.lower()
                if 'commit' in url and _has_update_write(route.request.post_data):
                    commit_503 += 1
                    await route.fulfill(
                        status=503,
                        content_type='application/json',
                        body=json.dumps({'error': {'code': 503, 'message': 'Injected uncertain Attempt 1 commit', 'status': 'UNAVAILABLE'}}),
                    )
                    return
                if commit_503 > 0 and 'batchget' in url:
                    await route.fulfill(
                        status=400,
                        content_type='application/json',
                        body=json.dumps({'error': {'code': 400, 'message': 'Injected Attempt 2 pre-write failure', 'status': 'FAILED_PRECONDITION'}}),
                    )
                    return
                await route.fallback()

            await context.route('**/*', fail_503_then_400)
            failed = await page.evaluate("""async()=>{
                const result = await fixtures.api.sync.flushAccount();
                return { result, local: await fixtures.local(), user: await fixtures.remote() };
            }""")
            await context.unroute('**/*', fail_503_then_400)
            assert commit_503 == 1, f'Expected 1 uncertain write commit, got {commit_503}'
            assert failed['result']['status'] == 'failed', failed['result']
            assert failed['local']['metadata'].get('attempted', {}).get('xp', {}).get('r101-sdk-retry-xp'), _meta_summary(failed['local']['metadata'])

            await page.reload()
            recovered = await page.evaluate("""async()=>{
                window.fixtures = await import('/checks/auth-first/fixtures.ts');
                await fixtures.setup('r101-sdk-retry', false);
                await fixtures.hydrate();
                const status = fixtures.api.session.getAccountStatus();
                const flushResult = await fixtures.api.sync.flushAccount();
                return { status, flushResult, local: await fixtures.local(), user: await fixtures.remote() };
            }""")
            assert recovered['status']['phase'] == 'ready' and recovered['status'].get('issue') == 'quarantine', recovered['status']
            assert recovered['flushResult']['status'] == 'synced' and recovered['user']['totalXp'] == 1000, (recovered['flushResult'], recovered['user'])
            assert any(item['id'] == 'r101-sdk-retry-xp' and item['reason'] == 'ambiguous_commit' for item in (recovered['local']['metadata'].get('quarantined') or [])), _meta_summary(recovered['local']['metadata'])
            return 'Uncertain Attempt 1 commit (503 UNAVAILABLE) followed by Attempt 2 pre-write 400 never clears attempted markers and quarantines safely on reload.'
        finally:
            await context.close()

    for number, name, operation in [
        (57, 'R1-01 pre-commit failure recovers and commits once', precommit_recovery),
        (58, 'R1-01 mid-flight interruption quarantines XP without bricking', midflight_xp_quarantine),
        (59, 'R1-01 wallet ambiguous earn and purchase quarantine symmetry', wallet_quarantine_symmetry),
        (60, 'R1-01 permanent rejection quarantines and preserves hydration guards', permanent_rejection_and_guards),
        (61, 'R1-01 mixed XP queue and concurrent revision projection rollback', mixed_xp_and_concurrent_revision),
        (62, 'R1-01 mixed wallet queue and null remote wallet quarantine', mixed_wallet_and_null_remote),
        (63, 'R1-01 SDK retry 503-then-400 preserves attempted markers', sdk_retry_preserves_attempted),
    ]:
        await run_case(number, name, operation)
