"""Track A: onboarding on existing accounts (A1), cloud identity on a second device (A2) and the
avatar's first wallet read (A3). Real app in Chrome, IndexedDB and demo Firestore; failures and
delays are injected only at IndexedDB transaction creation."""
import asyncio

WIZARD = 'dialog[open]:has(.onboarding-steps)'
WIZARD_TITLE = 'Bem-vindo ao Speak UP Study!'
FLAG = "localStorage.getItem('speakup-onboarding-v1-done:uid:'+uid)"
REWARDS = {'starter:mission-profile-complete': 30, 'starter:mission-google-signin': 50}

# Equipped-avatar sites only: shop catalog previews legitimately draw default-skin bodies.
PROBE = """() => {
  const skins = svg => [...svg.querySelectorAll('image')].map(i => ((i.getAttribute('href') || '').match(/base-body\\/[^/]+\\/([a-z]+)\\./) || [])[1]).filter(Boolean);
  const painted = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility === 'visible'; };
  const sites = {
    header: [...document.querySelectorAll('.topbar-profile__avatar svg, .canvas-header .home-user-block__avatar svg')],
    home: [...document.querySelectorAll('.home-user-block__avatar svg')].filter(svg => !svg.closest('.canvas-header')),
    profile: [...document.querySelectorAll('.dash-profile-card .pixel-avatar-frame--stage svg')],
    shop: [...document.querySelectorAll('svg.shop-stage__avatar')],
    league: [...document.querySelectorAll('.league-avatar-chip.is-player svg')],
  };
  return Object.fromEntries(Object.entries(sites).map(([site, list]) => [site, {
    painted: list.filter(painted).map(skins).flat(),
    pending: list.filter(svg => svg.classList.contains('pixel-avatar--pending')).length,
    // The avatar's box inside its frame, and the frame's size: what a pending avatar could shift.
    boxes: list.map(svg => { const r = svg.getBoundingClientRect(), f = svg.parentElement.getBoundingClientRect();
      return [r.left - f.left, r.top - f.top, r.width, r.height, f.width, f.height]; }),
    frames: list.map(svg => { const f = svg.parentElement.getBoundingClientRect(); return [f.left, f.top]; }),
  }]));
}"""

# Fails readAvatarWallet (its own readonly transaction); hydration uses multi-store transactions.
FAIL_WALLET_READS = """(() => {
  const original = IDBDatabase.prototype.transaction;
  window.__walletReadFailures = 0;
  IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
    const names = [].concat(stores);
    if (mode === 'readonly' && names.length === 1 && names[0] === 'avatarWallet' && this.name.startsWith('practice-progress')) {
      window.__walletReadFailures++;
      throw new DOMException('Injected wallet read failure', 'UnknownError');
    }
    return original.call(this, stores, mode, ...rest);
  };
})()"""

# Holds readAvatarWallet open while __holdWalletReads, and records every frame in which an equipped
# avatar is painted with the default (light) skin. A held read also delays overlapping wallet writes
# (e.g. the sign-in reward), so the page may show AccountGate's transient payment notice meanwhile.
HOLD_WALLET_READS = """(() => {
  window.__holdWalletReads = true; window.__heldWalletReads = 0; window.__flash = [];
  const original = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
    const tx = original.call(this, stores, mode, ...rest);
    const names = [].concat(stores);
    if (window.__holdWalletReads && mode === 'readonly' && names.length === 1 && names[0] === 'avatarWallet') {
      window.__heldWalletReads++;
      const keep = () => { const request = tx.objectStore('avatarWallet').get('local-player'); request.onsuccess = () => { if (window.__holdWalletReads) keep(); }; };
      keep();
    }
    return tx;
  };
  const SITES = '.topbar-profile__avatar svg, .home-user-block__avatar svg, .dash-profile-card .pixel-avatar-frame--stage svg, svg.shop-stage__avatar, .league-avatar-chip.is-player svg';
  const tick = () => {
    for (const svg of document.querySelectorAll(SITES)) {
      const r = svg.getBoundingClientRect();
      if (!r.width || getComputedStyle(svg).visibility !== 'visible') continue;
      if ([...svg.querySelectorAll('image')].some(i => /base-body\\/[^/]+\\/light\\./.test(i.getAttribute('href') || '')))
        window.__flash.push({ path: location.pathname, site: svg.getAttribute('class') || svg.parentElement.className });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()"""

# Same-tab account switch. Installed with evaluate (no reload), so the module's session cache from
# account A survives into B. Holds readAvatarWallet while __holdWalletReads and, in every frame where
# a signed-in account other than __uidA is active, records each painted equipped-avatar skin with
# the test's __phase. __bFrames proves the sampler ran under B (so an empty record is not vacuous).
CROSS_ACCOUNT_SAMPLER = """(() => {
  window.__holdWalletReads = false; window.__heldWalletReads = 0; window.__phase = 'A'; window.__underB = {}; window.__bFrames = 0;
  const original = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
    const tx = original.call(this, stores, mode, ...rest);
    const names = [].concat(stores);
    if (window.__holdWalletReads && mode === 'readonly' && names.length === 1 && names[0] === 'avatarWallet') {
      window.__heldWalletReads++;
      const keep = () => { const request = tx.objectStore('avatarWallet').get('local-player'); request.onsuccess = () => { if (window.__holdWalletReads) keep(); }; };
      keep();
    }
    return tx;
  };
  const SITES = '.topbar-profile__avatar svg, .home-user-block__avatar svg, .dash-profile-card .pixel-avatar-frame--stage svg, svg.shop-stage__avatar, .league-avatar-chip.is-player svg';
  const tick = () => {
    const uid = window.fixtures.api.session.getAccountStatus().context?.uid;
    if (uid && uid !== window.__uidA) {
      window.__bFrames++;
      for (const svg of document.querySelectorAll(SITES)) {
        const r = svg.getBoundingClientRect();
        if (!r.width || getComputedStyle(svg).visibility !== 'visible') continue;
        for (const image of svg.querySelectorAll('image')) {
          const skin = ((image.getAttribute('href') || '').match(/base-body\\/[^/]+\\/([a-z]+)\\./) || [])[1];
          if (skin) window.__underB[[window.__phase, skin, location.pathname, svg.getAttribute('class') || svg.parentElement.className].join('|')] = true;
        }
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()"""


async def onboarding_checks(browser, account, run_case, base, out):
    async def device(name, overrides=None, default_equipped=False, seed=True):
        """A fresh browser context is a new device: empty IndexedDB, cloud docs seeded for the UID."""
        context, page, info = await account(browser, name, seed=seed and overrides is None)
        if overrides is not None:
            await page.evaluate("""o => fixtures.setup(o.name, true, 500, { user: o.user,
              wallet: { ...o.wallet, ...(o.defaultEquipped ? { equipped: fixtures.api.wallet.createDefaultAvatarWallet().equipped } : {}) } })""",
                {'name': name, 'user': overrides.get('user', {}), 'wallet': overrides.get('wallet', {}), 'defaultEquipped': default_equipped})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        return context, page, info['uid'], errors

    async def open_app(page, route='/'):
        await page.goto(base + route)
        await page.locator('.app-shell').wait_for()
        await page.evaluate("async () => { window.fixtures = await import('/checks/auth-first/fixtures.ts'); }")

    async def decided(page, uid):
        await page.wait_for_function(f"uid => document.querySelector('{WIZARD}') || {FLAG} === 'true'", arg=uid, timeout=20000)

    async def assert_suppressed(page, uid):
        await decided(page, uid)
        await asyncio.sleep(.6)  # no late auto-open once the decision is recorded
        state = await page.evaluate(f"uid => ({{flag: {FLAG}, open: document.querySelectorAll('{WIZARD}').length}})", uid)
        assert state == {'flag': 'true', 'open': 0}, state

    async def assert_opened(page, uid):
        await decided(page, uid)
        await page.get_by_role('dialog', name=WIZARD_TITLE).wait_for()
        assert await page.evaluate(f"uid => {FLAG}", uid) is None

    async def local(page):
        return await page.evaluate("async () => { const l = await fixtures.local(); return { profile: l.engagement.profile, totalXp: l.engagement.state.totalXp, wallet: l.wallet, intents: Object.keys(l.metadata.intents) }; }")

    async def cloud(page):
        return await page.evaluate("async () => { const result = await fixtures.settle(); return { result, user: await fixtures.remote(), wallet: await fixtures.remote('wallet') }; }")

    def profile_intents(state):
        return [key for key in state['intents'] if key.startswith('profile.')]

    def expected_coins(start, wallet):
        """Coins explained by the starting balance plus the receipts paid on this device."""
        return start + sum(amount for event, amount in REWARDS.items() if wallet['processedCoinEvents'].get(event))

    async def submit_name(page, nickname, learner=None, finish='Começar agora!'):
        if learner is not None:
            await page.get_by_label('Seu nome (opcional)').fill(learner)
        await page.get_by_label('Como prefere ser chamado? (apelido)').fill(nickname)
        await page.get_by_role('button', name='Continuar', exact=True).click()
        await page.get_by_role('dialog', name='Como aproveitar ao máximo').wait_for()
        await page.get_by_role('button', name='Continuar', exact=True).click()
        await page.get_by_role('dialog', name='Seu progresso em qualquer aparelho').wait_for()
        await page.get_by_role('button', name=finish, exact=True).click()
        await page.locator(WIZARD).wait_for(state='detached', timeout=10000)

    async def t1_second_device():
        context, page, uid, errors = await device('onb-device-two')
        try:
            assert await page.evaluate(f"uid => {FLAG}", uid) is None
            await open_app(page, '/')
            await assert_suppressed(page, uid)
            early = await local(page)
            assert early['profile']['displayName'] == 'Perfil PC' and not profile_intents(early), early
            equipped = early['wallet']['equipped']
            assert equipped['skinTone'] == 'tan', equipped
            for route, label, width, height, sites in [('/', 'home', 1360, 765, ['home']),
                                                       ('/perfil', 'profile', 1360, 765, ['header', 'profile']),
                                                       ('/loja', 'shop-desktop', 1360, 765, ['header', 'shop']),
                                                       ('/loja', 'shop-mobile', 390, 844, ['header', 'shop'])]:
                await page.set_viewport_size({'width': width, 'height': height})
                await open_app(page, route)
                await page.wait_for_function(f"sites => {{ const p = ({PROBE})(); return sites.every(site => p[site].painted.includes('tan')); }}", arg=sites, timeout=15000)
                probe = await page.evaluate(PROBE)
                painted = {site: probe[site]['painted'] for site in probe if probe[site]['painted']}
                assert all(skin == 'tan' for skins in painted.values() for skin in skins), (route, width, painted)
                assert await page.locator(WIZARD).count() == 0, route
                await page.screenshot(path=str(out / f'onboarding-t1-{label}.png'), full_page=True)
            before_sync = await local(page)
            assert not profile_intents(before_sync), before_sync['intents']
            remote = await cloud(page)
            after = await local(page)
            assert remote['result']['status'] == 'synced', remote
            assert {k: remote['user'][k] for k in ('displayName', 'avatarId', 'avatarTone')} == {'displayName': 'Perfil PC', 'avatarId': 'owl', 'avatarTone': 'green'}, remote['user']
            assert remote['wallet']['equipped'] == equipped and after['wallet']['equipped'] == equipped, (remote['wallet'], after['wallet'])
            assert not after['wallet']['processedCoinEvents'].get('starter:mission-profile-complete'), after['wallet']
            assert after['wallet']['coins'] == expected_coins(500, after['wallet']) == remote['wallet']['coins'], (after['wallet'], remote['wallet'])
            assert not errors, errors
            return 'No UID flag on device 2: wizard stays closed, flag becomes true, zero profile.* intents, cloud name/avatar/equipped unchanged after sync, no profile reward; tan in Home, header+Profile, header+Shop desktop and mobile.'
        finally:
            await context.close()

    async def t2_brand_new():
        context, page, uid, errors = await device('onb-brand-new', seed=False)
        try:
            # A shared browser where someone finished onboarding before per-account keys: not honored.
            await page.evaluate("localStorage.setItem('speakup-onboarding-v1-done', 'true')")
            await open_app(page, '/')
            await assert_opened(page, uid)
            # "Conectar Google" persists the identity a second time: the reward must still be paid once.
            await submit_name(page, 'Novo Aparelho', finish='Conectar Google')
            await page.wait_for_url('**/perfil')
            await page.wait_for_function("async () => (await fixtures.local()).wallet.processedCoinEvents['starter:mission-profile-complete'] === true", timeout=10000)
            remote = await cloud(page)
            after = await local(page)
            assert remote['result']['status'] == 'synced', remote
            assert after['profile']['displayName'] == remote['user']['displayName'] == 'Novo Aparelho', (after['profile'], remote['user'])
            assert after['wallet']['coins'] == expected_coins(0, after['wallet']) == remote['wallet']['coins'], (after['wallet'], remote['wallet'])
            assert remote['wallet']['processedCoinEventIds'].count('starter:mission-profile-complete') == 1, remote['wallet']
            assert await page.evaluate(f"uid => {FLAG}", uid) == 'true'
            assert not errors, errors
            return f"Wizard opens for a brand-new account despite the legacy global done key; nickname syncs; profile reward 30 paid once across two submissions (coins={after['wallet']['coins']})."
        finally:
            await context.close()

    async def suppressed_by(name, overrides, default_equipped, check):
        context, page, uid, errors = await device(name, overrides, default_equipped)
        try:
            await open_app(page, '/')
            await assert_suppressed(page, uid)
            state = await local(page)
            check(state)
            assert not profile_intents(state) and not errors, (state['intents'], errors)
            remote = await cloud(page)
            assert remote['user']['displayName'] == overrides['user']['displayName'], remote['user']
            return state
        finally:
            await context.close()

    async def t3_custom_avatar():
        def check(state):
            assert state['totalXp'] == 0 and state['profile']['displayName'] == 'Estudante', state
            assert state['wallet']['equipped']['skinTone'] == 'tan' and not state['wallet']['ownedItemIds'], state['wallet']
        await suppressed_by('onb-custom-avatar', {'user': {'displayName': 'Estudante', 'totalXp': 0, 'weeklyXp': 0}}, False, check)
        return '0 XP, default name, no items, customized avatar (tan): onboarding suppressed and flag recorded.'

    async def t4_custom_nickname():
        def check(state):
            assert state['totalXp'] == 0 and not state['wallet']['ownedItemIds'], state
            assert state['wallet']['equipped']['skinTone'] == 'light' and state['profile']['displayName'] == 'Apelido Nuvem', state
        await suppressed_by('onb-custom-nickname', {'user': {'displayName': 'Apelido Nuvem', 'totalXp': 0, 'weeklyXp': 0}}, True, check)
        return '0 XP, default loadout, no items, custom cloud nickname: onboarding suppressed and flag recorded.'

    async def t5_default_cloud_doc():
        context, page, uid, errors = await device('onb-default-cloud', {'user': {'displayName': 'Estudante', 'totalXp': 0, 'weeklyXp': 0}}, True)
        try:
            await open_app(page, '/')
            await assert_opened(page, uid)
            before = await local(page)
            await submit_name(page, 'Nome Novo', learner='Ana Paula Teste')
            remote = await cloud(page)
            after = await local(page)
            assert remote['result']['status'] == 'synced', remote
            assert {k: remote['user'][k] for k in ('displayName', 'avatarId', 'avatarTone')} == {'displayName': 'Nome Novo', 'avatarId': 'owl', 'avatarTone': 'green'}, remote['user']
            assert after['profile']['learnerName'] == 'Ana Paula Teste' and 'learnerName' not in remote['user'], (after['profile'], remote['user'])
            assert 'Ana Paula Teste' not in str(remote), 'learnerName reached Firestore'
            assert before['wallet']['equipped'] == after['wallet']['equipped'] == remote['wallet']['equipped'], (before['wallet'], remote['wallet'])
            assert not errors, errors
            return "All-default cloud doc (Estudante, 0 XP, no items, default loadout): wizard opens; 'Nome Novo' replaces Estudante; avatarId/avatarTone/equipped untouched; learnerName stays local."
        finally:
            await context.close()

    async def t6_wallet_read_error():
        results = []
        for name, overrides, opens in [('onb-wallet-error-existing', None, False),
                                       ('onb-wallet-error-custom-avatar', {'user': {'displayName': 'Estudante', 'totalXp': 0, 'weeklyXp': 0}}, True)]:
            context, page, uid, errors = await device(name, overrides)
            try:
                await page.add_init_script(script=FAIL_WALLET_READS)
                await open_app(page, '/')
                if opens:
                    # Its tan loadout is unreadable: only the default name and 0 XP count, so it opens.
                    await assert_opened(page, uid)
                    await page.get_by_role('button', name='Pular', exact=True).click()
                    await page.locator(WIZARD).wait_for(state='detached')
                    assert await page.evaluate(f"uid => {FLAG}", uid) == 'true'
                else:
                    await assert_suppressed(page, uid)
                failures = await page.evaluate('window.__walletReadFailures')
                assert failures > 0, 'wallet read was never attempted'
                assert await page.locator('.app-shell').count() == 1 and not errors, errors
                state = await local(page)
                assert not profile_intents(state), state['intents']
                results.append(f"{name}: {'opened' if opens else 'suppressed'} after {failures} failed reads")
            finally:
                await context.close()
        return 'Wallet read throws, no crash; engagement signals decide: ' + '; '.join(results)

    async def t7_manual_reopen():
        context, page, uid, errors = await device('onb-manual-reopen')
        try:
            await open_app(page, '/perfil')
            await assert_suppressed(page, uid)
            await page.get_by_role('button', name='Rever guia inicial').click()
            await page.get_by_role('dialog', name=WIZARD_TITLE).wait_for()
            assert await page.get_by_label('Como prefere ser chamado? (apelido)').input_value() == 'Perfil PC'
            await page.get_by_role('button', name='Pular', exact=True).click()
            await page.locator(WIZARD).wait_for(state='detached')
            state = await local(page)
            assert state['profile']['displayName'] == 'Perfil PC' and not profile_intents(state) and not errors, (state, errors)
            return 'Existing account: auto-open suppressed, Profile "Rever guia inicial" still opens the wizard prefilled with the cloud nickname; skip writes nothing.'
        finally:
            await context.close()

    async def t8_cloud_receipt():
        overrides = {'user': {'displayName': 'Estudante', 'totalXp': 0, 'weeklyXp': 0}, 'wallet': {'processedCoinEventIds': ['starter:mission-profile-complete']}}
        context, page, uid, errors = await device('onb-cloud-receipt', overrides, True)
        try:
            await open_app(page, '/')
            await assert_opened(page, uid)
            await submit_name(page, 'Recibo Nuvem', finish='Conectar Google')
            await page.wait_for_url('**/perfil')
            # The production grant again, directly: the receipt hydrated from the cloud must refuse it.
            await page.evaluate("fixtures.api.wallet.completeStarterMission('mission-profile-complete')")
            remote = await cloud(page)
            after = await local(page)
            assert remote['result']['status'] == 'synced' and remote['user']['displayName'] == 'Recibo Nuvem', remote
            google = REWARDS['starter:mission-google-signin'] if after['wallet']['processedCoinEvents'].get('starter:mission-google-signin') else 0
            assert after['wallet']['coins'] == 500 + google == remote['wallet']['coins'], (after['wallet'], remote['wallet'])
            assert remote['wallet']['lifetimeCoinsEarned'] == 500 + google, remote['wallet']
            assert not errors, errors
            return f"Cloud receipt starter:mission-profile-complete: wizard submit (twice) and a direct grant pay nothing (coins {after['wallet']['coins']} = 500 seed + {google} sign-in)."
        finally:
            await context.close()

    async def a3_first_read():
        context, page, uid, errors = await device('onb-avatar-first-read')
        try:
            await page.add_init_script(script=HOLD_WALLET_READS)
            # First mount: the wallet read is held, so only a placeholder wallet exists.
            await open_app(page, '/')
            await page.wait_for_function('window.__heldWalletReads > 0')
            await asyncio.sleep(.4)
            held = await page.evaluate(PROBE)
            flash = await page.evaluate('window.__flash')
            assert not flash, flash[:5]
            assert held['home']['pending'] >= 1 and not held['home']['painted'], held['home']
            await page.evaluate('window.__holdWalletReads = false')
            await page.wait_for_function(f"() => ({PROBE})().home.painted.includes('tan')")
            loaded = await page.evaluate(PROBE)
            assert loaded['home']['boxes'] == held['home']['boxes'], (held['home'], loaded['home'])
            # Remounts after client-side navigation start from the session's last read, even while held.
            for click, site in [(page.locator('.desktop-sidebar button').filter(has_text='Loja').first, 'shop'),
                                (page.locator('.canvas-header .home-user-block'), 'profile')]:
                await page.evaluate('window.__holdWalletReads = true')
                held_before = await page.evaluate('window.__heldWalletReads')
                await click.click()
                await page.wait_for_function('n => window.__heldWalletReads > n', arg=held_before)
                await page.wait_for_function(f"site => ({PROBE})()[site].painted.length > 0", arg=site)
                probe = await page.evaluate(PROBE)
                assert set(probe[site]['painted']) == set(probe['header']['painted']) == {'tan'}, (site, probe)
                await page.evaluate('window.__holdWalletReads = false')
            flash = await page.evaluate('window.__flash')
            assert not flash, flash[:5]
            # League player chip on a cold mount.
            await open_app(page, '/liga')
            await page.locator('.league-avatar-chip.is-player').first.wait_for()
            await asyncio.sleep(.3)
            held = await page.evaluate(PROBE)
            assert held['league']['pending'] >= 1 and not held['league']['painted'], held['league']
            await page.evaluate('window.__holdWalletReads = false')
            await page.wait_for_function(f"() => ({PROBE})().league.painted.includes('tan')")
            loaded = await page.evaluate(PROBE)
            assert loaded['league']['boxes'] == held['league']['boxes'], (held['league'], loaded['league'])
            flash = await page.evaluate('window.__flash')
            assert not flash and not errors, (flash[:5], errors)
            return 'Held first read: Home/header/League avatars keep their boxes hidden (no default frame, no shift); Shop/Profile remounts show tan from the session cache while reads are held.'
        finally:
            await context.close()

    async def a3_cross_account():
        # B exists in the cloud with its own 'deep' skin, seeded from another device first.
        context_b, page_b, _, _ = await device('onb-iso-b', seed=False)
        try:
            await page_b.evaluate("""() => fixtures.setup('onb-iso-b', true, 500, { user: { displayName: 'Conta B' },
              wallet: { equipped: { ...fixtures.api.wallet.createDefaultAvatarWallet().equipped, skinTone: 'deep' } } })""")
        finally:
            await context_b.close()
        context, page, uid_a, errors = await device('onb-iso-a')  # A: tan, Perfil PC
        try:
            # A's Shop mount makes A's wallet the session's last read.
            await open_app(page, '/loja')
            await page.wait_for_function(f"() => {{ const p = ({PROBE})(); return p.header.painted.includes('tan') && p.shop.painted.includes('tan'); }}", timeout=20000)
            await page.evaluate("uid => { window.__uidA = uid; }", uid_a)
            await page.evaluate(CROSS_ACCOUNT_SAMPLER)
            logout = await page.evaluate("async () => fixtures.api.auth.signOutAccount()")
            phase = await page.evaluate("() => fixtures.api.session.getAccountStatus().phase")
            assert logout['status'] == 'synced' and phase == 'signed_out', (logout, phase)
            # B signs in, same tab, with every one of B's wallet reads held.
            await page.evaluate("() => { window.__phase = 'held'; window.__holdWalletReads = true; }")
            uid_b = await page.evaluate("async () => (await fixtures.setup('onb-iso-b', false)).uid")
            assert uid_b != uid_a, uid_b
            await page.wait_for_function("uid => { const s = fixtures.api.session.getAccountStatus(); return s.phase === 'ready' && s.context?.uid === uid; }", arg=uid_b, timeout=20000)
            await page.wait_for_function("() => window.__heldWalletReads > 0 && document.querySelector('svg.shop-stage__avatar') && document.querySelector('.topbar-profile__avatar svg, .canvas-header .home-user-block__avatar svg')", timeout=15000)
            await asyncio.sleep(.8)
            held = await page.evaluate(PROBE)
            path = await page.evaluate('location.pathname')
            seen = [key.split('|') for key in await page.evaluate('Object.keys(window.__underB)')]
            assert not [s for s in seen if s[1] == 'tan'], ("A's tan painted under B", seen)
            assert path == '/loja' and held['header']['pending'] >= 1 and held['shop']['pending'] >= 1, (path, held['header'], held['shop'])
            assert not any(held[site]['painted'] for site in held), ('B painted before its own first read', held)
            # Release: B's own read paints deep in the header and the Shop stage.
            await page.evaluate("() => { window.__holdWalletReads = false; window.__phase = 'released'; }")
            await page.wait_for_function(f"() => {{ const p = ({PROBE})(); return p.header.painted.includes('deep') && p.shop.painted.includes('deep'); }}", timeout=15000)
            # Client-side remounts under B with reads held again: only B's cached wallet can paint.
            for click, site in [(page.locator('.canvas-header .home-user-block'), 'profile'),
                                (page.locator('.desktop-sidebar button').filter(has_text='Início').first, 'home')]:
                await page.evaluate("() => { window.__holdWalletReads = true; window.__phase = 'remount'; }")
                held_before = await page.evaluate('window.__heldWalletReads')
                await click.click()
                await page.wait_for_function('n => window.__heldWalletReads > n', arg=held_before, timeout=15000)
                await page.wait_for_function(f"site => ({PROBE})()[site].painted.length > 0", arg=site, timeout=15000)
                probe = await page.evaluate(PROBE)
                await page.evaluate("() => { window.__holdWalletReads = false; window.__phase = 'released'; }")
                # Home shows its own user block instead of the topbar avatar, so the header may be empty there.
                assert set(probe[site]['painted']) == {'deep'} and set(probe['header']['painted']) <= {'deep'}, (site, probe)
            frames = await page.evaluate('window.__bFrames')
            seen = [key.split('|') for key in await page.evaluate('Object.keys(window.__underB)')]
            assert frames > 0, 'sampler never ran under B (page reloaded?)'
            assert not [s for s in seen if s[0] == 'held'], ('painted while B\'s first read was held', seen)
            assert {s[1] for s in seen} == {'deep'}, ('non-B skin painted under B (A or default flash)', seen)
            assert {s[0] for s in seen} == {'released', 'remount'} and not errors, (seen, errors)
            return f"logout synced; B's first mount on /loja held: header {held['header']['pending']} + shop {held['shop']['pending']} pending, 0 painted; tan never under B in {frames} frames; deep after release; Profile/Home remounts paint deep from B's cache."
        finally:
            await context.close()

    for number, name, operation in [(42, 'T1 second device keeps cloud identity, no onboarding', t1_second_device),
                                    (43, 'T2 brand-new account onboarding and single reward', t2_brand_new),
                                    (44, 'T3 0 XP with custom avatar suppresses onboarding', t3_custom_avatar),
                                    (45, 'T4 0 XP with custom nickname suppresses onboarding', t4_custom_nickname),
                                    (46, 'T5 all-default cloud doc opens onboarding', t5_default_cloud_doc),
                                    (47, 'T6 wallet read error falls back to engagement signals', t6_wallet_read_error),
                                    (48, 'T7 manual reopen from Profile', t7_manual_reopen),
                                    (49, 'T8 cloud profile receipt pays nothing again', t8_cloud_receipt),
                                    (50, 'A3 no default avatar during first wallet read', a3_first_read),
                                    (51, 'A3 wallet cache isolated across same-tab account switch', a3_cross_account)]:
        await run_case(number, name, operation)
