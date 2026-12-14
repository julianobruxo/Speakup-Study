"""Batch 1A regressions using real pages, IndexedDB and demo Firestore."""
import asyncio
import json


async def batch1a_checks(browser, account, run_case, base, allow_local):
    async def open_app(page, route):
        await page.goto(base + route)
        await page.locator('.app-shell').wait_for()
        await page.evaluate("async()=>{window.fixtures=await import('/checks/auth-first/fixtures.ts')}")

    async def finish_wizard(page, learner, nickname):
        await page.get_by_label('Seu nome (opcional)').fill(learner)
        await page.get_by_label('Como prefere ser chamado? (apelido)').fill(nickname)
        await page.get_by_role('button', name='Continuar', exact=True).click()
        await page.get_by_role('dialog', name='Como aproveitar ao máximo').wait_for()
        await page.get_by_role('button', name='Continuar', exact=True).click()
        await page.get_by_role('dialog', name='Seu progresso em qualquer aparelho').wait_for()
        await page.get_by_role('button', name='Começar agora!', exact=True).click()
        await page.locator('dialog[open]:has(.onboarding-steps)').wait_for(state='detached')

    async def identity(page):
        return await page.evaluate("""async()=>{
          const result=await fixtures.settle(), local=await fixtures.local();
          return {result,profile:local.engagement.profile,wallet:local.wallet,
            cloud:[await fixtures.remote(),await fixtures.remote('weekly'),await fixtures.remote('monthly'),await fixtures.remote('wallet')]};
        }""")

    async def blank_nickname():
        # A learner name alone must neither become public nor earn the nickname mission.
        for suffix, learner in [('name','Maria Silva'),('empty','')]:
            context,page,_=await account(browser,'batch1a-private-'+suffix,seed=False)
            try:
                await open_app(page,'/')
                await finish_wizard(page,learner,'')
                state=await identity(page)
                assert state['result']['status']=='synced',state
                assert state['profile']['displayName']=='Estudante',state['profile']
                assert state['profile'].get('learnerName','')==learner,state['profile']
                assert all(doc['displayName']=='Estudante' for doc in state['cloud'][:3]),state['cloud']
                assert 'Maria' not in json.dumps(state['cloud']),state['cloud']
                assert not state['wallet']['processedCoinEvents'].get('starter:mission-profile-complete'),state['wallet']
                before=state['wallet']['coins']
                await page.reload()
                await page.locator('.app-shell').wait_for()
                await page.evaluate("async()=>{window.fixtures=await import('/checks/auth-first/fixtures.ts')}")
                again=await identity(page)
                assert again['wallet']['coins']==before and again['profile']['displayName']=='Estudante',again
            finally:
                await context.close()
        return 'Learner-only and empty onboarding keep Estudante locally/users/weekly/monthly; private name stays local; no nickname reward or reload payment.'

    async def explicit_nickname():
        context,page,_=await account(browser,'batch1a-nickname',seed=False)
        try:
            await open_app(page,'/')
            await finish_wizard(page,'Maria Silva','Lua')
            state=await identity(page)
            assert all(doc['displayName']=='Lua' for doc in state['cloud'][:3]),state
            assert 'Maria' not in json.dumps(state['cloud']),state
            assert state['wallet']['processedCoinEvents']['starter:mission-profile-complete'],state
            before=state['wallet']['coins']
            await open_app(page,'/perfil')
            # Editing only the private field must preserve the existing nickname and reward receipt.
            await page.get_by_role('button',name='Editar perfil e avatar',exact=True).click()
            await page.get_by_label('Seu nome (só neste aparelho)').fill('Outra Pessoa')
            await page.get_by_role('button',name='Salvar perfil',exact=True).click()
            await page.get_by_role('dialog',name='Editar perfil e avatar').wait_for(state='hidden')
            state=await identity(page)
            assert state['profile']['displayName']=='Lua' and state['profile']['learnerName']=='Outra Pessoa',state
            assert state['result']['status']=='synced',state['result']
            assert all(doc['displayName']=='Lua' for doc in state['cloud'][:3]),state['cloud']
            assert all('learnerName' not in doc and 'Outra' not in json.dumps(doc) and 'Pessoa' not in json.dumps(doc)
                       for doc in state['cloud']),state['cloud']
            assert state['wallet']['coins']==before,state
            # The shared setter must support private-only updates and explicit nickname clearing.
            await page.evaluate("fixtures.api.engagement.updateLocalProfile(undefined,'cyan','fox','Nome Privado')")
            state=await identity(page)
            assert state['profile']['displayName']=='Lua',state
            await page.evaluate("fixtures.api.engagement.updateLocalProfile('','cyan','fox','Nome Privado')")
            state=await identity(page)
            assert all(doc['displayName']=='Estudante' for doc in state['cloud'][:3]),state
            assert 'Nome Privado' not in json.dumps(state['cloud']),state
            # Legacy generic aliases must never prefill the public editor from the private name.
            preferred=await page.evaluate("fixtures.api.engagement.getPreferredDisplayName({displayName:'Jogador',learnerName:'Maria Silva'})")
            assert preferred=='Estudante',preferred
            return 'Explicit nickname syncs; private-only profile update preserves it; clearing returns Estudante; legacy editor fallback stays generic; reward paid once.'
        finally:
            await context.close()

    async def blocked_boot():
        for mode in ['methods','getter']:
            context=await browser.new_context()
            await context.route('**/*',allow_local)
            page=await context.new_page()
            errors=[]
            page.on('pageerror',lambda error: errors.append(str(error)))
            try:
                await page.add_init_script("""(() => {
                  const fail=()=>{throw new DOMException('Batch1A restricted storage','SecurityError')};
                  MODE === 'getter' ? Object.defineProperty(window,'localStorage',{get:fail}) :
                    ['getItem','setItem'].forEach(method=>{const original=Storage.prototype[method];Storage.prototype[method]=function(...args){if(this===window.localStorage)return fail();return original.apply(this,args)}});
                })()""".replace('MODE',json.dumps(mode)))
                await page.goto(base+'/login')
                await page.get_by_role('button',name='Continuar com o Google',exact=True).wait_for(timeout=7000)
                assert await page.evaluate('document.documentElement.dataset.animations')=='on'
                assert not errors,errors
            finally:
                await context.close()
        return 'Blocked localStorage methods and blocked getter before scripts still mount login with animations on and zero uncaught errors.'

    async def blocked_preferences():
        context,page,_=await account(browser,'batch1a-preferences')
        errors=[]
        page.on('pageerror',lambda error: errors.append(str(error)))
        try:
            await open_app(page,'/perfil')
            await page.evaluate("""async () => {
              window.sound = await import('/src/services/audio/sound.ts');
              window.prefs = await import('/src/services/uiPreferences.ts');
              const key = 'ingles-em-jogo-sound-enabled';
              localStorage.removeItem(key);
              localStorage.setItem('speakup-sound-enabled','false');
              if (sound.isSoundEnabled() || localStorage.getItem(key) !== 'false') throw Error('legacy mute lost');
              sound.setSoundEnabled(true);
              window.eventsSeen = [];
              window.notes = 0;
              window.addEventListener(sound.SOUND_PREFERENCE_EVENT, () => eventsSeen.push(sound.isSoundEnabled()));
              const create = AudioContext.prototype.createOscillator;
              AudioContext.prototype.createOscillator = function() { notes++; return create.call(this); };
              const storage = localStorage;
              const set = Storage.prototype.setItem;
              Storage.prototype.setItem = function(k,v) {
                if (this === storage && window.quota && /animations|sound-enabled/.test(k))
                  throw new DOMException('blocked write','QuotaExceededError');
                return set.call(this,k,v);
              };
              window.quota = true;
            }""")
            toggle=page.get_by_role('switch',name='Sons e pronúncia')
            for mode in ['quota','getter']:
                if mode=='getter':
                    await page.evaluate("""() => {
                      window.quota = false;
                      window.originalStorage = Object.getOwnPropertyDescriptor(window,'localStorage');
                      Object.defineProperty(window,'localStorage',{configurable:true,get(){
                        throw new DOMException('blocked access','SecurityError');
                      }});
                    }""")
                await page.evaluate('() => { eventsSeen.length=0; notes=0; }')
                await toggle.click()
                muted=await page.evaluate("""() => {
                  sound.playSound('correct');
                  return [sound.isSoundEnabled(),eventsSeen,notes];
                }""")
                assert muted==[False,[False],0],(mode,muted)
                assert await toggle.get_attribute('aria-checked')=='false',mode
                if mode=='quota':
                    assert await page.evaluate("localStorage.getItem('ingles-em-jogo-sound-enabled')")=='true'
                await toggle.click()
                restored=await page.evaluate("""() => {
                  const before=notes;
                  sound.playSound('select');
                  return [sound.isSoundEnabled(),eventsSeen,notes-before];
                }""")
                assert restored==[True,[False,True],1],(mode,restored)
                assert await toggle.get_attribute('aria-checked')=='true',mode
                await page.get_by_role('switch',name='Animações').click()
                expected='false' if mode=='quota' else 'true'
                assert await page.evaluate("prefs.readUiPreference('ingles-em-jogo-animations')")==expected
                assert await page.evaluate('document.documentElement.dataset.animations')==('off' if mode=='quota' else 'on')
            await page.evaluate("""() => {
              Object.defineProperty(window,'localStorage',originalStorage);
              sound.setSoundEnabled(false);
              if (sound.isSoundEnabled()) throw Error('successful write did not replace fallback');
              localStorage.setItem('ingles-em-jogo-sound-enabled','true');
              if (!sound.isSoundEnabled()) throw Error('fallback still masks recovered storage');
            }""")
            assert not errors,errors
            return 'Quota and blocked getter: muted switch and event agree, zero oscillators muted, playback restored; animation preferences and legacy mute verified.'
        finally:
            await context.close()

    async def audio_persistence():
        for mode in ['constructor','playback','close']:
            context,page,_=await account(browser,'batch1a-audio-'+mode)
            errors=[]
            page.on('pageerror',lambda error: errors.append(str(error)))
            try:
                await page.emulate_media(reduced_motion='reduce')
                await page.evaluate("""async()=>{await fixtures.hydrate();localStorage.setItem('speakup-onboarding-v1-done:uid:'+fixtures.api.session.captureAccount().uid,'true')}""")
                await page.goto(base+'/praticar/present_tobe/sessao?difficulty=easy&count=10&seed=1')
                await page.locator('.practice-question-card h1').wait_for()
                await page.evaluate("async()=>{window.fixtures=await import('/checks/auth-first/fixtures.ts')}")
                before=await page.evaluate('(async()=>({xp:(await fixtures.local()).engagement.state.totalXp,progress:await fixtures.api.storage.getProgressSnapshot()}))()')
                question=await page.locator('.practice-question-card h1').inner_text()
                answer=await page.evaluate("async question=>(await import('/src/content/data/presentTobeQuestions.ts')).PRESENT_TOBE_QUESTIONS.find(q=>q.question===question).correctAnswer",question)
                await page.get_by_role('radio').filter(has_text=answer).first.click()
                # Install after selection so the injected failure targets confirmation playback.
                await page.evaluate("""mode=>{
                  const Original=window.AudioContext;window.audioFailures=0;
                  const fail=()=>{window.audioFailures++;throw Error('Batch1A audio '+mode)};
                  const Broken=mode==='constructor'?class{constructor(){fail()}}:class extends Original{
                    createOscillator(){if(mode==='playback')fail();return super.createOscillator()}
                    close(){if(mode==='close'){window.audioFailures++;return super.close().then(()=>{throw Error('Batch1A close')})}return super.close()}
                  };
                  window.AudioContext=Broken;window.webkitAudioContext=Broken;
                }""",mode)
                await page.get_by_role('button',name='Confirmar resposta',exact=True).click()
                for _ in range(140):
                    if await page.evaluate('(async()=>(await fixtures.local()).engagement.state.totalXp)()')==before['xp']+10:
                        break
                    await asyncio.sleep(.05)
                if mode=='close': await page.wait_for_function('audioFailures>0')
                state=await page.evaluate("async()=>({failures:audioFailures,progress:await fixtures.api.storage.getProgressSnapshot(),xp:(await fixtures.local()).engagement.state.totalXp})")
                assert state['failures']>0,state
                assert state['xp']==before['xp']+10,state
                assert sum(q['timesSeen'] for q in state['progress']['questions'])==sum(q['timesSeen'] for q in before['progress']['questions'])+1,state
                await page.reload()
                await page.locator('.practice-question-card h1').wait_for()
                await page.evaluate("async()=>{window.fixtures=await import('/checks/auth-first/fixtures.ts')}")
                after=await page.evaluate("async()=>({progress:await fixtures.api.storage.getProgressSnapshot(),xp:(await fixtures.local()).engagement.state.totalXp})")
                assert after['xp']==state['xp'] and after['progress']==state['progress'],after
                assert not errors,errors
            finally:
                await context.close()
        return 'Audio constructor, oscillator and asynchronous close failures do not interrupt real confirmation; one answer and 10 XP persist across reload, zero uncaught errors.'

    for number,name,operation in [(52,'Batch1A learner-only privacy',blank_nickname),
                                  (53,'Batch1A explicit nickname and profile privacy',explicit_nickname),
                                  (54,'Batch1A restricted storage boot',blocked_boot),
                                  (55,'Batch1A optional preference failures',blocked_preferences),
                                  (56,'Batch1A audio failure persistence',audio_persistence)]:
        await run_case(number,name,operation)
