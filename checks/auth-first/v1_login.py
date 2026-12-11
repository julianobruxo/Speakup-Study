"""V1 acceptance: real Chrome/React and demo Auth/Firestore; no production calls."""
import json

from playwright.async_api import expect


async def status_metrics(page):
    return await page.locator('.login-status').evaluate("""el => {
      const rect=el.getBoundingClientRect(),frame=document.querySelector('.login-google-frame');
      const style=getComputedStyle(el);
      return {text:el.textContent.trim(),top:rect.top,bottom:rect.bottom,width:rect.width,
        frameBottom:frame.getBoundingClientRect().bottom,adjacent:frame.nextElementSibling===el,
        display:style.display,visibility:style.visibility,scrollX,scrollY,height:innerHeight,
        state:document.querySelector('.login-page').dataset.loginState};
    }""")


def assert_status_slot(metrics):
    assert metrics['text'] and metrics['adjacent'], metrics
    assert metrics['display'] != 'none' and metrics['visibility'] == 'visible', metrics
    assert metrics['width'] > 0 and metrics['top'] >= metrics['frameBottom'], metrics


async def v1_login_checks(browser, run_case, base, project, out, allow_local):
    async def viewport_bounds():
        results, failures = [], []
        for width, height in [(390,844),(1280,720),(1360,765)]:
            options = {'viewport': {'width':width,'height':height}}
            if width == 390:
                options['user_agent'] = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36'
            context = await browser.new_context(**options)
            await context.route('**/*', allow_local)
            try:
                page = await context.new_page()
                await page.goto(base+'/login')
                await page.locator('.login-google').wait_for()
                await page.evaluate('document.fonts.ready')
                await page.wait_for_function("Array.from(document.images).every(image=>image.complete && image.naturalWidth>0)")
                idle = await status_metrics(page)
                assert idle['text'] == '' and idle['display'] == 'none', idle
                await page.evaluate("""async () => {
                  const auth=await import('/src/services/firebase/auth.ts');window.v1OAuthCalls=0;
                  const fail=async()=>{v1OAuthCalls++;throw Object.assign(new Error('V1 provider failure'),{code:'auth/popup-blocked'})};
                  auth.googleSignIn.popup=fail;auth.googleSignIn.redirect=fail;
                }""")
                # Playwright click() auto-scrolls. A DOM click exercises the real
                # React handler without concealing an off-screen status element.
                await page.locator('.login-google').evaluate('el=>el.click()')
                await page.locator('[data-login-state=error]').wait_for()
                assert await page.evaluate('v1OAuthCalls') == 1
                metrics = await status_metrics(page)
                results.append({'viewport': [width,height], **metrics})
                await page.screenshot(path=str(out/f'v1-{width}-{height}-auth-error.png'))
                assert_status_slot(metrics)
                if not (metrics['scrollX'] == 0 and metrics['scrollY'] == 0 and
                        metrics['top'] >= 0 and metrics['bottom'] <= metrics['height']):
                    failures.append({'viewport': [width,height], **metrics})
            finally:
                await context.close()
        (out/'v1-viewport-bounds.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
        assert not failures, 'Status must fit without scrolling: '+json.dumps(failures,ensure_ascii=False)
        return 'Auth error visible directly below Google at 390x844, 1280x720 and 1360x765, scrollX=scrollY=0; empty idle slot hidden.'

    async def pageshow_recovery():
        context = await browser.new_context(viewport={'width':1360,'height':765})
        await context.route('**/*', allow_local)
        try:
            page = await context.new_page()
            await page.goto(base+'/login')
            await page.locator('.login-google').wait_for()
            await page.evaluate("""async () => {
              const auth=await import('/src/services/firebase/auth.ts');window.v1OAuthCalls=0;
              auth.googleSignIn.popup=()=>new Promise((resolve,reject)=>{v1OAuthCalls++;window.v1Reject=reject});
              window.v1PageShows=[];window.addEventListener('pageshow',event=>v1PageShows.push(event.persisted));
            }""")
            await page.locator('.login-google').click()
            await page.locator('[data-login-state=authenticating]').wait_for()
            await expect(page.locator('.login-google')).to_be_disabled()
            await expect(page.locator('.login-email-submit')).to_be_disabled()
            await page.evaluate("""async () => {
              window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:false}));
              await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            }""")
            await expect(page.locator('.login-google')).to_be_disabled()
            await expect(page.locator('.login-email-submit')).to_be_disabled()
            assert await page.locator('.login-page').get_attribute('data-login-state') == 'authenticating'
            await page.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
            await page.wait_for_function("""() => !document.querySelector('.login-google').disabled &&
              !document.querySelector('.login-email fieldset').disabled &&
              !document.querySelector('.login-email-submit').matches(':disabled') &&
              document.querySelector('.login-page').dataset.loginState==='idle'""")
            assert await page.evaluate('v1PageShows') == [False,True]
            assert await page.evaluate('v1OAuthCalls') == 1
            await page.evaluate("v1Reject(Object.assign(new Error('Cancelled'),{code:'auth/popup-closed-by-user'}))")
            await page.locator('[data-login-state=error]').wait_for()
            assert_status_slot(await status_metrics(page))
            await page.locator('.login-google').click()
            await page.locator('[data-login-state=authenticating]').wait_for()
            assert await page.evaluate('v1OAuthCalls') == 2
            await page.evaluate("v1Reject(Object.assign(new Error('Cancelled'),{code:'auth/popup-closed-by-user'}))")
            await page.locator('[data-login-state=error]').wait_for()
            await expect(page.locator('.login-google')).to_be_enabled()
            await expect(page.locator('.login-email-submit')).to_be_enabled()
            (out/'v1-pageshow.json').write_text(json.dumps({
                'mechanism':'Synthetic PageTransitionEvent in real Chrome; no native BFCache traversal claimed',
                'persistedFalseKeepsControlsDisabled':True,'persistedTrueEnablesControls':True,
                'freshUserRetryCallsProvider':True,
            },indent=2),encoding='utf-8')
            return 'Real React busy state: persisted:false keeps controls disabled; persisted:true re-enables Google/email; a fresh user click starts another attempt. Synthetic lifecycle event, not native BFCache traversal.'
        finally:
            await context.close()

    async def email_retry():
        context = await browser.new_context(viewport={'width':1360,'height':765})
        await context.route('**/*', allow_local)
        page = await context.new_page()
        email, password = 'v1-email-retry@example.test', 'V1-local-check-123!'
        auth_requests, page_errors, stages = [], [], []
        page.on('request',lambda request: auth_requests.append(request.url) if 'accounts:signInWithPassword' in request.url else None)
        page.on('pageerror',lambda error: page_errors.append(str(error)))
        try:
            await page.goto(base+'/login?next=/perfil')
            await page.get_by_role('button',name='Criar conta',exact=True).click()
            await page.locator('#login-email').fill(email)
            await page.locator('#login-password').fill(password)
            await page.locator('.login-email-submit').click()
            await page.locator('.app-shell').wait_for()
            uid = await page.evaluate("""async () => {
              window.fixtures=await import('/checks/auth-first/fixtures.ts');
              const uid=fixtures.services().auth.currentUser.uid;
              localStorage.setItem('speakup-onboarding-v1-done:uid:'+uid,'true');
              await fixtures.api.wallet.grantCoins('v1-email:seed',7);await fixtures.settle();
              await fixtures.api.auth.signOutAccount();return uid;
            }""")
            await page.locator('#login-email').wait_for()
            await page.locator('#login-email').fill(email)
            await page.locator('#login-password').fill('Wrong-local-password!')
            await page.locator('.login-email-submit').click()
            await page.locator('.login-status').filter(has_text='E-mail ou senha incorretos').wait_for()
            metrics = await status_metrics(page)
            assert_status_slot(metrics)
            stages.append({'stage':'wrong-password', **metrics})
            await expect(page.locator('.login-google')).to_be_enabled()
            await expect(page.locator('.login-email-submit')).to_be_enabled()
            assert await page.evaluate('fixtures.api.session.getAccountStatus().context===null')
            endpoint = f'http://127.0.0.1:18081/v1/projects/{project}/databases/(default)/documents/users/{uid}/srs/intro'
            response = await context.request.patch(endpoint,headers={'Authorization':'Bearer owner'},data={'fields':{'invalidFixture':{'booleanValue':True}}})
            assert response.ok, await response.text()
            await page.locator('#login-password').fill(password)
            await page.locator('.login-email-submit').click()
            retry = page.get_by_role('button',name='Tentar carregar novamente',exact=True)
            await retry.wait_for()
            assert await page.locator('.login-page').get_attribute('data-login-state') == 'error'
            metrics = await status_metrics(page)
            assert_status_slot(metrics)
            stages.append({'stage':'hydration-error', **metrics})
            assert await page.locator('.app-shell').count() == 0
            assert await page.locator('.login-email').count() == 0
            await expect(retry).to_be_enabled()
            await page.screenshot(path=str(out/'v1-email-hydration-error.png'))
            response = await context.request.patch(endpoint,headers={'Authorization':'Bearer owner'},data={'fields':{
                'schemaVersion':{'integerValue':'1'},'items':{'mapValue':{'fields':{}}},'updatedAt':{'stringValue':'2026-01-01'},
            }})
            assert response.ok, await response.text()
            await retry.click()
            await page.locator('.app-shell').wait_for()
            restored = await page.evaluate("""async () => ({uid:fixtures.services().auth.currentUser.uid,
              phase:fixtures.api.session.getAccountStatus().phase,wallet:(await fixtures.local()).wallet.coins})""")
            assert restored == {'uid':uid,'phase':'ready','wallet':7}, restored
            assert len(auth_requests) == 2, auth_requests
            assert not page_errors, page_errors
            (out/'v1-email-retry.json').write_text(json.dumps({'stages':stages,'restored':restored,
                'passwordSignInRequests':len(auth_requests),'pageErrors':page_errors},ensure_ascii=False,indent=2),encoding='utf-8')
            return 'Real email signup, rejected password, corrected password, schema hydration error and UI retry restore the same UID/7 coins; status stays directly below Google; no extra password sign-in on hydration retry or browser errors.'
        finally:
            await context.close()

    await run_case(39,'V1 auth error viewport bounds',viewport_bounds)
    await run_case(40,'V1 persisted pageshow busy recovery',pageshow_recovery)
    await run_case(41,'V1 email error and hydration retry',email_retry)
