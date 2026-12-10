"""Exercise actual React page callbacks while a real Web Lock delays storage."""
import asyncio


async def admitted_page_flows(browser, account):
    flows = ['BookGrammarTopicPage', 'BookIntroReviewPage', 'GrammarCoursePage', 'BookVocabularyQuizPage', 'PracticeSessionPage', 'quiz-timeout', 'course-review']
    failures=[]
    for flow in flows:
        print('PAGE_FLOW '+flow,flush=True)
        context,page,_ = await account(browser,'contract-page-'+flow)
        try:
            await page.emulate_media(reduced_motion='reduce')
            await page.evaluate("""async flow => {
                await fixtures.hydrate(); await fixtures.offline();
                localStorage.setItem('speakup-onboarding-v1-done:uid:'+fixtures.api.session.captureAccount().uid,'true');
                const {React,createRoot,MemoryRouter,Routes,Route}=await fixtures.reactModules();
                const intro=await import('/src/content/books/intro/index.ts');
                let route='/',path='/',module=flow;
                if(flow==='BookGrammarTopicPage'||flow==='BookIntroReviewPage'){
                    const topic=intro.INTRO_GRAMMAR_TOPICS[0];topic.fill_in_gaps.splice(1);window.answer=topic.fill_in_gaps[0].answer;
                    if(flow==='BookGrammarTopicPage'){route='/topic/:topicId';path='/topic/'+topic.id+'?mode=guided'}
                    else{const db=await fixtures.api.storage.getProgressDatabase();const tx=fixtures.api.metadata.progressTransaction(db,'srsItems','readwrite');const done=fixtures.api.sync.idbDone(tx);tx.objectStore('srsItems').put({...fixtures.api.srs.computeNextSrsRecord(undefined,{itemId:topic.fill_in_gaps[0].id,kind:'grammar',topicOrSetId:topic.id,correct:true}),dueAt:0});await done}
                }else if(flow==='GrammarCoursePage'||flow==='course-review'){
                    module='GrammarCoursePage';const data=await import('/src/content/data/grammarCourses.ts');const course=data.GRAMMAR_COURSES.simple_present;const question=course.questions.find(q=>q.level===1&&q.kind==='choice');if(flow==='GrammarCoursePage')course.questions.splice(0,course.questions.length,question);window.answer=question.answer;route='/course/:topicId';path='/course/simple_present';
                }else if(flow==='BookVocabularyQuizPage'||flow==='quiz-timeout'){
                    module='BookVocabularyQuizPage';const set=intro.INTRO_VOCABULARY_SETS[0];set.items.splice(1);window.answer=set.items[0].en;route='/vocab/:setId';path='/vocab/'+set.id;
                }else{
                    const data=await import('/src/content/data/presentTobeQuestions.ts');const questions=data.PRESENT_TOBE_QUESTIONS.filter(q=>q.difficulty==='easy').slice(0,10);data.PRESENT_TOBE_QUESTIONS.splice(0,data.PRESENT_TOBE_QUESTIONS.length,...questions);window.practiceAnswers=Object.fromEntries(questions.map(q=>[q.question,q.correctAnswer]));path='/?difficulty=easy&count=10';
                }
                const Page=(await import('/src/pages/'+module+'.tsx')).default;
                const Gate=(await import('/src/components/AccountGate.tsx')).default;
                const div=document.createElement('div');document.body.append(div);
                window.testRoot=createRoot(div);testRoot.render(React.createElement(MemoryRouter,{initialEntries:[path]},React.createElement(Routes,null,React.createElement(Route,{element:React.createElement(Gate)},React.createElement(Route,{path:route,element:React.createElement(Page)})),React.createElement(Route,{path:'/login',element:React.createElement('div',null,'Signed out')}))));
            }""",flow)
            if flow=='GrammarCoursePage': await page.get_by_role('button',name='2. Praticar',exact=True).click()
            if flow=='course-review':
                await page.get_by_role('button',name='3. Revisão final',exact=True).click()
                await page.get_by_role('button',name='Iniciar revisão',exact=True).click()
                for _ in range(9):
                    if await page.locator('.grammar-options-list .quiz-option').count(): await page.locator('.grammar-options-list .quiz-option').first.click()
                    else: await page.locator('.grammar-runner input').fill('test')
                    await page.get_by_role('button',name='Conferir resposta',exact=True).click()
                    await page.get_by_role('button',name='Próxima questão',exact=True).click()
            if flow=='PracticeSessionPage':
                await page.locator('.practice-question-card h1').wait_for()
                for _ in range(9):
                    question=await page.locator('.practice-question-card h1').inner_text()
                    answer=await page.evaluate('question=>practiceAnswers[question]',question)
                    await page.get_by_role('radio').filter(has_text=answer).first.click()
                    await page.get_by_role('button',name='Confirmar resposta',exact=True).click()
                    await page.wait_for_function("old=>{const h=document.querySelector('.practice-question-card h1');return h&&h.textContent!==old}",arg=question)
                question=await page.locator('.practice-question-card h1').inner_text()
                await page.evaluate('question=>{window.answer=practiceAnswers[question]}',question)
            if flow=='course-review':
                if await page.locator('.grammar-options-list .quiz-option').count(): await page.locator('.grammar-options-list .quiz-option').first.click()
                else: await page.locator('.grammar-runner input').fill('test')
            elif flow not in ('quiz-timeout','BookVocabularyQuizPage'):
                answer=await page.evaluate('window.answer')
                if flow=='PracticeSessionPage': await page.get_by_role('radio').filter(has_text=answer).first.click()
                else: await page.get_by_role('button',name=answer,exact=True).first.click()
            await page.evaluate("""()=>{window.lockHeld=false;window.testLock=navigator.locks.request('speakup-account:'+fixtures.api.session.captureAccount().uid,async()=>{window.lockHeld=true;await new Promise(resolve=>window.releasePageLock=resolve)})}""")
            await page.wait_for_function('window.lockHeld')
            if flow in ('BookGrammarTopicPage','BookIntroReviewPage','GrammarCoursePage','course-review'):
                await page.get_by_role('button',name='Confirmar resposta' if flow=='BookIntroReviewPage' else 'Conferir resposta',exact=True).click()
                await page.get_by_role('button',name='Concluir atividade' if flow=='BookGrammarTopicPage' else 'Ver resultado',exact=True).click()
            elif flow=='PracticeSessionPage': await page.get_by_role('button',name='Confirmar resposta',exact=True).click()
            elif flow=='quiz-timeout': await page.locator('.quiz-feedback-reveal').wait_for(timeout=10000)
            # Quiz selection itself is the admitted final action; it must happen
            # after the lock is held, unlike selecting an ordinary answer option.
            if flow=='BookVocabularyQuizPage': await page.get_by_role('button',name=await page.evaluate('window.answer'),exact=True).first.click()
            await page.evaluate('()=>{window.pageLogout=fixtures.api.auth.signOutAccount(5000)}')
            assert await page.evaluate("fixtures.api.session.getAccountStatus().phase")=='draining',flow
            await page.evaluate('releasePageLock()')
            await page.evaluate('pageLogout')
            result=await page.evaluate("""async()=>{const uid=Object.keys(localStorage).find(()=>false);const names=await indexedDB.databases();const name=names.find(db=>db.name.startsWith('practice-progress:uid:')).name;const db=await new Promise((resolve,reject)=>{const r=indexedDB.open(name);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});const tx=db.transaction(['engagement','srsItems','sessions'],'readonly');const state=await fixtures.api.sync.idbResult(tx.objectStore('engagement').get('local-player'));const srs=await fixtures.api.sync.idbResult(tx.objectStore('srsItems').getAll());const sessions=await fixtures.api.sync.idbResult(tx.objectStore('sessions').getAll());db.close();return {events:Object.keys(state.state.processedEvents),srs:srs.length,sessions:sessions.length,status:fixtures.api.session.getAccountStatus().phase}}""")
            completions=[event for event in result['events'] if event.startswith('grammar-session:')]
            assert len(completions)==1 and result['status']=='signed_out',(flow,result)
            if flow=='PracticeSessionPage': assert result['sessions']==1,(flow,result)
            if flow not in ('GrammarCoursePage','course-review','PracticeSessionPage'): assert result['srs']==1,(flow,result)
        except Exception as error:
            failures.append((flow,str(error)))
        finally:
            try: await page.evaluate('window.releasePageLock?.()')
            except Exception: pass
            await context.close()
    assert not failures,failures
    return 'All five actual pages, quiz timeout and course review persist completion once while logout waits for a real Web Lock.'
