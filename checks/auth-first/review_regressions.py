"""R1-R3: projection durability, UI escape and SRS warning interleavings."""
import asyncio


async def review_regressions(browser, account, run_case, base, project):
    headers = {'Authorization': 'Bearer owner'}
    root = f'http://127.0.0.1:18081/v1/projects/{project}/databases/(default)/documents'

    async def weekly_document(context, page, uid):
        week = await page.evaluate('fixtures.api.engagement.getWeekKey()')
        endpoint = f'{root}/leaderboard_weekly/{week}/entries/{uid}'
        response = await context.request.patch(endpoint, headers=headers, data={'fields': {
            'displayName': {'stringValue': 'Perfil PC'}, 'avatarId': {'stringValue': 'owl'},
            'avatarTone': {'stringValue': 'green'}, 'weekKey': {'stringValue': week},
            'weeklyXp': {'integerValue': '1000'}, 'totalXp': {'integerValue': '1000'},
            'updatedAt': {'stringValue': '2026-01-01'},
        }})
        assert response.ok, await response.text()
        return endpoint

    async def missing_projections():
        for kind in ('weekly', 'monthly'):
            context, page, info = await account(browser, 'review-missing-'+kind)
            try:
                week = await page.evaluate('fixtures.api.engagement.getWeekKey()')
                month = await page.evaluate('fixtures.api.engagement.getMonthKey()')
                period = week if kind == 'weekly' else month
                endpoint = f'{root}/leaderboard_{kind}/{period}/entries/{info["uid"]}'
                if kind == 'monthly':
                    await weekly_document(context, page, info['uid'])
                    await page.evaluate('fixtures.hydrate()')
                    response = await context.request.delete(endpoint, headers=headers)
                    assert response.ok, await response.text()
                    await page.evaluate("()=>{const uid=fixtures.api.session.captureAccount().uid;fixtures.api.session.endAccount();fixtures.api.session.beginAccount(uid)}")
                result = await page.evaluate("""async()=>{await fixtures.hydrate();const local=await fixtures.local();const result=await fixtures.api.sync.flushAccount();return {local,result}}""")
                target = result['local']['metadata'].get('projections', {}).get(f'{kind}:{period}')
                assert target and target['periodXp'] == 1000, (kind, result['local']['metadata'])
                assert not result['local']['metadata'].get('xpEvents') and not result['local']['metadata'].get('walletOps')
                response = await context.request.get(endpoint, headers=headers)
                assert response.ok, (kind, await response.text())
                data = (await response.json())['fields']
                assert int(data[kind+'Xp']['integerValue']) == 1000 and result['result']['status'] == 'synced', (kind, data, result['result'])
            finally:
                await context.close()
        return 'Hydration reconstructs missing weekly/monthly targets with empty operation queues and flush publishes the known 1000 XP before reporting synced.'

    async def projection_crash():
        context, page, info = await account(browser, 'review-projection-crash')
        try:
            await weekly_document(context, page, info['uid'])
            await page.evaluate('fixtures.hydrate()')
            month = await page.evaluate('fixtures.api.engagement.getMonthKey()')
            endpoint = f'{root}/leaderboard_monthly/{month}/entries/{info["uid"]}'
            response = await context.request.patch(endpoint+'?updateMask.fieldPaths=monthlyXp&updateMask.fieldPaths=totalXp', headers=headers,
                data={'fields': {'monthlyXp': {'integerValue': '0'}, 'totalXp': {'integerValue': '0'}}})
            assert response.ok, await response.text()
            first = await page.evaluate("""async()=>{
                const db=await fixtures.api.storage.getProgressDatabase();
                const seed=db.transaction('accountSync','readwrite'),seedDone=fixtures.api.sync.idbDone(seed);
                const metadata=await fixtures.api.sync.idbResult(seed.objectStore('accountSync').get('active'));
                metadata.xpEvents={};metadata.pending.progress='projection-catchup';metadata.revision=crypto.randomUUID();
                seed.objectStore('accountSync').put(metadata);await seedDone;
                const original=db.transaction.bind(db);let aborted=false;
                db.transaction=function(names,mode,...rest){const tx=original(names,mode,...rest);
                  if(mode==='readwrite'&&tx.objectStoreNames.length===1&&tx.objectStoreNames[0]==='accountSync'){
                    const get=tx.objectStore.bind(tx);tx.objectStore=function(name){const store=get(name),put=store.put.bind(store);
                      store.put=function(value,...args){if(!value.pending.progress){aborted=true;tx.abort();throw Error('Injected crash before projection ACK')}return put(value,...args)};return store};
                  }return tx};
                let result;try{result=await fixtures.api.sync.flushAccount()}finally{db.transaction=original}
                return {aborted,result,local:await fixtures.local(),remote:await fixtures.remote('monthly')};
            }""")
            assert first['aborted'] and first['result']['status'] == 'failed' and first['remote']['monthlyXp'] == 500, first['result']
            await page.reload()
            restored = await page.evaluate("""async()=>{window.fixtures=await import('/checks/auth-first/fixtures.ts');await fixtures.setup('review-projection-crash',false);const before=await fixtures.local();await fixtures.hydrate();const hydrated=await fixtures.local();const result=await fixtures.api.sync.flushAccount();return {before,hydrated,result,remote:await fixtures.remote('monthly')}}""")
            target = restored['before']['metadata'].get('projections', {}).get('monthly:'+month)
            assert target and target['periodXp'] == 1000, restored['before']['metadata']
            assert restored['hydrated']['engagement']['state']['monthlyXp'] == 1000, restored['hydrated']['engagement']['state']['monthlyXp']
            assert restored['result']['status'] == 'synced' and restored['remote']['monthlyXp'] == 1000, restored['result']
            return 'A real 500-XP commit followed by aborted local ACK and page reload preserves the pre-send 1000-XP target and publishes the remaining 500.'
        finally:
            await context.close()

    async def retry_cancel_ui():
        context, page, info = await account(browser, 'review-retry-cancel')
        network = page.test_network
        try:
            before = await page.evaluate("""async()=>{await fixtures.hydrate();await fixtures.offline();await fixtures.api.wallet.grantCoins('retry-cancel-pending',7);await fixtures.api.sync.flushAccount();await fixtures.online();return await fixtures.local()}""")
            srs_endpoint = f'{root}/users/{info["uid"]}/srs/intro'
            response = await context.request.patch(srs_endpoint, headers=headers, data={'fields': {'invalidFixture': {'booleanValue': True}}})
            assert response.ok, await response.text()
            await page.goto(base+'/login')
            await page.get_by_role('button', name='Tentar carregar novamente', exact=True).wait_for()
            response = await context.request.patch(srs_endpoint, headers=headers, data={'fields': {
                'schemaVersion': {'integerValue': '1'}, 'items': {'mapValue': {'fields': {}}}, 'updatedAt': {'stringValue': '2026-01-01'},
            }})
            assert response.ok, await response.text()
            network['pattern'] = 'batchget'; network['pause_next'] = True
            await page.get_by_role('button', name='Tentar carregar novamente', exact=True).click()
            await asyncio.wait_for(network['entered'].wait(), 20)
            await page.evaluate("""async()=>{const session=await import('/src/services/progress/accountSession.ts');const sync=await import('/src/services/firebase/accountSync.ts');window.stalledHydration=sync.hydrateAccount(session.getAccountStatus().context).then(()=>true,()=>false)}""")
            cancel = page.get_by_role('button', name='Cancelar e trocar de conta', exact=True)
            assert await cancel.is_enabled(), 'Cancel must remain enabled while the real hydration retry is stalled.'
            await cancel.click()
            await page.locator('.login-email').wait_for(timeout=10000)
            await page.get_by_role('button', name='Criar conta', exact=True).click()
            await page.locator('#login-email').fill('review-cancel-new@example.test')
            await page.locator('#login-password').fill('Local-check-123!')
            await page.locator('.login-email-submit').click()
            await page.locator('.app-shell').wait_for(timeout=20000)
            current = await page.evaluate("async()=>{window.fixtures=await import('/checks/auth-first/fixtures.ts');return {uid:fixtures.api.session.captureAccount().uid,local:await fixtures.local()}}")
            assert current['uid'] != info['uid'] and current['local']['wallet']['coins'] == 0, current['uid']
            network['release'].set()
            assert not await page.evaluate('stalledHydration'), 'The cancelled hydration must reject after its held read resumes.'
            await page.wait_for_function("async()=>{const s=fixtures.api.session.getAccountStatus();return s.phase==='ready'&&s.context?.uid===fixtures.services().auth.currentUser?.uid}")
            prior = await page.evaluate("""async uid=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('practice-progress:uid:'+uid);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});const tx=db.transaction(['avatarWallet','accountSync'],'readonly');const done=fixtures.api.sync.idbDone(tx);const [wallet,metadata]=await Promise.all([fixtures.api.sync.idbResult(tx.objectStore('avatarWallet').get('local-player')),fixtures.api.sync.idbResult(tx.objectStore('accountSync').get('active'))]);await done;db.close();return {wallet,metadata}}""", info['uid'])
            assert prior['wallet'] == before['wallet'] and prior['metadata']['walletOps']['retry-cancel-pending'] == before['metadata']['walletOps']['retry-cancel-pending'], prior
            return 'Actual LoginPage retry is paused on a real Firestore read; cancel remains clickable, signs out immediately, and a new account enters while the first UID keeps its pending wallet journal.'
        finally:
            network['release'].set()
            await context.close()

    async def srs_concurrent_warning():
        context, page, _ = await account(browser, 'review-srs-concurrent')
        network = page.test_network
        try:
            await page.evaluate('fixtures.hydrate()')
            peer = await context.new_page()
            await peer.goto(base+'/__account-check')
            await peer.evaluate("async()=>{window.fixtures=await import('/checks/auth-first/fixtures.ts');await fixtures.setup('review-srs-concurrent',false);await fixtures.hydrate()}")
            await page.evaluate("""async()=>{await fixtures.offline();const db=await fixtures.api.storage.getProgressDatabase();const tx=fixtures.api.metadata.progressTransaction(db,'srsItems','readwrite'),done=fixtures.api.sync.idbDone(tx);for(let n=0;n<701;n++)tx.objectStore('srsItems').put(fixtures.api.srs.computeNextSrsRecord(undefined,{itemId:'r3:'+n,kind:'grammar',topicOrSetId:'test',correct:true}));await done;await fixtures.api.engagement.recordGrammarAnswerEngagement('r3-xp',true);await fixtures.api.wallet.grantCoins('r3-first',5);await fixtures.api.sync.flushAccount();await fixtures.online()}""")
            network['pause_next'] = True
            await page.evaluate('()=>{window.r3Sync=fixtures.api.sync.flushAccount()}')
            await asyncio.wait_for(network['entered'].wait(), 20)
            await peer.evaluate("fixtures.api.wallet.grantCoins('r3-newer',7)")
            network['release'].set()
            result = await page.evaluate("async()=>{const result=await r3Sync;return {result,status:fixtures.api.session.getAccountStatus(),local:await fixtures.local(),user:await fixtures.remote(),wallet:await fixtures.remote('wallet')}}")
            assert result['result']['status'] == 'partial_pending' and '700' in result['result'].get('message',''), result['result']
            assert '700' in result['status'].get('message','') and result['local']['metadata']['pending'].get('srs'), result['status']
            assert len(result['local']['srs']) == 701 and result['user']['totalXp'] == 1010 and result['wallet']['coins'] == 505, (len(result['local']['srs']),result['user']['totalXp'],result['wallet']['coins'])
            assert 'r3-newer' in result['local']['metadata']['walletOps'], result['local']['metadata']
            final = await peer.evaluate("async()=>{const result=await fixtures.api.sync.flushAccount();return {result,local:await fixtures.local(),wallet:await fixtures.remote('wallet')}}")
            assert final['wallet']['coins'] == 512 and len(final['local']['srs']) == 701 and '700' in final['result'].get('message',''), final['result']
            assert 'r3-newer' not in final['local']['metadata'].get('walletOps',{})
            return 'A held real commit plus a second-tab wallet mutation preserves the 700-item warning, all 701 local SRS items and the newer journal; the next ACK converges to 512 coins.'
        finally:
            network['release'].set()
            await context.close()

    for number, name, operation in [(35,'R1 missing projection reconstruction',missing_projections),(36,'R1 projection crash before ACK',projection_crash),(37,'R2 UI retry then emergency cancel',retry_cancel_ui),(38,'R3 SRS capacity with newer cross-tab work',srs_concurrent_warning)]:
        await run_case(number, name, operation)
