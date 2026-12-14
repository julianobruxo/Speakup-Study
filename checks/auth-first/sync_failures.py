"""Crash, interleaving and snapshot checks with actual browser/Firestore paths."""
import asyncio
import json


async def failure_checks(browser, account, run_case, project):
    async def crash_rotation():
        context,page,_=await account(browser,'contract-crash')
        try:
            first=await page.evaluate("""async()=>{await fixtures.hydrate();await fixtures.offline();await fixtures.api.engagement.recordGrammarAnswerEngagement('crash-original',true);await fixtures.api.sync.flushAccount();await fixtures.online();const db=await fixtures.api.storage.getProgressDatabase(),original=db.transaction.bind(db);db.transaction=function(names,mode,...rest){const tx=original(names,mode,...rest);if(mode==='readwrite'&&Array.from(tx.objectStoreNames).length===1&&Array.from(tx.objectStoreNames)[0]==='accountSync'){const get=tx.objectStore.bind(tx);tx.objectStore=function(name){const store=get(name),put=store.put.bind(store);store.put=function(value,...args){if(!('crash-original' in (value.xpEvents??{}))){tx.abort();throw Error('Injected ACK failure')}return put(value,...args)};return store}}return tx};let result;try{result=await fixtures.api.sync.flushAccount()}finally{db.transaction=original}return {result,local:await fixtures.local(),remote:await fixtures.remote()}}""")
            assert first['remote']['totalXp']==1010 and first['result']['status']=='failed',first['result']
            assert 'crash-original' in first['local']['metadata']['xpEvents'] and first['local']['metadata'].get('attempted',{}).get('xp',{}).get('crash-original'),first['local']['metadata']
            peer_context,peer,_=await account(browser,'contract-crash',seed=False)
            try:
                advanced=await peer.evaluate("""async()=>{await fixtures.hydrate();await fixtures.offline();for(let n=0;n<501;n++)await fixtures.api.engagement.recordGrammarAnswerEngagement('peer-rotate:'+n,true);await fixtures.api.sync.flushAccount();await fixtures.online();await fixtures.settle();return await fixtures.remote()}""")
                assert advanced['totalXp']==6020 and 'crash-original' not in advanced['processedEventIds'],advanced['totalXp']
            finally: await peer_context.close()
            stopped=await page.evaluate("async()=>{const result=await fixtures.api.sync.flushAccount();return {result,status:fixtures.api.session.getAccountStatus(),local:await fixtures.local(),remote:await fixtures.remote()}}")
            assert stopped['result']['status']=='synced' and stopped['status'].get('issue')=='quarantine',stopped
            assert stopped['remote']['totalXp']==6020 and stopped['local']['engagement']['state']['totalXp']==6020 and stopped['local']['engagement']['state']['monthlyXp']==6020,stopped
            assert 'crash-original' not in (stopped['local']['metadata'].get('xpEvents') or {}),stopped
            assert any(item['id']=='crash-original' and item['kind']=='xp' for item in (stopped['local']['metadata'].get('quarantined') or [])),stopped['local']['metadata']
            await page.reload()
            await page.evaluate("async()=>{window.fixtures=await import('/checks/auth-first/fixtures.ts');await fixtures.setup('contract-crash',false)}")
            recovered=await page.evaluate("async()=>{await fixtures.hydrate();const status=fixtures.api.session.getAccountStatus();await fixtures.api.engagement.recordGrammarAnswerEngagement('after-rotation',true);const next=await fixtures.settle();return {status,next,local:await fixtures.local(),remote:await fixtures.remote()}}")
            assert recovered['status']['phase']=='ready',recovered['status']
            assert recovered['next']['status']=='synced' and recovered['remote']['totalXp']==6030 and recovered['local']['engagement']['state']['totalXp']==6030,recovered
            assert any(item['id']=='crash-original' for item in (recovered['local']['metadata'].get('quarantined') or [])),recovered['local']['metadata']
            return 'Real commit plus aborted local ACK leaves durable attempt; after receipt rotation, ambiguous op is quarantined without re-credit, account hydrates to ready, and new XP syncs cleanly.'
        finally: await context.close()

    async def projections():
        context,page,info=await account(browser,'contract-projections')
        entered,release=asyncio.Event(),asyncio.Event()
        try:
            await page.evaluate('fixtures.hydrate()')
            month=await page.evaluate('fixtures.api.engagement.getMonthKey()')
            endpoint=f'http://127.0.0.1:18081/v1/projects/{project}/databases/(default)/documents/leaderboard_monthly/{month}/entries/{info["uid"]}?updateMask.fieldPaths=monthlyXp&updateMask.fieldPaths=totalXp'
            response=await context.request.patch(endpoint,headers={'Authorization':'Bearer owner'},data={'fields':{'monthlyXp':{'integerValue':'0'},'totalXp':{'integerValue':'0'}}})
            assert response.ok,await response.text()
            commits=0
            async def hold_second(route):
                nonlocal commits
                if 'commit' in route.request.url.lower():
                    payload=json.loads(route.request.post_data or '{}')
                    if any('update' in write for write in payload.get('writes',[])):
                        commits+=1
                        if commits==2: entered.set();await release.wait()
                await route.fallback()
            await context.route('**/*',hold_second)
            await page.evaluate("()=>{window.projectionFinished=false;window.projecting=(async()=>{await fixtures.api.engagement.updateLocalProfile('Projection','green','owl');return await fixtures.api.sync.flushAccount()})().then(result=>{window.projectionFinished=true;return result})}")
            await asyncio.wait_for(entered.wait(),20)
            pending=await page.evaluate("async()=>({done:projectionFinished,metadata:(await fixtures.local()).metadata})")
            assert not pending['done'] and not pending['metadata'].get('xpEvents') and pending['metadata'].get('projections'),pending
            release.set()
            result=await page.evaluate('projecting')
            assert result['status']=='synced',result
            assert await page.evaluate("async()=>(await fixtures.remote('monthly')).monthlyXp")==1000
            return 'After operation ACK and an empty XP queue, a real delayed leaderboard commit keeps durable projection targets until catch-up completes.'
        finally: release.set();await context.close()

    async def snapshot_race():
        context,page,_=await account(browser,'contract-snapshot-race')
        entered,release=asyncio.Event(),asyncio.Event()
        peer_context,peer,_=await account(browser,'contract-snapshot-race',seed=False)
        try:
            once=True
            async def hold_wallet(route):
                nonlocal once
                if once and 'batchget' in route.request.url.lower() and '/wallet/avatar' in (route.request.post_data or ''):
                    once=False;entered.set();await release.wait()
                await route.fallback()
            await context.route('**/*',hold_wallet)
            await page.evaluate('()=>{window.racingHydration=fixtures.hydrate()}')
            await asyncio.wait_for(entered.wait(),20)
            await peer.evaluate("fixtures.atomicProfileWallet('Version 600',600)")
            release.set();await page.evaluate('racingHydration')
            local=await page.evaluate('fixtures.local()')
            assert local['engagement']['profile']['displayName']=='Version 600' and local['wallet']['coins']==600,(local['engagement']['profile'],local['wallet']['coins'])
            return 'Remote atomic profile/wallet update between document reads triggers transaction verification/retry; only a coherent version is installed.'
        finally: release.set();await peer_context.close();await context.close()

    async def cancelled_hydration():
        context,page,_=await account(browser,'contract-cancel')
        entered,release=asyncio.Event(),asyncio.Event()
        try:
            await page.evaluate("async()=>{await fixtures.hydrate();await fixtures.offline();await fixtures.api.wallet.grantCoins('preserve-on-cancel',7);await fixtures.api.sync.flushAccount();await fixtures.online();const uid=fixtures.api.session.captureAccount().uid;fixtures.api.session.endAccount();fixtures.api.session.beginAccount(uid)}")
            once=True
            async def hold_read(route):
                nonlocal once
                if once and 'batchget' in route.request.url.lower():once=False;entered.set();await release.wait()
                await route.fallback()
            await context.route('**/*',hold_read)
            await page.evaluate('()=>{window.cancelled=fixtures.hydrate().then(()=>true,()=>false)}')
            await asyncio.wait_for(entered.wait(),20)
            await page.evaluate('fixtures.api.auth.signOutAccount(100)')
            assert await page.evaluate('fixtures.api.session.getAccountStatus().phase')=='signed_out'
            await page.evaluate("async()=>{await fixtures.setup('contract-after-cancel');await fixtures.hydrate()}")
            release.set();assert not await page.evaluate('cancelled')
            current=await page.evaluate('fixtures.local()')
            assert current['wallet']['coins']==500 and 'preserve-on-cancel' not in current['metadata'].get('walletOps',{})
            prior=await page.evaluate("async()=>{await fixtures.api.auth.signOutAccount();await fixtures.setup('contract-cancel',false);await fixtures.hydrate();return await fixtures.local()}")
            assert prior['wallet']['coins']==507 and 'preserve-on-cancel' in prior['metadata']['walletOps']
            return 'Cancelling a real paused hydration invalidates its generation before install; another account opens without leakage and the first UID retains pending coins.'
        finally: release.set();await context.close()

    async def concurrent_ack():
        context,page,_=await account(browser,'contract-ack-tabs')
        try:
            await page.evaluate('fixtures.hydrate()')
            peer=await context.new_page();await peer.goto('http://127.0.0.1:15174/__account-check')
            await peer.evaluate("async()=>{window.fixtures=await import('/checks/auth-first/fixtures.ts');await fixtures.setup('contract-ack-tabs',false);await fixtures.hydrate()}")
            await page.evaluate("async()=>{await fixtures.offline();await fixtures.api.wallet.grantCoins('first-ack',5);await fixtures.api.sync.flushAccount();await fixtures.online()}")
            await asyncio.gather(page.evaluate('fixtures.api.sync.flushAccount()'),peer.evaluate("fixtures.api.wallet.grantCoins('new-during-ack',7)"))
            result=await peer.evaluate("async()=>{await fixtures.settle();return {local:await fixtures.local(),remote:await fixtures.remote('wallet')}}")
            assert result['remote']['coins']==512 and not result['local']['metadata'].get('walletOps'),result['remote']
            return 'Two tabs mutate and ACK against the shared real IndexedDB journal; newer work survives and both rewards converge once.'
        finally: await context.close()

    async def overlapping_bundles():
        for peer_item,expected in [('special-ninja-vento',280),('hair-ninja-vento',292)]:
            context,page,_=await account(browser,'contract-bundle-'+peer_item)
            peer_context,peer,_=await account(browser,'contract-bundle-'+peer_item,seed=False)
            try:
                for target,item in [(page,'special-ninja-vento'),(peer,peer_item)]:
                    await target.evaluate("async item=>{await fixtures.hydrate();await fixtures.offline();await fixtures.queueHistoricalPurchase(item);await fixtures.api.sync.flushAccount()}",item)
                await peer.evaluate('fixtures.online()');await peer.evaluate('fixtures.settle()')
                result=await page.evaluate("async()=>{await fixtures.online();const uid=fixtures.api.session.captureAccount().uid;fixtures.api.session.endAccount();fixtures.api.session.beginAccount(uid);await fixtures.hydrate();const result=await fixtures.settle();return {result,wallet:await fixtures.remote('wallet')}}")
                assert result['result']['status']=='synced' and result['wallet']['lifetimeCoinsSpent']==expected,result
                assert len(result['wallet']['ownedItemIds'])==4,result
            finally: await peer_context.close();await context.close()
        context,page,_=await account(browser,'contract-distinct')
        peer_context,peer,_=await account(browser,'contract-distinct',seed=False)
        try:
            for target,price in [(page,35),(peer,40)]:
                await target.evaluate("async price=>{await fixtures.hydrate();await fixtures.offline();const item=fixtures.api.catalog.AVATAR_CATALOG.find(i=>!i.retired&&!i.comingSoon&&i.price===price);await fixtures.api.wallet.purchaseAvatarItem(item.id);await fixtures.api.sync.flushAccount()}",price)
            await peer.evaluate('fixtures.online()');await peer.evaluate('fixtures.settle()')
            result=await page.evaluate("async()=>{await fixtures.online();await fixtures.settle();return await fixtures.remote('wallet')}")
            assert result['lifetimeCoinsSpent']==75 and len(result['ownedItemIds'])==2,result
        finally: await peer_context.close();await context.close()
        return 'Identical bundles debit 280 once; prior 60-coin component plus discounted missing pieces totals 292; distinct real purchases both debit.'

    async def historical_markers():
        context,page,_=await account(browser,'contract-historical')
        try:
            result=await page.evaluate("""async()=>{await fixtures.hydrate();let blocked=false;try{await fixtures.api.wallet.completeStarterMission('mission-google-signin')}catch{blocked=true}await fixtures.api.wallet.updateAvatarBase('skinTone','light');return {blocked,local:await fixtures.local()}}""")
            assert result['blocked'] and result['local']['wallet']['lifetimeCoinsEarned']==500,result
            return 'Missing historical markers neither infer prior payment from totals nor pay again, including embedded first-avatar rewards.'
        finally: await context.close()

    async def chunk_funding():
        context,page,_=await account(browser,'contract-funding',coins=0)
        try:
            result=await page.evaluate("""async()=>{await fixtures.hydrate();await fixtures.offline();for(let n=0;n<120;n++)await fixtures.api.wallet.grantCoins('fund:'+n,5);for(const price of [350,220]){const item=fixtures.api.catalog.AVATAR_CATALOG.find(i=>!i.retired&&!i.comingSoon&&i.price===price);if(!item)throw Error('Missing price fixture');const bought=await fixtures.api.wallet.purchaseAvatarItem(item.id);if(!bought.ok)throw Error('Local purchase failed')}await fixtures.api.sync.flushAccount();await fixtures.online();const result=await fixtures.settle();return {result,wallet:await fixtures.remote('wallet')}}""")
            assert result['result']['status']=='synced' and result['wallet']['coins']==30 and result['wallet']['lifetimeCoinsSpent']==570,result
            return 'Coin-delta-limited chunks defer unaffordable purchases until their pending coin grants commit, then converge to 600 earned / 570 spent.'
        finally: await context.close()

    async def invalid_projection():
        for kind in ('weekly','monthly'):
            context,page,info=await account(browser,'contract-invalid-'+kind)
            try:
                period=await page.evaluate('fixtures.api.engagement.getWeekKey()' if kind=='weekly' else 'fixtures.api.engagement.getMonthKey()')
                endpoint=f'http://127.0.0.1:18081/v1/projects/{project}/databases/(default)/documents/leaderboard_{kind}/{period}/entries/{info["uid"]}'
                if kind=='weekly': fields={'totalXp':{'integerValue':'10'},'weeklyXp':{'integerValue':'10'},'weekKey':{'stringValue':period},'updatedAt':{'stringValue':'2026-01-01'}}
                else: fields={'displayName':{'stringValue':'Invalid'},'avatarId':{'stringValue':'owl'},'avatarTone':{'stringValue':'green'},'totalXp':{'integerValue':'10'},'monthlyXp':{'integerValue':'10'},'monthKey':{'stringValue':period},'updatedAt':{'stringValue':'2026-01-01'}}
                response=await context.request.patch(endpoint,headers={'Authorization':'Bearer owner'},data={'fields':fields})
                assert response.ok,await response.text()
                blocked=await page.evaluate("async()=>{try{await fixtures.hydrate();return false}catch{return fixtures.api.session.getAccountStatus().phase==='error'}}")
                assert blocked,kind
            finally: await context.close()
        return 'Invalid weekly visual data and missing monthly timestamp are errors, not missing documents or installable defaults.'

    async def legacy_without_journal():
        for family in ('engagement','wallet'):
            context,page,_=await account(browser,'contract-legacy-'+family)
            try:
                result=await page.evaluate("""async family=>{await fixtures.hydrate();const db=await fixtures.api.storage.getProgressDatabase();const stores=['engagement','avatarWallet','accountSync'];const tx=db.transaction(stores,'readwrite'),done=fixtures.api.sync.idbDone(tx);const [engagement,wallet,metadata]=await Promise.all([fixtures.api.sync.idbResult(tx.objectStore('engagement').get('local-player')),fixtures.api.sync.idbResult(tx.objectStore('avatarWallet').get('local-player')),fixtures.api.sync.idbResult(tx.objectStore('accountSync').get('active'))]);if(family==='engagement'){engagement.state.totalXp+=30;engagement.state.weeklyXp+=30;tx.objectStore('engagement').put(engagement)}else{wallet.coins+=30;wallet.lifetimeCoinsEarned+=30;tx.objectStore('avatarWallet').put(wallet)}metadata.pending[family]='legacy-no-journal';metadata.revision='legacy-no-journal';tx.objectStore('accountSync').put(metadata);await done;const before=await fixtures.local();const uid=fixtures.api.session.captureAccount().uid;fixtures.api.session.endAccount();fixtures.api.session.beginAccount(uid);let blocked=false;try{await fixtures.hydrate()}catch{blocked=true}return {blocked,before,after:await fixtures.local(),status:fixtures.api.session.getAccountStatus().phase}}""",family)
                assert result['blocked'] and result['status']=='error' and result['before']==result['after'],family
            finally: await context.close()
        return 'Legacy pending totals without an operation journal remain byte-for-byte intact and blocked; neither inferred replay nor silent rollback is allowed.'

    for number,name,operation in [(25,'F2 crash and rotated receipts',crash_rotation),(26,'F2 projection catch-up',projections),(27,'Snapshot atomic update interleaving',snapshot_race),(28,'F6 hydration cancellation',cancelled_hydration),(29,'F2 concurrent tab ACK',concurrent_ack),(30,'F5 bundles and distinct purchases',overlapping_bundles),(31,'F2b historical marker policy',historical_markers),(32,'F2 wallet chunk funding',chunk_funding),(33,'Snapshot invalid projections',invalid_projection),(34,'Legacy pending state without journal',legacy_without_journal)]:
        await run_case(number,name,operation)
