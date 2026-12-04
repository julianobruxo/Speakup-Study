"""Browser regressions for numeric readability, badge contrast and responsive geometry.

Run against Vite: py -B checks/validate-ui-readability.py --url http://127.0.0.1:5798 --out <scratch-dir>
Uses local Playwright/Chrome and a disposable browser profile. Firebase is blocked; fonts remain available.
"""
from pathlib import Path
from urllib.parse import urlparse
import argparse
import json
import tempfile
from playwright.sync_api import sync_playwright


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:5798')
    parser.add_argument('--out', default=str(Path(tempfile.gettempdir()) / 'speakup-ui-readability'))
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    failures, errors, missing, cases = [], [], [], []

    def check(condition, label, detail=None):
        if not condition:
            failures.append({'check': label, 'detail': detail})

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
        context.add_init_script("localStorage.setItem('speakup-onboarding-v1-done','true');localStorage.setItem('ingles-em-jogo-animations','false')")

        def route(request):
            host = urlparse(request.request.url).hostname or ''
            if host.startswith('fonts.') or not host.endswith(('googleapis.com', 'firebaseapp.com', 'firebaseio.com')):
                request.continue_()
            else:
                request.abort()

        context.route('**/*', route)
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('response', lambda response: missing.append(response.url)
                if response.url.startswith(args.url) and response.status >= 400 else None)
        page.goto(args.url + '/perfil')
        page.wait_for_selector('.coin-pill')
        page.evaluate("""async()=>{const w=await import('/src/services/progress/avatarWallet.ts');await w.grantCoins('readability-disposable-seed',1718)}""")
        for width in [320, 360, 390, 768, 1024, 1440]:
            page.set_viewport_size({'width': width, 'height': 900 if width >= 1024 else 844})
            for name, path in [('home', '/'), ('shop', '/loja'), ('profile', '/perfil'), ('progress', '/progresso'),
                               ('study', '/estudar'), ('league', '/liga'), ('setup', '/gramatica/present_tobe'),
                               ('grammar-catalog', '/gramatica'), ('vocabulary-catalog', '/vocabulario')]:
                page.goto(args.url + path)
                page.wait_for_selector('.coin-pill', state='attached')
                page.evaluate('document.fonts.ready')
                page.wait_for_timeout(100)
                data = page.evaluate(r"""()=>{
                  const visible=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
                  const rect=e=>{const b=e.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height}};
                  const coin=[...document.querySelectorAll('.coin-pill__count,.home-coin-pill__value')].find(visible);
                  const profile=[...document.querySelectorAll('.topbar-profile,.home-user-block')].find(visible);
                  const style=getComputedStyle(coin),label=coin.querySelector('.coin-pill__label');
                  const badges=[...document.querySelectorAll('.pill-tag,.medal-badge,.dash-achievement__status,.xp-yield-pill,.leaderboard-card__timer')].filter(visible).map(e=>({cls:e.className,text:e.textContent,font:getComputedStyle(e).fontFamily,size:parseFloat(getComputedStyle(e).fontSize),rect:rect(e),textWidth:e.scrollWidth,boxWidth:e.clientWidth}));
                  const labels=[...document.querySelectorAll('.dash-metric-card__label')].filter(visible).map(e=>({text:e.textContent,scroll:e.scrollWidth,client:e.clientWidth}));
                  const linear=c=>{const v=c/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4};
                  const luminance=s=>{const v=s.match(/[\d.]+/g).slice(0,3).map(Number).map(linear);return v[0]*.2126+v[1]*.7152+v[2]*.0722};
                  const contrast=[...document.querySelectorAll('.category-badge__order,.dash-avatar,.leaderboard-row__avatar')].filter(e=>visible(e)&&e.textContent.trim()).map(e=>{let bg=e;while(getComputedStyle(bg).backgroundColor==='rgba(0, 0, 0, 0)')bg=bg.parentElement;const a=luminance(getComputedStyle(e).color),b=luminance(getComputedStyle(bg).backgroundColor);return {text:e.textContent,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)}});
                  const button=coin.closest('button');
                  return {documentWidth:document.documentElement.scrollWidth,coin:{font:style.fontFamily,weight:style.fontWeight,numeric:style.fontVariantNumeric,size:parseFloat(style.fontSize),aria:button.getAttribute('aria-label'),labelHidden:!label||!visible(label)},profile:rect(profile),coinButton:rect(button),badges,labels,contrast};
                }""")
                label = f'{width}/{name}'
                check(data['documentWidth'] <= width + 1, label + ' page fits', data['documentWidth'])
                check(data['coin']['font'].startswith('Inter') and data['coin']['weight'] == '700', label + ' Inter Bold balance', data['coin'])
                check(data['coin']['numeric'] == 'tabular-nums' and data['coin']['size'] >= 16, label + ' balance size/tabular digits', data['coin'])
                check('1718' in data['coin']['aria'] and 'moedas' in data['coin']['aria'], label + ' accessible balance', data['coin']['aria'])
                if width <= 640:
                    check(data['coin']['labelHidden'], label + ' narrow currency label hidden')
                for control in ['profile', 'coinButton']:
                    box = data[control]
                    check(box['left'] >= -1 and box['right'] <= width + 1, label + ' visible ' + control, box)
                for badge in data['badges']:
                    check(badge['font'].startswith('Inter') and badge['size'] >= 14, label + ' readable badge', badge)
                    check(badge['textWidth'] <= badge['boxWidth'] + 1, label + ' badge text fits', badge)
                for item in data['labels']:
                    check(item['scroll'] <= item['client'] + 1, label + ' full metric label', item)
                for item in data['contrast']:
                    check(item['ratio'] >= 4.5, label + ' AA badge text', item)
                if name in ('home', 'shop', 'profile'):
                    stress = page.evaluate("""()=>{
                      const visible=e=>e.getBoundingClientRect().width>0;
                      const coin=[...document.querySelectorAll('.coin-pill__count,.home-coin-pill__value')].find(visible);
                      const profile=[...document.querySelectorAll('.topbar-profile,.home-user-block')].find(visible);
                      const node=coin.firstChild,original=node.textContent,button=coin.closest('button');
                      const values=['0','1','7','11','17','71','1718','8888','10000','1000000','9007199254740991'];
                      const cases=values.map(value=>{node.textContent=value;const range=document.createRange();range.selectNode(node);const r=range.getBoundingClientRect(),p=profile.getBoundingClientRect(),b=button.getBoundingClientRect();const hit=document.elementFromPoint(p.x+p.width/2,p.y+p.height/2);return {value,documentWidth:document.documentElement.scrollWidth,textFits:r.left>=b.left&&r.right<=b.right,controlsFit:b.left>=0&&b.right<=innerWidth&&p.left>=0&&p.right<=innerWidth,profileHit:hit&&profile.contains(hit)}});
                      node.textContent=original;return cases;
                    }""")
                    for item in stress:
                        check(item['documentWidth'] <= width + 1 and item['textFits'] and item['controlsFit'] and item['profileHit'], label + ' balance ' + item['value'], item)
                cases.append({'viewport': width, 'route': name, **data})
            print('Checked viewport', width, flush=True)
        # Real active quiz and completion states exercise timers, question counts and score labels.
        for width in [320, 390, 1440]:
            page.set_viewport_size({'width': width, 'height': 900 if width == 1440 else 844})
            page.goto(args.url + '/livro/intro/vocabulario/titles-mr-ms-mrs/quiz')
            page.wait_for_selector('.quiz-card')
            page.evaluate('document.fonts.ready')
            active = page.locator('.quiz-timer-pill,.fc-counter-pill').evaluate_all("nodes=>nodes.map(e=>({font:getComputedStyle(e).fontFamily,size:parseFloat(getComputedStyle(e).fontSize),text:e.textContent}))")
            check(all(i['font'].startswith('Inter') and i['size'] >= 14 for i in active), f'{width} active quiz numbers', active)
            page.screenshot(path=str(out / f'{width}-quiz-active.png'))
            for _ in range(20):
                if page.locator('.activity-completion').count():
                    break
                choices = page.locator('.quiz-option:not([disabled])')
                if choices.count():
                    choices.first.click()
                page.wait_for_timeout(1100)
            page.wait_for_selector('.activity-completion')
            page.screenshot(path=str(out / f'{width}-quiz-result.png'), full_page=True)
            check(page.evaluate('document.documentElement.scrollWidth <= innerWidth+1'), f'{width} quiz result fits')
        check(not errors and not missing, 'no page errors or missing resources', {'errors': errors, 'missing': missing})
        browser.close()
    report = {'verdict': 'FAIL' if failures else 'PASS', 'routeViewportCases': len(cases), 'balanceStressCases': 198,
              'cases': cases, 'failures': failures, 'errors': errors, 'missingResources': missing}
    (out / 'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps({key: value for key, value in report.items() if key != 'cases'}, indent=2))
    raise SystemExit(bool(failures))


if __name__ == '__main__':
    main()
