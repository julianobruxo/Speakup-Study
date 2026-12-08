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


# Inspect rendered production elements, including text hidden by local overflow.
INSPECT = r"""selectors => {
  const visible=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
  const family=s=>s.fontFamily.split(',')[0].replace(/["']/g,'').trim();
  const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
  return [...document.querySelectorAll(selectors)].filter(visible).map(e=>{
    const s=getComputedStyle(e),r=rect(e),range=document.createRange();range.selectNodeContents(e);
    const textFits=[...range.getClientRects()].every(t=>t.left>=r.left-1&&t.right<=r.right+1&&t.top>=r.top-1&&t.bottom<=r.bottom+1);
    const words=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);let unbrokenWords=true;
    while(words.nextNode())for(const match of words.currentNode.textContent.matchAll(/[\p{L}\p{N}]+/gu)){
      const word=document.createRange();word.setStart(words.currentNode,match.index);word.setEnd(words.currentNode,match.index+match[0].length);
      if(word.getClientRects().length>1)unbrokenWords=false;
    }
    return {cls:e.className,text:e.textContent,font:family(s),size:parseFloat(s.fontSize),weight:s.fontWeight,
      loaded:document.fonts.check(`${s.fontWeight} ${s.fontSize} "${family(s)}"`)&&[...document.fonts].some(f=>f.family.replace(/["']/g,'')===family(s)&&f.status==='loaded'),
      color:s.color,bg:s.backgroundColor,image:s.backgroundImage,border:s.borderTopColor,shadow:s.boxShadow,
      numeric:s.fontVariantNumeric,rect:r,textFits,unbrokenWords,scroll:e.scrollWidth,client:e.clientWidth};
  });
}"""


PROTECTED_RENDER = r"""selector => {
  const root=document.querySelector(selector),origin=root.getBoundingClientRect();
  const props=['fontFamily','fontSize','fontWeight','letterSpacing','lineHeight','color','backgroundColor','backgroundImage',
    'backgroundSize','borderColor','borderWidth','borderRadius','boxShadow','padding','filter','opacity','transform',
    'transformOrigin','display','gap','position','height','width','textShadow'];
  return [root,...root.querySelectorAll('*')].map(e=>{
    const s=getComputedStyle(e),r=e.getBoundingClientRect();
    return {tag:e.tagName,cls:e.getAttribute('class')||'',asset:e.getAttribute('src')||'',
      style:Object.fromEntries(props.map(k=>[k,s[k]])),
      rect:{x:r.x-origin.x,y:r.y-origin.y,width:r.width,height:r.height}};
  });
}"""


def contrast(foreground, background):
    import re
    def luminance(color):
        channels = [float(v) / 255 for v in re.findall(r'[\d.]+', color)[:3]]
        linear = [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in channels]
        return sum(v * w for v, w in zip(linear, [.2126, .7152, .0722]))
    a, b = sorted([luminance(foreground), luminance(background)])
    return (b + .05) / (a + .05)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:5798')
    parser.add_argument('--out', default=str(Path(tempfile.gettempdir()) / 'speakup-ui-readability'))
    parser.add_argument('--protected-baseline', type=Path,
                        help='Optional pre-change Natal style/geometry snapshot from this worktree')
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    failures, errors, missing, cases = [], [], [], []
    assertions, balance_cases = 0, 0
    protected = json.loads(args.protected_baseline.read_text(encoding='utf-8')) if args.protected_baseline else []

    def check(condition, label, detail=None):
        nonlocal assertions
        assertions += 1
        if not condition:
            failures.append({'check': label, 'detail': detail})

    def fonts(page, selectors, expected, label, minimum=0, fit=False):
        items = page.locator(selectors).evaluate_all('nodes=>nodes.length')
        check(items > 0, label + ' elements exist', selectors)
        data = page.evaluate(INSPECT, selectors)
        check(bool(data), label + ' visible elements', selectors)
        for item in data:
            check(item['font'] == expected and item['loaded'] and item['size'] >= minimum,
                  label + ' loaded ' + expected, item)
            if fit:
                check(item['textFits'] and item['scroll'] <= item['client'] + 1, label + ' text fits', item)
        return data

    def geometry(page, label):
        check(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), label + ' page fits')
        clipped = page.evaluate(r"""()=>{
          const bad=[];
          for(const e of document.querySelectorAll('.home-mission-card,.home-progress-card,.home-league-card,.home-explore-card')){
            const r=e.getBoundingClientRect(),shadow=getComputedStyle(e).boxShadow;
            const parts=shadow.replace(/rgba?\([^)]*\)/g,'').match(/-?[\d.]+px/g)?.map(parseFloat)||[];
            const x=Math.max(0,parts[0]||0),y=Math.max(0,parts[1]||0);
            for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){
              const s=getComputedStyle(a),b=a.getBoundingClientRect();
              if((s.overflowX!=='visible'&&r.right+x>b.right+1)||(s.overflowY!=='visible'&&r.bottom+y>b.bottom+1))bad.push(e.className);
            }
          }return bad;
        }""")
        check(not clipped, label + ' hard shadows are not clipped', clipped)

    def typography_policy(page, label):
        violations = page.evaluate(r"""()=>{
          const allowed='.home-sidebar-brand,.auth-brand__title,.home-top-header__title,.home-card-title,.home-hero__title,.home-league-card__name,.home-explore-section__title,.dash-section-title:not(.dash-section-title--ui),.canvas-header:not(.canvas-header--with-back) .canvas-header__title,.subpage-header__title,.catalog-lead__title,.activity-lead-card h1,.activity-lead-card h2,.result-hero-card h1,.result-hero-card h2';
          const protected='.app-shell--natal,.home-hero-banner--natal,.shop-stage__ribbon-label,.shop-missions-drawer__title,.app-shell--shop .sidebar-nav__item';
          const tree=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT),bad=[];
          while(tree.nextNode()){
            const n=tree.currentNode,e=n.parentElement;if(!n.textContent.trim()||!e?.getBoundingClientRect().width)continue;
            const s=getComputedStyle(e);if(!s.fontFamily.includes('Pixelify Sans')||e.closest(protected))continue;
            if(!e.closest(allowed)||parseFloat(s.fontSize)<20||Number(s.fontWeight)<700)bad.push({text:n.textContent,cls:e.className,size:s.fontSize});
          }return bad;
        }""")
        check(not violations, label + ' only authorized primary headings use pixel', violations)

    def v3_home(page, label):
        operational = fonts(page, '.home-mission-row__copy strong,.home-explore-card__copy strong,.home-league-card__kicker',
                            'Inter', label + ' operational text', fit=True)
        for item in operational:
            check(item['unbrokenWords'], label + ' operational words stay whole', item)
        fonts(page, '.home-card-title,.home-league-card__name,.home-explore-section__title',
              'Pixelify Sans', label + ' display headings', minimum=20, fit=True)
        bars = page.evaluate(r"""()=>[...document.querySelectorAll('.home-window-bar')].map(e=>{
          const s=getComputedStyle(e),r=e.getBoundingClientRect(),card=e.parentElement,title=card.querySelector('.home-card-title');
          return {bg:s.backgroundColor,border:s.borderBottomColor,borderWidth:parseFloat(s.borderBottomWidth),height:r.height,
            dots:e.children.length,decorative:e.getAttribute('aria-hidden'),text:e.textContent.trim(),
            titleBelow:title.getBoundingClientRect().top>=r.bottom,ink:getComputedStyle(title).color,body:getComputedStyle(card).backgroundColor};
        })""")
        check(len(bars) == 2, label + ' two window bars', bars)
        for bar, color in zip(bars, ['rgb(55, 48, 163)', 'rgb(15, 118, 110)']):
            check(bar['bg'] == color and bar['border'] == 'rgb(22, 20, 58)' and bar['borderWidth'] == 2,
                  label + ' window bar color/divider', bar)
            check(0 < bar['height'] <= 20 and bar['dots'] == 3 and bar['decorative'] == 'true' and not bar['text'],
                  label + ' thin decorative three-dot bar', bar)
            check(bar['titleBelow'] and bar['ink'] == 'rgb(22, 20, 58)' and bar['body'] == 'rgb(255, 255, 255)',
                  label + ' dark heading inside white body', bar)
        canvas = page.locator('.app-shell').evaluate('e=>getComputedStyle(e).backgroundColor')
        check(canvas == 'rgb(244, 236, 216)', label + ' parchment canvas', canvas)
        check(contrast('rgb(22, 20, 58)', canvas) >= 4.5, label + ' AA canvas text')
        for reward in fonts(page, '.home-mission-row__reward', 'Inter', label + ' reward pills', minimum=14, fit=True):
            check(reward['bg'] == 'rgb(255, 212, 59)' and reward['border'] == 'rgb(22, 20, 58)' and
                  reward['numeric'] == 'tabular-nums', label + ' yellow bordered tabular reward', reward)
            check(contrast(reward['color'], reward['bg']) >= 4.5, label + ' AA reward text', reward)
        bronze = page.locator('.home-league-card').evaluate('e=>({name:e.querySelector(".home-league-card__name").textContent,bg:getComputedStyle(e).backgroundColor,border:getComputedStyle(e).borderColor})')
        check(bronze['border'] == 'rgb(22, 20, 58)', label + ' canonical league border', bronze)
        check('Bronze' in bronze['name'] and bronze['bg'] == 'rgb(242, 204, 143)', label + ' bronze fixture/tint', bronze)
        for item in page.evaluate(INSPECT, '.home-league-card__name,.home-league-card__meta,.home-league-card__kicker'):
            check(contrast(item['color'], bronze['bg']) >= 4.5, label + ' AA bronze text', item)
        progress = page.evaluate('''()=>{const s=e=>getComputedStyle(document.querySelector(e));return {fill:s('.home-progress-fill').backgroundColor,track:s('.home-progress-track').backgroundColor,border:s('.home-progress-track').borderColor}}''')
        check(progress == {'fill': 'rgb(5, 150, 105)', 'track': 'rgb(255, 248, 231)', 'border': 'rgb(22, 20, 58)'},
              label + ' emerald progress and outlined track', progress)
        check(contrast(progress['fill'], progress['track']) >= 3, label + ' AA progress graphic', progress)
        for item in page.evaluate(INSPECT, '.home-mission-card,.home-progress-card,.home-league-card,.home-explore-card'):
            check(item['border'] == 'rgb(22, 20, 58)' and item['shadow'] == 'rgb(22, 20, 58) 3px 3px 0px 0px',
                  label + ' indigo border and solid hard shadow', item)
        page.screenshot(path=str(out / (label.replace('/', '-') + '-home.png')), full_page=True)

    def natal_case(page, width, name, path):
        label = f'{width}/{name}'
        page.goto(args.url + path)
        page.locator('.app-shell').wait_for()
        page.wait_for_function("getComputedStyle(document.body).fontSize === '14px'")
        if name == 'natal-home':
            page.locator('.home-hero-carousel__dot').nth(1).click()
            page.locator('.home-hero-banner--natal').wait_for()
        page.evaluate('document.fonts.ready')
        page.mouse.move(0, 0)
        page.evaluate('window.scrollTo(0, 0)')
        page.wait_for_timeout(1200)
        if name == 'natal-cards':
            check(page.locator('.app-shell--natal').count() == 1, label + ' route isolation marker')
            fonts(page, '.fc-deck-title', 'Pixelify Sans', label + ' protected deck title')
            background = page.locator('.fc-page').evaluate('e=>getComputedStyle(e).backgroundColor')
            check(background == 'rgb(220, 232, 255)', label + ' original seasonal canvas', background)
        else:
            fonts(page, '.home-hero__title,.home-hero__season-badge,.home-hero__cta',
                  'Pixelify Sans', label + ' protected banner text')
        target = page.locator('.home-hero-banner--natal' if name == 'natal-home' else '.fc-page')
        target.screenshot(path=str(out / f'{width}-{name}.png'))
        reference = next((r for r in protected if r['width'] == width and r['name'] == name), None)
        if protected:
            check(reference is not None, label + ' pre-change reference exists')
        if reference:
            selectors = list(reference['data'])
            if name == 'natal-home':
                selectors = [s for s in selectors if s.startswith('.home-hero')]
            props = next(v[0]['style'].keys() for v in reference['data'].values() if v)
            actual = page.evaluate('''([selectors,props])=>Object.fromEntries(selectors.map(sel=>[sel,[...document.querySelectorAll(sel)].map(e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return {style:Object.fromEntries(props.map(k=>[k,s[k]])),width:r.width,height:r.height,text:e.textContent}})]))''', [selectors, list(props)])
            for selector in selectors:
                check(actual[selector] == reference['data'][selector], label + ' unchanged ' + selector,
                      {'before': reference['data'][selector], 'after': actual[selector]})
            # HEAD-versus-HEAD screenshots also vary in gradient rasterization and
            # rounded corners sample the intentionally changed surrounding canvas.
            # Compare every protected element's rendering inputs exactly instead.
            actual_render = page.evaluate(PROTECTED_RENDER, '.home-hero-banner--natal' if name == 'natal-home' else '.fc-page')
            check('render' in reference, label + ' full rendering reference exists')
            expected_render = reference.get('render', [])
            check(actual_render == expected_render, label + ' unchanged element styles, geometry and assets',
                  {'beforeCount': len(expected_render), 'afterCount': len(actual_render),
                   'differences': [{'before': b, 'after': a} for b, a in zip(expected_render, actual_render) if b != a][:3]})
        geometry(page, label)
        typography_policy(page, label)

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
        for width in [320, 360, 375, 379, 390, 768, 1024, 1440]:
            page.set_viewport_size({'width': width, 'height': 900 if width >= 1024 else 844})
            for name, path in [('home', '/'), ('shop', '/loja'), ('profile', '/perfil'), ('progress', '/progresso'),
                               ('study', '/estudar'), ('league', '/liga'), ('setup', '/gramatica/present_tobe'),
                               ('grammar-catalog', '/gramatica'), ('vocabulary-catalog', '/vocabulario'),
                               ('grammar-course', '/gramatica/simple_present'),
                               ('book-grammar-topic', '/livro/intro/gramatica/simple-past')]:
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
                if width >= 1024:
                    fonts(page, '.home-user-block__copy strong', 'Inter', label + ' header player name')
                else:
                    fonts(page, '.app-topbar__wordmark', 'Inter', label + ' full mobile brand', fit=True)
                if name == 'profile':
                    fonts(page, '.dash-profile-name', 'Inter', label + ' profile player name', fit=True)
                if name in ('grammar-course', 'book-grammar-topic'):
                    expected_title = 'Simple Present' if name == 'grammar-course' else 'Simple Past'
                    headings = fonts(page, '.activity-lead-card h1,.activity-lead-card h2',
                                     'Pixelify Sans', label + ' primary lead heading', minimum=20, fit=True)
                    check(len(headings) == 1 and headings[0]['text'] == expected_title,
                          label + ' intended primary heading exercised', headings)
                    fonts(page, '.activity-lead-card > p,.activity-lead-card > .pill-tag',
                          'Inter', label + ' secondary lead copy')
                if name == 'home':
                    v3_home(page, label)
                    page.locator('.home-explore-card').filter(has_text='Jogo da memória').click()
                    page.locator('.app-dialog[open]').wait_for()
                    fonts(page, '.app-dialog[open] .dialog-header h2', 'Inter', label + ' modal title', fit=True)
                    geometry(page, label + '/modal')
                    page.locator('.app-dialog[open] .dialog-close').click()
                if name == 'league':
                    fonts(page, '.league-mode-tab', 'Inter', label + ' mode tabs', fit=True)
                    fonts(page, '.dash-league__name-text', 'Inter', label + ' ranking player names', fit=True)
                    fonts(page, '.dash-section-title', 'Pixelify Sans', label + ' weekly headings', minimum=20, fit=True)
                    page.get_by_role('tab', name='Mensal · Prêmios').click()
                    dynamic = fonts(page, '.dash-section-title--ui', 'Inter', label + ' monthly dates/numbers', fit=True)
                    check(len(dynamic) == 2 and any('Top 5 (' in i['text'] for i in dynamic),
                          label + ' both dynamic monthly headings exercised', dynamic)
                    page.screenshot(path=str(out / f'{width}-league-monthly.png'), full_page=True)
                if name == 'shop':
                    fonts(page, '.shop-stage__ribbon-label', 'Pixelify Sans', label + ' protected avatar ribbon')
                    if width >= 1024:
                        fonts(page, '.sidebar-nav__label', 'Pixelify Sans', label + ' protected shop sidebar')
                    fonts(page, '.shop-card__name', 'Roboto Condensed', label + ' protected console text')
                geometry(page, label)
                typography_policy(page, label)
                page.evaluate('window.scrollTo(0, 0)')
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
                    balance_cases += len(stress)
                cases.append({'viewport': width, 'route': name, **data})
            print('Checked viewport', width, flush=True)
        for width in [320, 360, 375, 379, 1376]:
            page.set_viewport_size({'width': width, 'height': 768 if width == 1376 else 844})
            natal_case(page, width, 'natal-home', '/?season=natal')
            natal_case(page, width, 'natal-cards', '/especial/natal/flashcards')
            print('Checked Natal', width, flush=True)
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
        # A fixed Wednesday keeps the prior-day fixture inside the displayed week,
        # including when this gate is run on a Monday. Existing cases use real time.
        page.clock.set_fixed_time('2026-12-09T15:00:00Z')
        page.goto(args.url + '/progresso')
        page.locator('.dash-chart-bars').wait_for()
        page.evaluate("""async()=>{
          const eng=await import('/src/services/progress/engagement.ts');
          await eng.getEngagementSnapshot();
          const sp=eng.getSaoPauloDateParts(),prior=new Date(sp.dateKey+'T12:00:00Z');
          prior.setUTCDate(prior.getUTCDate()-1);
          const priorKey=prior.toISOString().slice(0,10);
          const db=await new Promise((resolve,reject)=>{const q=indexedDB.open('practice-progress');q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
          await new Promise((resolve,reject)=>{
            const t=db.transaction('engagement','readwrite'),s=t.objectStore('engagement'),q=s.get('local-player');
            q.onsuccess=()=>{const r=q.result;r.state.weeklyActivity={[priorKey]:10,[sp.dateKey]:5};r.state.weeklyXp=15;r.state.totalXp=Math.max(15,r.state.totalXp);s.put(r)};
            t.oncomplete=resolve;t.onerror=()=>reject(t.error);
          });
          db.close();
        }""")
        weekly_bar_cases = 0
        for width in [320, 360, 375, 379, 390, 768, 1024, 1440]:
            page.set_viewport_size({'width': width, 'height': 900 if width >= 1024 else 844})
            page.goto(args.url + '/progresso')
            past_selector = '.dash-bar-fill:not(.dash-bar-fill--today):not(.dash-bar-fill--empty)'
            page.locator(past_selector).wait_for()
            page.evaluate('document.fonts.ready')
            bars = page.evaluate(INSPECT, past_selector)
            check(len(bars) == 1 and page.locator(past_selector).get_attribute('aria-label') == 'Ter: 10 XP',
                  f'{width} non-zero prior-day XP fixture', bars)
            for bar in bars:
                check(bar['rect']['height'] > 0 and bar['bg'] == 'rgb(5, 150, 105)' and
                      'repeating-linear-gradient' in bar['image'], f'{width} rendered V3 weekly XP fill', bar)
            today = page.evaluate(INSPECT, '.dash-bar-fill--today:not(.dash-bar-fill--empty)')
            check(len(today) == 1 and today[0]['rect']['height'] > 0 and today[0]['bg'] == 'rgb(255, 201, 40)' and
                  today[0]['image'] != 'none', f'{width} today keeps its gold accent', today)
            empty = page.locator('.dash-bar-fill--empty').evaluate_all("nodes=>nodes.map(e=>({height:e.getBoundingClientRect().height,bg:getComputedStyle(e).backgroundColor,image:getComputedStyle(e).backgroundImage}))")
            check(len(empty) == 5 and all(i['height'] == 0 and i['bg'] == 'rgba(0, 0, 0, 0)' and i['image'] == 'none' for i in empty),
                  f'{width} zero-XP bars remain empty', empty)
            geometry(page, f'{width}/filled-weekly-progress')
            typography_policy(page, f'{width}/filled-weekly-progress')
            page.screenshot(path=str(out / f'{width}-filled-weekly-progress.png'), full_page=True)
            weekly_bar_cases += 1
        check(not errors and not missing, 'no page errors or missing resources', {'errors': errors, 'missing': missing})
        browser.close()
    report = {'verdict': 'FAIL' if failures else 'PASS', 'assertions': assertions,
              'routeViewportCases': len(cases), 'balanceStressCases': balance_cases,
              'filledWeeklyBarCases': weekly_bar_cases,
              'cases': cases, 'failures': failures, 'errors': errors, 'missingResources': missing}
    (out / 'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps({key: value for key, value in report.items() if key != 'cases'}, indent=2))
    raise SystemExit(bool(failures))


if __name__ == '__main__':
    main()
