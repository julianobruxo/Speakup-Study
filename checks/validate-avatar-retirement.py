"""Retirement regressions against a local Vite app, using real browser IndexedDB and rendering.

Run: py -B checks/validate-avatar-retirement.py --url http://127.0.0.1:5798 --out <scratch-dir>
Requires local Playwright and Chrome. Firebase hosts are blocked; no remote data is written.
"""
from pathlib import Path
import argparse
import json
import re
import tempfile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
REMOVED_IDS = ['acc-cap-red', 'acc-flatcap-navy', 'special-wizard', 'special-astronaut', 'outfit-armadura-real']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:5798')
    parser.add_argument('--out', default=str(Path(tempfile.gettempdir()) / 'avatar-retirement'))
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    items = json.loads((ROOT / 'scripts/avatar-art/items.json').read_text())
    production = json.loads((ROOT / 'scripts/avatar-art/production.json').read_text())
    manifest = (ROOT / 'src/content/avatars/refinedSprites.ts').read_text()
    assert not set(REMOVED_IDS) & items.keys()
    assert not any(id in json.dumps(production) or id in manifest for id in REMOVED_IDS)
    assert not [p for p in (ROOT / 'public').rglob('*.png') if p.stem in REMOVED_IDS or p.stem.endswith('--under-hat')]
    errors, failed_requests, screens = [], [], []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        context = browser.new_context(viewport={'width': 1376, 'height': 768}, reduced_motion='reduce')
        context.add_init_script("localStorage.setItem('speakup-onboarding-v1-done','true');localStorage.setItem('ingles-em-jogo-animations','false');")
        context.route(re.compile(r'https://[^/]*(?:googleapis|firebaseapp|firebaseio)\.(?:com|org)/'), lambda route: route.abort())
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('response', lambda response: failed_requests.append([response.status, response.url])
                if response.url.startswith(args.url) and response.status >= 400 else None)
        page.goto(args.url + '/loja')
        page.wait_for_selector('.shop-stage__avatar')
        results = page.evaluate("""async ids => {
          const c = await import('/src/content/avatars/catalog.ts');
          const w = await import('/src/services/progress/avatarWallet.ts');
          const db = await import('/src/services/progress/localProgress.ts');
          const same = (a,b,msg) => { if(JSON.stringify(a)!==JSON.stringify(b)) throw Error(msg+': '+JSON.stringify({a,b})); };
          const check = (value,msg) => { if(!value) throw Error(msg); };
          const slots = ['hair','outfit','shoes','accessory','specialSet'];
          const kept = c.AVATAR_CATALOG.find(i=>i.slot==='outfit' && i.price>0 && !i.comingSoon && !i.retired && !i.legacy);
          const owned = [...ids,kept.id,'acc-glasses-navy'];
          const loadout = {...c.DEFAULT_AVATAR_LOADOUT,bodyType:'fit-f',skinTone:'deep',eyes:'cautious',
            hair:'hair-free-long:rosa',outfit:kept.id,accessory:'acc-glasses-navy'};
          const base = {...w.createDefaultAvatarWallet(),coins:710,lifetimeCoinsEarned:1000,lifetimeCoinsSpent:290,
            ownedItemIds:owned,equipped:loadout,processedCoinEvents:{'historical-purchase':true},updatedAt:12345};
          async function stored(write) {
            const database=await db.getProgressDatabase();
            return new Promise((resolve,reject)=>{
              const tx=database.transaction(db.WALLET_STORE,write?'readwrite':'readonly');
              const request=write?tx.objectStore(db.WALLET_STORE).put(write):tx.objectStore(db.WALLET_STORE).get('local-player');
              tx.oncomplete=()=>resolve(request.result);tx.onerror=()=>reject(tx.error);
            });
          }
          same(w.sanitizeOwnedItemIds([...owned,'unknown-item',ids[0],null,' '+ids[1]+' ']),owned,'ownership retained without accepting unknown IDs');
          for(const id of ids) {
            check(!c.getAvatarItem(id) && !c.isValidAvatarCatalogId(id),'removed from catalog '+id);
            check(!c.AVATAR_CATALOG.some(i=>i.id===id),'no catalog record '+id);
          }
          let scenarios=0;
          for(const [id,slot] of ids.map((id,i)=>[id,i<2?'accessory':i<4?'specialSet':'outfit'])) {
            const raw={...base,equipped:{...loadout,[slot]:id}};
            const expected={...raw,equipped:{...loadout,[slot]:null}};
            await stored(raw);
            same(await w.readAvatarWallet(),expected,'safe legacy wallet load '+id);
            same(await stored(),raw,'load leaves historical data untouched '+id);
            const remote={...raw,processedCoinEventIds:Object.keys(raw.processedCoinEvents)};
            delete remote.processedCoinEvents;
            same(w.mergeWalletStates(raw,remote).merged,expected,'same-wallet cloud merge '+id);
            const remoteFirst=w.mergeWalletStates(w.createDefaultAvatarWallet(),remote).merged;
            same(remoteFirst,expected,'remote-only legacy wallet '+id);
            same(await w.mergeRemoteWalletIntoLocal(remote),expected,'real IndexedDB merge '+id);
            for(const target of ids) {
              const purchase=await w.purchaseAvatarItem(target);
              check(!purchase.ok && purchase.reason==='not_found','purchase rejected '+target);
              same(purchase.wallet,expected,'no spend/refund on rejection');
              const bundle=await w.purchaseAvatarBundle(target);
              check(!bundle.ok && bundle.reason==='not_found','bundle purchase rejected '+target);
              for(const targetSlot of slots) same(await w.equipAvatarItem(targetSlot,target),expected,'equip rejected '+targetSlot+':'+target);
              same(await w.equipAvatarBundle(target,true),expected,'bundle equip rejected');
            }
            same(await stored(),raw,'invalid calls preserve stored history and balances '+id);
            // A later valid save also retains every historical purchase ID without a refund.
            await w.equipAvatarItem('hair','hair-free-sidepart:preto');
            const saved=await stored();
            same(saved.ownedItemIds,owned,'history retained after valid mutation');
            same([saved.coins,saved.lifetimeCoinsEarned,saved.lifetimeCoinsSpent],[735,1025,290],'only existing first-avatar mission reward on valid equipment');
            same(saved.equipped[slot],null,'retired slot not resurrected on save');
            scenarios++;
          }
          // Ownership union and latest remote loadout keep unrelated customization and accounting.
          const remote={...base,ownedItemIds:ids,equipped:{...loadout,specialSet:'special-wizard'},
            processedCoinEventIds:['remote-event'],updatedAt:12346};
          const merged=w.mergeWalletStates(base,remote).merged;
          same(merged.ownedItemIds,owned,'cloud ownership union');
          same([merged.coins,merged.lifetimeCoinsEarned,merged.lifetimeCoinsSpent],[710,1000,290],'cloud counters unchanged');
          check(merged.processedCoinEvents['remote-event'] && merged.processedCoinEvents['historical-purchase'],'cloud events preserved');
          // Seed an old set-equipped profile for actual desktop/mobile reload and catalog checks.
          await stored({...base,equipped:{...loadout,specialSet:'special-astronaut'}});
          return {legacyScenarios:scenarios,rejectedPurchases:50,rejectedEquips:150,retiredIds:ids,retainedOutfit:kept.id};
        }""", REMOVED_IDS)
        # Direct previews of every removed ID return no markup, even when explicitly requested.
        preview = page.evaluate("""async ids => {
          const React=await import('/node_modules/.vite/deps/react.js');
          const dom=await import('/node_modules/.vite/deps/react-dom_client.js');
          const {AvatarItemPreview}=await import('/src/components/PixelAvatar.tsx');
          const host=document.createElement('div');document.body.appendChild(host);
          const react=React.default ?? React;
          const root=(dom.default ?? dom).createRoot(host);
          root.render(react.createElement(react.Fragment,null,...ids.map(itemId=>react.createElement(AvatarItemPreview,{itemId,key:itemId}))));
          await new Promise(ok=>setTimeout(ok,100));
          const markup=host.innerHTML;root.unmount();host.remove();return markup;
        }""", results['retiredIds'])
        assert preview == '', preview
        for device, viewport in [('desktop', {'width': 1376, 'height': 768}), ('mobile', {'width': 390, 'height': 844})]:
            page.set_viewport_size(viewport)
            page.goto(args.url + '/loja')
            page.wait_for_selector('.shop-stage__avatar')
            for index in range(6):
                page.get_by_role('tab').nth(index).click()
                filters = page.locator('.shop-filters .shop-filter-pill')
                for f in range(max(1, filters.count())):
                    if filters.count():
                        filters.nth(f).click()
                    page.wait_for_timeout(60)
                    text = page.locator('body').inner_text()
                    for name in ['Boné Vermelho', 'Boina Marinho', 'Set Mago', 'Set Astronauta', 'Armadura Real']:
                        assert name not in text, (device, index, f, name)
                if filters.count():
                    filters.first.click()
                if index in (2, 4, 5):
                    name = f'{device}-catalog-{index}.png'
                    page.screenshot(path=str(out / name))
                    screens.append(name)
            page.goto(args.url + '/perfil')
            page.wait_for_selector('svg:has(image[data-layer="expression"])', state='attached')
            page.evaluate("""async () => {
              const images=[...document.querySelectorAll('image')];
              await Promise.all(images.map(e=>new Promise((ok,bad)=>{const i=new Image();i.onload=ok;i.onerror=()=>bad(Error(e.getAttribute('href')));i.src=e.getAttribute('href');})));
            }""")
            hrefs = page.locator('image').evaluate_all("nodes=>nodes.map(n=>n.getAttribute('href'))")
            assert not any(id in href for id in results['retiredIds'] for href in hrefs), hrefs
            name = f'{device}-profile-header.png'
            page.screenshot(path=str(out / name))
            screens.append(name)
        assert not errors and not failed_requests, (errors, failed_requests)
        browser.close()
    report = {**results, 'previewMarkup': preview, 'screenshots': screens, 'pageErrors': errors,
              'failedResponses': failed_requests, 'verdict': 'PASS'}
    (out / 'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
