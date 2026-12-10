"""Email flows use the real Firebase SDK and local demo emulators only."""
import asyncio
import json


async def fixtures(page):
    await page.evaluate("async()=>{window.fixtures=await import('/checks/auth-first/fixtures.ts')}")


async def email_flow(browser, base, project, out, allow_local):
    context = await browser.new_context(viewport={"width":1440,"height":900})
    await context.route('**/*', allow_local)
    page = await context.new_page()
    email, password = 'email-flow@example.test', 'Study-check-123!'
    entered, release = asyncio.Event(), asyncio.Event()
    async def hold_reads(route):
        if ':18081/' in route.request.url:
            entered.set()
            await release.wait()
        await allow_local(route)
    try:
        await page.goto(base+'/login?next=/perfil')
        await page.locator('.login-google').wait_for()
        requests = []
        page.on('request', lambda request: requests.append(request.url))
        await page.get_by_role('button',name='Esqueceu seu e-mail?',exact=True).click()
        helper = page.locator('#login-email-help')
        assert await helper.inner_text()=='Não lembra qual e-mail usou? Tente entrar com o botão do Google ou fale com a Speak UP em speakuprs@gmail.com para ajudarmos a localizar sua conta.'
        assert await helper.locator('a').get_attribute('href')=='mailto:speakuprs@gmail.com'
        assert not any(':19098/' in url or ':18081/' in url for url in requests),requests
        await page.get_by_role('button',name='Esqueceu seu e-mail?',exact=True).click()
        await page.get_by_role('button',name='Criar conta',exact=True).click()
        for width,height in [(1440,900),(1360,765),(390,844),(360,800),(844,390)]:
            await page.set_viewport_size({'width':width,'height':height})
            await page.screenshot(path=str(out/f'login-{width}-{height}-signup.png'),full_page=True)
            assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        await page.set_viewport_size({'width':1440,'height':900})
        await page.locator('#login-email').fill(email)
        await page.locator('#login-password').fill(password)
        await context.route('**/*', hold_reads)
        await page.get_by_role('button',name='Criar conta',exact=True).click()
        await asyncio.wait_for(entered.wait(),15)
        await page.locator('[data-login-state=loading_cloud]').wait_for()
        assert await page.locator('.app-shell').count()==0
        release.set()
        await context.unroute('**/*',hold_reads)
        await page.locator('.app-shell').wait_for()
        await fixtures(page)
        state = await page.evaluate("async()=>{await fixtures.settle();const uid=fixtures.services().auth.currentUser.uid;localStorage.setItem('speakup-onboarding-v1-done:uid:'+uid,'true');await fixtures.api.wallet.grantCoins('email:reward',25);await fixtures.api.engagement.recordGrammarAnswerEngagement('email:xp',true);await fixtures.settle();return {uid,phase:fixtures.api.session.getAccountStatus().phase,user:await fixtures.remote(),wallet:await fixtures.remote('wallet'),providers:fixtures.services().auth.currentUser.providerData.map(p=>p.providerId)}}")
        assert state['phase']=='ready' and state['providers']==['password'] and state['wallet']['coins']==25 and state['user']['totalXp']==10,state
        uid = state['uid']
        await page.goto(base+'/perfil')
        await page.get_by_role('button',name='Sair da conta',exact=True).wait_for()
        assert 'Conta conectada' in await page.locator('.dash-google-card').inner_text()
        await page.get_by_role('button',name='Sair da conta',exact=True).click()
        await page.locator('#login-email').wait_for()
        await page.get_by_role('button',name='Esqueci minha senha',exact=True).click()
        await page.locator('#login-email').fill(email)
        await page.get_by_role('button',name='Enviar instruções',exact=True).click()
        await page.locator('[data-login-state=reset_sent]').wait_for()
        confirmation = await page.locator('.login-status').inner_text()
        assert 'Se houver uma conta' in confirmation
        response = await context.request.get(f'http://127.0.0.1:19098/emulator/v1/projects/{project}/oobCodes')
        codes = (await response.json())['oobCodes']
        code = next(code['oobCode'] for code in codes if code['email']==email and code['requestType']=='PASSWORD_RESET')
        await fixtures(page)
        await page.evaluate("async code=>{const sdk=await import('/node_modules/.vite/deps/firebase_auth.js');await sdk.confirmPasswordReset(fixtures.services().auth,code,'Updated-check-456!')}",code)
        await page.locator('#login-email').fill('missing-address@example.test')
        await page.get_by_role('button',name='Enviar instruções',exact=True).click()
        await page.locator('[data-login-state=reset_sent]').wait_for()
        assert await page.locator('.login-status').inner_text()==confirmation
        for width,height in [(1440,900),(1360,765),(390,844),(360,800),(844,390)]:
            await page.set_viewport_size({'width':width,'height':height})
            await page.screenshot(path=str(out/f'login-{width}-{height}-reset.png'),full_page=True)
            assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        await page.get_by_role('button',name='Voltar para entrar',exact=True).click()
        await page.locator('#login-email').fill(email)
        await page.locator('#login-password').fill('Updated-check-456!')
        await page.get_by_role('button',name='Entrar',exact=True).click()
        await page.locator('.app-shell').wait_for()
        await fixtures(page)
        restored = await page.evaluate("async()=>({uid:fixtures.services().auth.currentUser.uid,local:await fixtures.local(),remote:await fixtures.remote()})")
        assert restored['uid']==uid and restored['local']['wallet']['coins']==25 and restored['remote']['totalXp']==10,restored
        assert await page.get_by_role('button',name='Sair da conta',exact=True).count()==1
        return 'Real signup blocks on server reads; password reset completed with emulator code; signin restores same UID, wallet and XP; helper performs no account lookup.'
    finally:
        release.set()
        await context.close()


async def email_errors(browser, base, allow_local):
    context = await browser.new_context()
    await context.route('**/*',allow_local)
    page = await context.new_page()
    try:
        await page.goto(base+'/login')
        await page.locator('#login-email').wait_for()
        requests=[]
        page.on('request',lambda request: requests.append(request.url) if ':19098/' in request.url else None)
        await page.get_by_role('button',name='Esqueci minha senha',exact=True).click()
        for value in ['', 'invalid', 'one@two', 'a b@example.test']:
            await page.locator('#login-email').fill(value)
            await page.get_by_role('button',name='Enviar instruções',exact=True).click()
            await page.locator('.login-status').filter(has_text='Informe um e-mail válido.').wait_for()
        assert not requests,requests
        await page.get_by_role('button',name='Voltar para entrar',exact=True).click()
        await page.locator('#login-email').fill('error@example.test')
        await page.get_by_role('button',name='Entrar',exact=True).click()
        await page.locator('.login-status').filter(has_text='Informe sua senha.').wait_for()
        await page.get_by_role('button',name='Criar conta',exact=True).click()
        await page.locator('#login-password').fill('123')
        await page.get_by_role('button',name='Criar conta',exact=True).click()
        await page.locator('.login-status').filter(has_text='pelo menos 6 caracteres').wait_for()
        assert not requests,requests
        await fixtures(page)
        failures = [
            ('signin','INVALID_LOGIN_CREDENTIALS','E-mail ou senha incorretos'),
            ('signup','EMAIL_EXISTS','Não foi possível criar a conta'),
            ('signup','WEAK_PASSWORD : Password should be at least 6 characters','Escolha uma senha mais forte'),
            ('signin','INVALID_EMAIL','Informe um e-mail válido'),
            ('signin','TOO_MANY_ATTEMPTS_TRY_LATER','Muitas tentativas'),
            ('signin','OPERATION_NOT_ALLOWED','não está disponível'),
            ('signin','FEDERATED_USER_ID_ALREADY_LINKED','Não foi possível concluir'),
            ('signin','NEED_CONFIRMATION','Use o método de acesso'),
        ]
        for mode,code,expected in failures:
            async def fail(route):
                body = {'needConfirmation': True} if code=='NEED_CONFIRMATION' else {'error':{'code':400,'message':code}}
                await route.fulfill(status=400,content_type='application/json',body=json.dumps(body))
            await context.route('**/accounts:sign*',fail)
            result=await page.evaluate("async mode=> mode==='signup'?fixtures.api.auth.signUpWithEmail('error@example.test','Long-check-123!'):fixtures.api.auth.signInWithEmail('error@example.test','Long-check-123!')",mode)
            assert result['status']=='error' and expected in result['message'],(code,result)
            assert await page.evaluate('fixtures.services().auth.currentUser===null && fixtures.api.session.getAccountStatus().context===null')
            await context.unroute('**/accounts:sign*',fail)
        async def offline(route): await route.abort()
        await context.route('**/accounts:sign*',offline)
        result=await page.evaluate("fixtures.api.auth.signInWithEmail('error@example.test','Long-check-123!')")
        assert result['status']=='error' and 'internet' in result['message'],result
        assert await page.locator('.app-shell').count()==0
        return 'Empty/invalid email and short/empty passwords make no Auth requests; SDK error mappings remain recoverable without anonymous fallback.'
    finally: await context.close()


async def rejected_providers(browser, base, allow_local):
    context=await browser.new_context()
    await context.route('**/*',allow_local)
    try:
        page=await context.new_page()
        await page.goto(base+'/login')
        await page.locator('#login-email').wait_for()
        await fixtures(page)
        for kind in ['anonymous','custom']:
            await page.evaluate('kind=>fixtures.rejectedProvider(kind)',kind)
            await page.wait_for_function('fixtures.api.auth.getAccountUser()===null && fixtures.api.session.getAccountStatus().context===null')
            assert await page.locator('.app-shell').count()==0
            names=await page.evaluate('async()=> (await indexedDB.databases()).map(db=>db.name)')
            assert not any(name.startswith('practice-progress') for name in names),names
        return 'Real anonymous and custom-token sessions cannot enter the gate or open progress databases.'
    finally: await context.close()
