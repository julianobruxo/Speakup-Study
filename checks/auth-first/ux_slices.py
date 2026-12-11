"""Approved UX slices: real React, Chrome, IndexedDB and demo-only account fixtures."""
import asyncio
import json
import traceback
from datetime import datetime, timezone
from playwright.async_api import expect


async def ux_slices(browser, account, run_case, out):
    async def prepare(name, clock=False):
        context, page, info = await account(browser, "ux-" + name)
        if name == 'profile':
            # This existing account already completed its profile: seed the receipt,
            # rather than bypassing production's historical-payment protection.
            endpoint=f'http://127.0.0.1:18081/v1/projects/demo-speakup-auth-first/databases/(default)/documents/users/{info["uid"]}/wallet/avatar?updateMask.fieldPaths=processedCoinEventIds'
            response=await context.request.patch(endpoint,headers={'Authorization':'Bearer owner'},data={'fields':{'processedCoinEventIds':{'arrayValue':{'values':[{'stringValue':'starter:mission-profile-complete'}]}}}})
            assert response.ok, await response.text()
        await page.emulate_media(reduced_motion="reduce")
        await page.evaluate("""async () => {
          await fixtures.hydrate(); await fixtures.offline();
          await import('/src/index.css');
          document.documentElement.dataset.animations='off';
          localStorage.setItem('speakup-onboarding-v1-done:uid:'+fixtures.api.session.captureAccount().uid,'true');
          localStorage.setItem('ingles-em-jogo-animations','false');
          window.mountUx = async (module,path,pattern) => {
            if(window.uxRoot) uxRoot.unmount();
            const {React,createRoot,MemoryRouter,Routes,Route}=await fixtures.reactModules();
            const Page=(await import('/src/pages/'+module+'.tsx')).default;
            const div=document.getElementById('ux-root')||document.body.appendChild(Object.assign(document.createElement('div'),{id:'ux-root'}));
            window.uxRoot=createRoot(div);
            uxRoot.render(React.createElement(React.StrictMode,null,React.createElement(MemoryRouter,{initialEntries:[path]},React.createElement(Routes,null,React.createElement(Route,{path:pattern,element:React.createElement(Page)}),React.createElement(Route,{path:'*',element:React.createElement('p',null,'Destination')})))));
          };
          window.uxHidden=false;
          Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.uxHidden});
          window.uxVisibility=hidden=>{window.uxHidden=hidden;document.dispatchEvent(new Event('visibilitychange'))};
        }""")
        if clock:
            await page.clock.install()
            instant = await page.evaluate("Date.now()+100")
            await page.clock.pause_at(datetime.fromtimestamp(instant / 1000, timezone.utc))
        return context, page

    async def pump(page, ms=20):
        await page.clock.run_for(ms)
        await asyncio.sleep(.08)

    async def quiz():
        context, page = await prepare("quiz", True)
        try:
            await page.evaluate("mountUx('BookVocabularyQuizPage','/vocab/titles-mr-ms-mrs','/vocab/:setId')")
            await page.locator('.quiz-card').wait_for()
            assert await page.locator('.quiz-timer-bar').get_attribute('aria-valuemax') == '5000', 'timer maximum'
            assert '5.0s' in await page.locator('.quiz-timer-pill').inner_text(), await page.locator('.quiz-timer-pill').inner_text()
            await pump(page, 4900)
            assert await page.locator('.quiz-option:not([disabled])').count() > 0
            await pump(page, 100)
            assert await page.locator('.quiz-option:not([disabled])').count() == 0
            before = await page.evaluate('async()=> (await fixtures.local()).engagement.state.dailyMission.grammarAnswers')
            assert before == 1, before
            await pump(page, 1000)
            assert (await page.locator('.fc-counter-pill').inner_text()).startswith('2/'), await page.locator('.fc-counter-pill').inner_text()
            assert '5.0s' in await page.locator('.quiz-timer-pill').inner_text(), await page.locator('.quiz-timer-pill').inner_text()
            await pump(page, 4950)
            await page.locator('.quiz-option:not([disabled])').first.click()
            await pump(page, 50)
            after = await page.evaluate('async()=> (await fixtures.local()).engagement.state.dailyMission.grammarAnswers')
            assert after == 2, after
            await page.evaluate("mountUx('BookVocabularyQuizPage','/vocab/personal-info','/vocab/:setId')")
            await pump(page, 6000)
            await page.evaluate('uxRoot.unmount()')
            count = await page.evaluate('async()=> (await fixtures.local()).engagement.state.dailyMission.grammarAnswers')
            await pump(page, 6000)
            assert await page.evaluate('async()=> (await fixtures.local()).engagement.state.dailyMission.grammarAnswers') == count
            return '5s initial/reset and ARIA; expiry + 1s feedback; boundary click counted once; old set/unmount timers stop.'
        finally:
            await context.close()

    async def mission():
        context, page = await prepare("mission", True)
        try:
            await page.evaluate("""async()=>{
              const db=await fixtures.api.storage.getProgressDatabase(),tx=db.transaction('engagement','readwrite');
              const done=fixtures.api.sync.idbDone(tx),store=tx.objectStore('engagement');
              const r=await fixtures.api.sync.idbResult(store.get('local-player'));
              Object.assign(r.state.dailyMission,{grammarAnswers:5,grammarSessionCompleted:true,vocabularyCardsRevealed:['a','b','c','d','e'],completed:true,bonusGranted:true});
              store.put(r);await done;
            }""")
            before=await page.evaluate('async()=> ({xp:(await fixtures.local()).engagement.state.totalXp,coins:(await fixtures.local()).wallet.coins})')
            await page.evaluate("mountUx('HomePage','/','/')")
            await page.get_by_text('Tudo certo por hoje',exact=True).wait_for()
            assert await page.get_by_role('button',name='Explorar vocabulário',exact=True).count()==1
            assert await page.get_by_role('button',name='Explorar gramática',exact=True).count()==1
            assert before==await page.evaluate('async()=> ({xp:(await fixtures.local()).engagement.state.totalXp,coins:(await fixtures.local()).wallet.coins})')
            await page.screenshot(path=str(out/'ux-mission-desktop.png'),full_page=True)
            delta=await page.evaluate("()=>{const p=fixtures.api.engagement.getSaoPauloDateParts();return (86400-p.hour*3600-p.minute*60-p.second)*1000+1500}")
            await page.clock.fast_forward(delta)
            await asyncio.sleep(.15)
            assert await page.get_by_text('Tudo certo por hoje',exact=True).count()==0
            await page.evaluate('uxVisibility(true);uxVisibility(false)')
            await pump(page)
            assert await page.get_by_text('Tudo certo por hoje',exact=True).count()==0
            assert before==await page.evaluate('async()=> ({xp:(await fixtures.local()).engagement.state.totalXp,coins:(await fixtures.local()).wallet.coins})')
            return 'Persisted current-day completion, existing CTAs, no rewards from render; midnight + visibility reject prior-day snapshot.'
        finally:
            await context.close()

    async def profile():
        context,page=await prepare('profile')
        try:
            await page.evaluate("""()=>{
              window.uxWalletFailure=false;window.uxHoldWallet=true;
              const transaction=IDBDatabase.prototype.transaction;
              IDBDatabase.prototype.transaction=function(stores,...rest){
                if(window.uxWalletFailure&&[].concat(stores).includes('avatarWallet'))throw new Error('Injected wallet read failure');
                const tx=transaction.call(this,stores,...rest);
                if(window.uxHoldWallet&&[].concat(stores).includes('avatarWallet')){
                  const keepAlive=()=>{const request=tx.objectStore('avatarWallet').get('local-player');request.onsuccess=()=>{if(window.uxHoldWallet)keepAlive()}};
                  keepAlive();
                }
                return tx;
              };
            }""")
            await page.evaluate("mountUx('ProfilePage','/perfil','/perfil')")
            await page.get_by_role('button',name='Editar perfil e avatar',exact=True).click()
            await page.get_by_text('Carregando seu avatar…',exact=True).wait_for()
            assert await page.get_by_role('img',name='Seu avatar equipado',exact=True).count()==0
            await page.evaluate('uxHoldWallet=false')
            await page.get_by_role('img',name='Seu avatar equipado',exact=True).wait_for()
            await page.evaluate("uxWalletFailure=true;window.dispatchEvent(new Event('focus'))")
            await page.get_by_text('Não foi possível carregar seu avatar.',exact=True).wait_for()
            assert await page.get_by_role('img',name='Seu avatar equipado',exact=True).count()==0
            await page.evaluate('uxWalletFailure=false')
            await page.get_by_role('button',name='Tentar novamente',exact=True).click()
            await page.get_by_role('img',name='Seu avatar equipado',exact=True).wait_for()
            shapes=await page.locator('.dash-avatar-option svg').evaluate_all('nodes=>nodes.map(n=>n.innerHTML)')
            assert len(shapes)==len(set(shapes))==12
            gear=await page.evaluate('async()=> (await fixtures.local()).wallet.equipped')
            for width in [320,390,1440]:
                await page.set_viewport_size({'width':width,'height':900})
                await page.screenshot(path=str(out/f'ux-profile-{width}.png'),full_page=True)
                assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'), await page.evaluate('({width:innerWidth,scroll:document.documentElement.scrollWidth,wide:[...document.querySelectorAll("body *")].filter(n=>n.getBoundingClientRect().right>innerWidth+1).slice(0,10).map(n=>({tag:n.tagName,cls:n.className,right:n.getBoundingClientRect().right}))})')
            await page.get_by_role('button',name='Emblema Gato',exact=True).click()
            await page.get_by_role('button',name='Salvar perfil',exact=True).click()
            await page.get_by_role('dialog',name='Editar perfil e avatar',exact=True).wait_for(state='hidden',timeout=5000)
            result=await page.evaluate('fixtures.local()')
            assert result['engagement']['profile']['avatarId']=='cat'
            assert result['wallet']['equipped']==gear
            for module,path in [('LeaguePage','/liga'),('ShopPage','/loja')]:
                await page.evaluate('data=>mountUx(data.module,data.path,data.path)',{'module':module,'path':path})
                await page.locator('.app-shell').wait_for()
                for width in [320,1440]:
                    await page.set_viewport_size({'width':width,'height':900})
                    await page.screenshot(path=str(out/f'ux-{module}-{width}.png'))
                    assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(module,width)
            assert (await page.evaluate('fixtures.local()'))['wallet']['equipped']==gear
            return 'Wallet loading/failure/retry; 12 distinct emblems; cat ID saved with identical gear; profile 320/390/1440; header/league/shop at 320/1440.'
        finally:
            await context.close()

    async def grammar():
        context,page=await prepare('grammar',True)
        try:
            await page.evaluate("""async()=>{const data=await import('/src/content/books/intro');window.uxTopic=data.INTRO_GRAMMAR_TOPICS[0]}""")
            topic=await page.evaluate('uxTopic.id')
            await page.evaluate('p=>mountUx("BookGrammarTopicPage",p,"/topic/:topicId")','/topic/'+topic+'?mode=guided')
            await page.locator('.grammar-modal-dialog').wait_for()
            answer=await page.evaluate('uxTopic.fill_in_gaps[0].answer')
            await page.get_by_role('button',name=answer,exact=True).click()
            await page.get_by_role('button',name='Conferir resposta',exact=True).click()
            await pump(page,2900)
            assert '1 de 10' in await page.locator('.grammar-runner__meta').inner_text()
            await page.evaluate('uxVisibility(true)')
            await pump(page,4000)
            assert '1 de 10' in await page.locator('.grammar-runner__meta').inner_text()
            await page.evaluate('uxVisibility(false)')
            await pump(page,2900)
            assert '1 de 10' in await page.locator('.grammar-runner__meta').inner_text()
            await page.get_by_role('button',name='Próxima questão',exact=True).click()
            await pump(page,200)
            assert '2 de 10' in await page.locator('.grammar-runner__meta').inner_text()
            answer=await page.evaluate('uxTopic.fill_in_gaps[1].answer')
            await page.get_by_role('button',name=answer,exact=True).click()
            await page.get_by_role('button',name='Conferir resposta',exact=True).click()
            await pump(page,3000)
            assert '3 de 10' in await page.locator('.grammar-runner__meta').inner_text()
            answer=await page.evaluate('uxTopic.fill_in_gaps[2].answer')
            await page.get_by_role('button',name=answer,exact=True).click()
            await page.get_by_role('button',name='Conferir resposta',exact=True).click()
            await page.get_by_role('button',name='Fechar atividade',exact=True).click()
            await pump(page,4000)
            assert await page.locator('.grammar-modal-dialog').count()==0
            # A one-question in-memory fixture exercises the real final-answer path.
            await page.evaluate('uxTopic.fill_in_gaps.splice(1)')
            await page.evaluate('p=>mountUx("BookGrammarTopicPage",p,"/topic/:topicId")','/topic/'+topic+'?mode=guided')
            answer=await page.evaluate('uxTopic.fill_in_gaps[0].answer')
            await page.get_by_role('button',name=answer,exact=True).click()
            await page.get_by_role('button',name='Conferir resposta',exact=True).click()
            await pump(page,2990)
            await page.get_by_role('button',name='Concluir atividade',exact=True).click()
            await pump(page,20)
            assert await page.locator('.activity-completion').count()==1
            for view in ['practice','review']:
                await page.evaluate("mountUx('GrammarCoursePage','/course/simple_present','/course/:topicId')")
                await page.get_by_role('button',name='2. Praticar' if view=='practice' else '3. Revisão final',exact=True).click()
                if view=='review':await page.get_by_role('button',name='Iniciar revisão',exact=True).click()
                await page.evaluate("""async()=>{window.uxCourse=(await import('/src/content/data/grammarCourses.ts')).GRAMMAR_COURSES.simple_present}""")
                for _ in range(10):
                    if await page.locator('.activity-completion').count():break
                    answer=await page.evaluate("""()=>{const p=document.querySelector('.grammar-question-prompt').textContent,options=[...document.querySelectorAll('.grammar-options-list button')].map(n=>n.textContent);return uxCourse.questions.find(q=>q.prompt===p&&(!q.options||q.options.every(o=>options.includes(o)))).answer}""")
                    if await page.locator('.grammar-runner input').count():await page.locator('.grammar-runner input').fill(answer)
                    else:await page.get_by_role('button',name=answer,exact=True).click()
                    await page.get_by_role('button',name='Conferir resposta',exact=True).click()
                    await pump(page,3000)
                assert await page.locator('.activity-completion').count()==1
                await pump(page,4000)
            sessions=await page.evaluate("async()=>Object.keys((await fixtures.local()).engagement.state.processedEvents).filter(id=>id.startsWith('grammar-session:')).length")
            assert sessions==3,sessions
            return 'Book manual/auto + visibility reset + close during feedback; book/course practice/review final answers finish once (3 receipts); StrictMode.'
        finally:
            await context.close()

    async def practice_cancel():
        context,page=await prepare('practice-cancel',True)
        try:
            await page.evaluate("mountUx('PracticeSessionPage','/?difficulty=easy&count=10','/')")
            await page.locator('.practice-question-card h1').wait_for()
            answer=await page.evaluate("""async()=>{const data=await import('/src/content/data/presentTobeQuestions.ts');return data.PRESENT_TOBE_QUESTIONS.find(q=>q.question===document.querySelector('.practice-question-card h1').textContent).correctAnswer}""")
            question=await page.locator('.practice-question-card h1').inner_text()
            await page.evaluate("""()=>{window.uxLock=new Promise(resolve=>{navigator.locks.request('speakup-account:'+fixtures.api.session.captureAccount().uid,async()=>{resolve();await new Promise(release=>window.uxRelease=release)})})}""")
            await page.evaluate('uxLock')
            await page.get_by_role('radio').filter(has_text=answer).first.click()
            await page.get_by_role('button',name='Confirmar resposta',exact=True).click()
            await pump(page,3000)
            await page.get_by_role('button',name='Sair da sessão',exact=True).first.click()
            await page.get_by_role('heading',name='Sair da sessão?',exact=True).wait_for()
            await page.evaluate('uxRelease()')
            await pump(page,100)
            assert await page.locator('.practice-question-card h1').inner_text()==question
            await page.get_by_role('button',name='Continuar praticando',exact=True).click()
            await pump(page,3000)
            assert await page.locator('.practice-question-card h1').inner_text()!=question
            for _ in range(9):
                answer=await page.evaluate("""async()=>{const data=await import('/src/content/data/presentTobeQuestions.ts');return data.PRESENT_TOBE_QUESTIONS.find(q=>q.question===document.querySelector('.practice-question-card h1').textContent).correctAnswer}""")
                await page.get_by_role('radio').filter(has_text=answer).first.click()
                await page.get_by_role('button',name='Confirmar resposta',exact=True).click()
                await pump(page,3000)
            await page.locator('.result-page').wait_for()
            await pump(page,4000)
            sessions=await page.evaluate("async()=>Object.keys((await fixtures.local()).engagement.state.processedEvents).filter(id=>id.startsWith('grammar-session:')).length")
            assert sessions==1,sessions
            return 'Real storage delay + exit cancelled post-await advance; resume; 10 correct answers finish with one session receipt.'
        finally:
            await context.close()

    async def verbs():
        context,page=await prepare('verbs')
        try:
            await page.evaluate("mountUx('BookGrammarTopicPage','/topic/simple-past','/topic/:topicId')")
            trigger=page.get_by_role('button',name='Consultar os 104 verbos irregulares',exact=True)
            await trigger.wait_for()
            before=await page.evaluate('fixtures.local()')
            measurements=[]
            failures=[]
            await page.evaluate("""() => {
              window.verbLayout = () => {
                const dialog=document.querySelector('.irregular-verbs-dialog');
                const region=dialog.querySelector('.irregular-verbs-dialog__scroll');
                let owner=region;
                while(owner && !( /auto|scroll/.test(getComputedStyle(owner).overflowY) && owner.scrollHeight>owner.clientHeight)) owner=owner.parentElement;
                const header=region.querySelector('thead th').getBoundingClientRect();
                const readable = row => {
                  const rect=row.getBoundingClientRect();
                  let top=Math.max(0,rect.top),bottom=Math.min(innerHeight,rect.bottom);
                  for(let parent=row.parentElement;parent;parent=parent.parentElement) {
                    if(/auto|scroll|hidden|clip/.test(getComputedStyle(parent).overflowY)) {
                      const bounds=parent.getBoundingClientRect();
                      top=Math.max(top,bounds.top+parent.clientTop);
                      bottom=Math.min(bottom,bounds.top+parent.clientTop+parent.clientHeight);
                    }
                  }
                  const covered=Math.max(0,Math.min(bottom,header.bottom)-Math.max(top,header.top));
                  return {height:rect.height,visible:Math.max(0,bottom-top-covered),readable:bottom-top-covered>=rect.height-.5};
                };
                const panel=dialog.querySelector('.dialog-panel').getBoundingClientRect();
                return {tableClientHeight:region.clientHeight,headerHeight:header.height,
                  scrollOwner:owner?.className,scrollClientHeight:owner?.clientHeight,scrollTop:owner?.scrollTop,
                  panelTop:panel.top,panelBottom:panel.bottom,
                  first:readable(region.querySelector('tbody tr:first-child')),last:readable(region.querySelector('tbody tr:last-child'))};
              };
            }""")
            for width,height in [(568,320),(390,350),(390,844),(1440,900),(320,900)]:
                size=f'{width}x{height}'
                await page.set_viewport_size({'width':width,'height':height})
                await trigger.click()
                assert await page.locator('.irregular-verbs-dialog tbody tr').count()==104
                assert await page.evaluate("""async()=>{
                  const {IRREGULAR_VERBS}=await import('/src/content/data/irregularVerbs.ts');
                  const actual=[...document.querySelectorAll('.irregular-verbs-dialog tbody tr')].map(row=>[...row.children].map(cell=>cell.textContent));
                  return JSON.stringify(actual)===JSON.stringify(IRREGULAR_VERBS.map(v=>[v.baseForm,v.simplePast,v.pastParticiple,v.translation]));
                }"""),size
                initial=await page.evaluate('verbLayout()')
                await page.screenshot(path=str(out/f'ux-verbs-{size}.png'))
                assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'),size
                assert initial['panelTop']>=0 and initial['panelBottom']<=height,size
                region=page.get_by_role('region',name='Tabela de verbos irregulares')
                await page.locator('.irregular-verbs-dialog tbody tr').first.evaluate("row=>row.scrollIntoView({block:'center'})")
                first=await page.evaluate('verbLayout()')
                await page.screenshot(path=str(out/f'ux-verbs-{size}-rows.png'))
                await region.focus()
                await page.keyboard.press('End')
                await page.wait_for_timeout(200)
                last=await page.evaluate('verbLayout()')
                if not first['first']['readable'] or not last['last']['readable'] or last['scrollTop']<=first['scrollTop']:
                    failures.append({'viewport':size,'first':first,'last':last})
                if await region.evaluate('el=>el.scrollWidth>el.clientWidth'):
                    await region.evaluate('el=>el.scrollLeft=0')
                    await page.keyboard.press('ArrowRight')
                    await page.wait_for_timeout(200)
                    assert await region.evaluate('el=>el.scrollLeft>0'),size
                measurements.append({'viewport':size,'initial':initial,'first':first,'last':last})
                print('VERBS_LAYOUT',measurements[-1],flush=True)
                search=page.get_by_role('searchbox')
                await search.focus()
                await page.keyboard.press('Shift+Tab')
                await expect(page.get_by_role('button',name='Fechar',exact=True)).to_be_focused()
                await page.keyboard.press('Tab')
                await expect(search).to_be_focused()
                await search.fill('went')
                assert await page.locator('.irregular-verbs-dialog tbody tr').count()==1
                await expect(page.get_by_role('cell',name='went',exact=True)).to_be_in_viewport()
                await search.fill('zzzz')
                assert await page.get_by_text('Nenhum verbo encontrado.',exact=False).count()==1
                await expect(page.get_by_text('Nenhum verbo encontrado.',exact=False)).to_be_in_viewport()
                await page.keyboard.press('Escape')
                await page.get_by_role('dialog',name='Verbos irregulares',exact=True).wait_for(state='hidden',timeout=5000)
                await expect(trigger).to_be_focused()
            await trigger.click()
            await page.get_by_role('region',name='Tabela de verbos irregulares').focus()
            await page.keyboard.press('Escape')
            await page.get_by_role('dialog',name='Verbos irregulares',exact=True).wait_for(state='hidden',timeout=5000)
            after=await page.evaluate('fixtures.local()')
            assert before['engagement']==after['engagement']
            assert before['srs']==after['srs']
            (out/'ux-verbs-measurements.json').write_text(json.dumps(measurements,indent=2),encoding='utf-8')
            assert not failures,failures
            return '104 canonical rows; first/last rows readable and keyboard End/ArrowRight scroll; went/empty search; Tab/Escape/focus restoration; 568x320,390x350,390x844,1440x900,320x900; no XP/progress/SRS writes.'
        finally:
            await context.close()

    async def transition_lifecycle():
        context,page=await prepare('transition-lifecycle',True)
        try:
            await page.evaluate("""async()=>{
              const {React,createRoot}=await fixtures.reactModules();
              const {useQuestionAdvance}=await import('/src/hooks/useQuestionAdvance.ts');
              const account=fixtures.api.session.captureAccount();
              window.uxCommits=0;window.uxHold=false;window.uxReleases=[];
              window.uxOptions={account,sessionId:'session-1',activityId:'level-1',questionId:'q1',confirmed:true,correct:true,finished:false,
                onAdvance:async valid=>{if(uxHold)await new Promise(resolve=>uxReleases.push(resolve));if(valid())uxCommits++}};
              function Probe(){const controls=useQuestionAdvance(uxOptions);window.uxControls=controls;return React.createElement('button',{onClick:controls.advance,'data-route':uxOptions.routeKey||'initial'},'Next')}
              const root=createRoot(document.body.appendChild(document.createElement('div')));
              window.uxRender=patch=>{Object.assign(uxOptions,patch);root.render(React.createElement(React.StrictMode,null,React.createElement(Probe)))};
              window.uxUnmount=()=>root.unmount();uxRender({});
            }""")
            await page.get_by_role('button',name='Next',exact=True).wait_for()
            await page.evaluate('uxControls.advance();uxControls.advance()')
            await pump(page,4000)
            assert await page.evaluate('uxCommits')==1
            await page.evaluate("uxHold=true;uxRender({questionId:'q2'})")
            await pump(page,3000)
            assert await page.evaluate('uxReleases.length')==1
            await page.evaluate('uxVisibility(true);uxReleases.shift()()')
            await pump(page,100)
            assert await page.evaluate('uxCommits')==1
            await page.evaluate('uxHold=false;uxVisibility(false)')
            await pump(page,2900)
            assert await page.evaluate('uxCommits')==1
            await pump(page,100)
            assert await page.evaluate('uxCommits')==2
            await page.evaluate("uxRender({questionId:'q3',correct:false})")
            await pump(page,4000)
            assert await page.evaluate('uxCommits')==2
            await page.evaluate('uxControls.advance()')
            assert await page.evaluate('uxCommits')==3
            await page.evaluate("uxRender({sessionId:'restart',questionId:'q1',correct:true});uxRender({activityId:'level-2',confirmed:false})")
            await pump(page,4000)
            assert await page.evaluate('uxCommits')==3
            await page.evaluate("uxHold=true;uxRender({confirmed:true,routeKey:'route-1'})")
            await pump(page,3000)
            await page.evaluate("uxRender({confirmed:false,routeKey:'route-2'})")
            # An uncommitted root.render has not changed the active route yet.
            await page.locator('button[data-route="route-2"]').wait_for()
            await page.evaluate('uxReleases.shift()()')
            await pump(page,100)
            assert await page.evaluate('uxCommits')==3
            await page.evaluate("uxRender({confirmed:true});fixtures.api.session.setAccountPhase(uxOptions.account,'draining')")
            await pump(page,4000)
            assert await page.evaluate('uxCommits')==3
            await page.evaluate("fixtures.api.session.setAccountPhase(uxOptions.account,'ready');uxHold=true")
            await pump(page,3000)
            await page.evaluate("fixtures.api.session.endAccount();const next=fixtures.api.session.beginAccount(uxOptions.account.uid);fixtures.api.session.setAccountPhase(next,'ready');uxReleases.shift()()")
            await pump(page,4000)
            assert await page.evaluate('uxCommits')==3
            await page.evaluate('uxUnmount()')
            await pump(page,4000)
            assert await page.evaluate('uxCommits')==3
            return 'Production hook: single claim, hidden during await, fresh visible deadline, wrong/manual, restart/level/route, draining, same-UID new generation and unmount.'
        finally:
            await context.close()

    async def observed(operation):
        try:
            return await operation()
        except Exception as error:
            raise AssertionError(traceback.format_exc()) from error

    for number,name,operation in [(91,'UX Quiz five-second deadline',quiz),(92,'UX daily mission rollover',mission),(93,'UX profile equipped avatar and emblems',profile),(94,'UX grammar transition tokens',grammar),(95,'UX practice post-await cancellation',practice_cancel),(96,'UX canonical verbs reference modal',verbs),(97,'UX transition lifecycle edge cases',transition_lifecycle)]:
        await run_case(number,name,lambda operation=operation: observed(operation))
