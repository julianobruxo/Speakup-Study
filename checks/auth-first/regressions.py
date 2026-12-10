"""Contract regressions: real browser storage, locks and demo Firestore only."""
import asyncio


async def contract_checks(browser, account, run_case, base, project, allow_local):
    from page_flows import admitted_page_flows
    await run_case(18,'F4 actual page admissions',lambda: admitted_page_flows(browser,account))
    async def storage_logout():
        context, page, _ = await account(browser, 'contract-storage')
        try:
            result = await page.evaluate("""async () => {
                await fixtures.hydrate(); await fixtures.offline();
                await fixtures.api.wallet.grantCoins('pending-storage', 5);
                const original=Storage.prototype.setItem;
                Storage.prototype.setItem=function(k,v){if(this===sessionStorage)throw new DOMException('disabled','QuotaExceededError');return original.call(this,k,v)};
                try {const result=await fixtures.api.auth.signOutAccount(100);return {result,user:fixtures.services().auth.currentUser,status:fixtures.api.session.getAccountStatus()};}
                finally {Storage.prototype.setItem=original;}
            }""")
            assert result['user'] is None and result['status']['phase']=='signed_out', result
            await page.evaluate('fixtures.online()')
            await page.add_init_script("const original=Storage.prototype.getItem;Storage.prototype.getItem=function(k){if(this===sessionStorage)throw new DOMException('disabled','SecurityError');return original.call(this,k)};Storage.prototype.removeItem=function(){throw new DOMException('disabled','SecurityError')}")
            await page.goto(base+'/login'); await page.locator('.login-email').wait_for()
            await page.get_by_role('button',name='Criar conta',exact=True).click()
            await page.locator('#login-email').fill('storage-disabled@example.test')
            await page.locator('#login-password').fill('Local-check-123!')
            await page.locator('.login-email-submit').click()
            await page.locator('.app-shell').wait_for()
            return 'Confirmed logout survives optional storage failure; real email signup and server hydration work with session storage unavailable.'
        finally: await context.close()

    async def error_escape():
        context,page,_=await account(browser,'contract-escape')
        try:
            result=await page.evaluate("""async()=>{const ctx=fixtures.api.session.getAccountStatus().context;fixtures.api.session.setAccountPhase(ctx,'error','blocked');const auth=fixtures.services().auth,old=auth.signOut;auth.signOut=async()=>{throw Error('provider')};let first;try{first=await fixtures.api.auth.signOutAccount(100)}finally{auth.signOut=old}const blocked=fixtures.api.session.getAccountStatus().phase;const last=await fixtures.api.auth.signOutAccount(100);return {first,blocked,last,status:fixtures.api.session.getAccountStatus()}}""")
            assert result['blocked']=='error' and result['status']['phase']=='signed_out',result
            return 'Unhydrated error account stays blocked after provider failure and can escape.'
        finally: await context.close()

    async def atomic_reward():
        context,page,_=await account(browser,'contract-atomic')
        try:
            result=await page.evaluate("""async()=>{await fixtures.hydrate();await fixtures.offline();const before=await fixtures.local();const db=await fixtures.api.storage.getProgressDatabase();const original=db.transaction.bind(db);let aborted=false;db.transaction=function(names,mode,...rest){const tx=original(names,mode,...rest);if(mode==='readwrite'&&Array.from(tx.objectStoreNames).includes('engagement')&&Array.from(tx.objectStoreNames).includes('avatarWallet')){const get=tx.objectStore.bind(tx);tx.objectStore=function(name){const store=get(name);if(name==='avatarWallet'){store.put=()=>{aborted=true;tx.abort();throw Error('injected abort')}}return store}}return tx};let rejected=false;try{await fixtures.api.engagement.recordGameRoundEngagement('atomic','vocabulary',20,1)}catch{rejected=true}finally{db.transaction=original}const failed=await fixtures.local();await fixtures.api.engagement.recordGameRoundEngagement('atomic','vocabulary',20,1);await fixtures.api.engagement.recordGameRoundEngagement('atomic','vocabulary',20,1);return {aborted,rejected,before,failed,after:await fixtures.local()}}""")
            assert result['aborted'] and result['rejected'],result
            assert result['failed']==result['before'],result
            after=result['after'];assert after['engagement']['state']['totalXp']==1020,result
            assert after['metadata']['pending'].get('engagement') and after['metadata']['pending'].get('wallet'),result
            assert 'coin:memory:atomic' in after['metadata']['walletOps'],result
            assert after['wallet']['coins']==506 and len(after['metadata']['walletOps'])==2,result
            return 'Aborting combined production transaction changes neither family; retry grants once with original IDs.'
        finally: await context.close()

    async def chunk_receipts():
        context,page,_=await account(browser,'contract-chunks')
        try:
            result=await page.evaluate("""async()=>{await fixtures.hydrate();await fixtures.offline();for(let n=0;n<551;n++){await fixtures.api.engagement.recordGrammarAnswerEngagement('bulk-xp:'+n,true);await fixtures.api.wallet.grantCoins('bulk-wallet:'+n,1)}await fixtures.online();const result=await fixtures.settle();await fixtures.api.sync.flushAccount();return {result,user:await fixtures.remote(),wallet:await fixtures.remote('wallet'),local:await fixtures.local()}}""")
            assert result['result']['status']=='synced' and result['user']['totalXp']==6510,result
            assert result['wallet']['lifetimeCoinsEarned']==1051,result
            assert not result['local']['metadata'].get('xpEvents') and not result['local']['metadata'].get('walletOps'),result
            return '551 XP events and 551 wallet receipts converge without replay after receipt rotation.'
        finally: await context.close()

    async def permanent_marker():
        context,page,_=await account(browser,'contract-marker',seed=False)
        try:
            result=await page.evaluate("""async()=>{await fixtures.hydrate();await fixtures.offline();await fixtures.api.wallet.completeStarterMission('mission-google-signin');for(let n=0;n<510;n++)await fixtures.api.wallet.grantCoins('rotate:'+n,1);await fixtures.online();await fixtures.settle();return await fixtures.remote('wallet')}""")
            assert 'starter:mission-google-signin' in result['processedCoinEventIds'],result
            other_context,other,_=await account(browser,'contract-marker',seed=False)
            try:
                after=await other.evaluate("async()=>{await fixtures.hydrate();await fixtures.api.wallet.completeStarterMission('mission-google-signin');await fixtures.settle();return await fixtures.remote('wallet')}")
                assert after['lifetimeCoinsEarned']==560,after
            finally: await other_context.close()
            return 'One-time marker survives >500 receipts and a new device without repeat payment.'
        finally: await context.close()

    async def purchase_overlap():
        for balance in (500,35):
            context,page,_=await account(browser,'contract-buy-'+str(balance),coins=balance)
            other_context,other,_=await account(browser,'contract-buy-'+str(balance),seed=False)
            try:
                for target in (page,other):
                    await target.evaluate("async()=>{await fixtures.hydrate();await fixtures.offline();const item=fixtures.api.catalog.AVATAR_CATALOG.find(i=>!i.retired&&!i.comingSoon&&i.price===35);window.purchaseItem=item;await fixtures.api.wallet.purchaseAvatarItem(item.id)}")
                await other.evaluate('fixtures.online()');await other.evaluate('fixtures.settle()')
                result=await page.evaluate("async()=>{await fixtures.online();const uid=fixtures.api.session.captureAccount().uid;fixtures.api.session.endAccount();fixtures.api.session.beginAccount(uid);await fixtures.hydrate();const result=await fixtures.settle();return {result,wallet:await fixtures.remote('wallet')}}")
                assert result['result']['status']=='synced' and result['wallet']['lifetimeCoinsSpent']==35,result
                assert len(result['wallet']['ownedItemIds'])==1,result
            finally: await other_context.close();await context.close()
        return 'Two real devices purchasing the same item debit once, including balance for only one purchase.'

    async def srs_isolation():
        for count in (700,701,850):
            context,page,_=await account(browser,'contract-srs-'+str(count))
            try:
                result=await page.evaluate("""async count=>{await fixtures.hydrate();await fixtures.offline();const db=await fixtures.api.storage.getProgressDatabase();const tx=fixtures.api.metadata.progressTransaction(db,'srsItems','readwrite');const done=fixtures.api.sync.idbDone(tx);for(let n=0;n<count;n++)tx.objectStore('srsItems').put(fixtures.api.srs.computeNextSrsRecord(undefined,{itemId:'cap:'+n,kind:'grammar',topicOrSetId:'test',correct:true}));await done;await fixtures.api.engagement.recordGrammarAnswerEngagement('cap-xp',true);await fixtures.api.wallet.grantCoins('cap-coins',5);await fixtures.api.engagement.updateLocalProfile('Capacity','green','owl');await fixtures.online();const result=await fixtures.api.sync.flushAccount();return {result,status:fixtures.api.session.getAccountStatus(),local:await fixtures.local(),user:await fixtures.remote(),wallet:await fixtures.remote('wallet'),srs:await fixtures.remote('srs')}}""",count)
                assert result['user']['totalXp']==1010 and result['user']['displayName']=='Capacity' and result['wallet']['coins']==505,result
                assert len(result['local']['srs'])==count,result
                if count>700:
                    assert result['result']['status']=='partial_pending' and result['local']['metadata']['pending'].get('srs'),result
                    assert '700' in result['result'].get('message','') and '700' in result['status'].get('message',''),result
                else: assert len(result['srs']['items'])==700,result
            finally: await context.close()
        return '700/701/850 SRS capacity preserves local records and lets XP, wallet and profile advance.'

    async def orphan_snapshot():
        context,page,info=await account(browser,'contract-orphan',seed=False)
        try:
            week=await page.evaluate('fixtures.api.engagement.getWeekKey()')
            response=await context.request.patch(f'http://127.0.0.1:18081/v1/projects/{project}/databases/(default)/documents/leaderboard_weekly/{week}/entries/{info["uid"]}',headers={'Authorization':'Bearer owner'},data={'fields':{'displayName':{'stringValue':'Orphan'},'avatarId':{'stringValue':'owl'},'avatarTone':{'stringValue':'green'},'totalXp':{'integerValue':'10'},'weeklyXp':{'integerValue':'10'},'weekKey':{'stringValue':week},'updatedAt':{'stringValue':'2026-01-01'}}})
            assert response.ok,await response.text()
            result=await page.evaluate("async()=>{try{await fixtures.hydrate();return 'unexpected'}catch{return fixtures.api.session.getAccountStatus().phase}}")
            assert result=='error',result
            return 'Coherent snapshot rejects an orphan weekly document before installing defaults.'
        finally: await context.close()

    for number,name,operation in [(16,'F1 optional storage',storage_logout),(17,'F6 broken account escape',error_escape),(19,'A1 atomic reward',atomic_reward),(20,'F2 chunk receipts',chunk_receipts),(21,'F2b permanent marker',permanent_marker),(22,'F5 purchase overlap',purchase_overlap),(23,'F3 SRS isolation',srs_isolation),(24,'Coherent orphan snapshot',orphan_snapshot)]:
        await run_case(number,name,operation)
    from sync_failures import failure_checks
    await failure_checks(browser,account,run_case,project)
