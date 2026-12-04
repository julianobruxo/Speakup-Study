"""Independent PNG/fit contract checks for the existing avatar catalog. No files are written.

Run after generation: py -B checks/validate-avatar-refinement.py
"""
from pathlib import Path
import json
from PIL import Image, ImageChops

ROOT=Path(__file__).resolve().parent.parent
TREE=ROOT/'public/avatars/refined'
BUILDS=('snatched','bulky','heavy-m','slim-f','fit-f','heavy-f')
TONES=('light','medium','tan','deep')
ARTS=('hero','curious','laughing','cautious')
COLOURS=('preto','castanho','loiro','rosa','prateado','azul-celeste')
STYLES=('hair-free-sidepart','hair-free-long','hair-free-center-part','hair-free-shoulder-bangs',
        'hair-free-tomahawk','hair-free-spiky','hair-free-elvis','hair-free-afro-short',
        'hair-free-afro-big','hair-free-curly-long')


def main():
    manifest=(ROOT/'src/content/avatars/refinedSprites.ts').read_text(encoding='utf-8')
    paths=set(json.loads(manifest.split('new Set(',1)[1].split(');',1)[0]))
    bundles=json.loads(manifest.split('REFINED_BUNDLES = ',1)[1].split(' as const;',1)[0])
    paths.update(p for bundle in bundles for p in bundle.values())
    items=json.loads((ROOT/'scripts/avatar-art/items.json').read_text())
    molds=json.loads((ROOT/'scripts/avatar-art/molds.json').read_text())
    expected={f'{folder}/{b}/{t}.png' for folder in ('base-body','face') for b in BUILDS for t in TONES}
    expected|={f'expressions/{b}/{t}/{a}.png' for b in BUILDS for t in TONES for a in ARTS}
    expected|={f'hair/{s}/{c}.png' for s in STYLES for c in COLOURS}
    expected|={f'hair-shadow/{s}/{b}/{t}.png' for s in STYLES for b in BUILDS for t in TONES}
    assert expected<=paths,sorted(expected-paths)
    for id,item in items.items():
        if id.startswith('_'):continue
        folder={'outfit':'outfits','shoes':'shoes','accessory':'accessories'}[item['slot']]
        assert set(item['builds'])==set(BUILDS),id
        assert all(f'{folder}/{b}/{id}.png' in paths for b in BUILDS),id
    images={}
    for tier,k in [('master',4),('hd',2),('sd',1)]:
        actual={p.relative_to(TREE/tier).as_posix() for p in (TREE/tier).rglob('*.png')}
        assert actual==paths,(tier,sorted(paths-actual),sorted(actual-paths))
        for rel in sorted(paths):
            im=Image.open(TREE/tier/rel)
            hair=rel.split('/')[0] in ('hair','hair-back','hair-under','hair-under-back','accessory-masks')
            assert im.mode=='RGBA' and im.size==(48*k,(100 if hair else 88)*k),(tier,rel,im.mode,im.size)
            if tier=='master':images[rel]=im.copy()
    threshold=lambda im:im.getchannel('A').point(lambda x:255 if x>=200 else 0)
    hair_folders={'hair','hair-back'}|{'/'.join(p.split('/')[:2]) for p in paths
                                    if p.startswith(('hair-under/','hair-under-back/'))}
    for style in STYLES:
        for folder in sorted(hair_folders):
            refs=[images[f'{folder}/{style}/{c}.png'].getchannel('A').tobytes()
                  for c in COLOURS if f'{folder}/{style}/{c}.png' in images]
            assert not refs or all(a==refs[0] for a in refs),(style,folder,'colour changed geometry')
    for id,item in items.items():
        if not isinstance(item,dict) or item.get('recipe')!='eyewear':continue
        for b in BUILDS:
            assert set(images[f'accessories/{b}/{id}.png'].getchannel('A').tobytes())<={0,255},(b,id,'translucent eyewear interior')
    # Fully opaque facial features must survive every individual hair style/colour. Partial AA rims are not
    # treated as lost expression features (the approved assets include those contour intersections).
    occlusions=0
    for b in BUILDS:
        for t in TONES:
            for art in ARTS:
                expression=threshold(images[f'expressions/{b}/{t}/{art}.png'])
                for style in STYLES:
                    hair=threshold(images[f'hair/{style}/preto.png']).crop((0,48,192,400))
                    occlusions+=ImageChops.multiply(expression,hair).histogram()[255]
    assert occlusions==0,('facial occlusion',occlusions)
    uncovered=0
    for b in BUILDS:
        body=threshold(images[f'base-body/{b}/light.png'])
        for id,item in items.items():
            if id.startswith('_') or item['slot']!='shoes':continue
            shoe=images[f'shoes/{b}/{id}.png'].getchannel('A').point(lambda x:255 if x else 0)
            for side,box in [('near',(0,molds[b]['ankle']['near'],99,352)),('far',(99,molds[b]['ankle']['far'],192,352))]:
                uncovered+=ImageChops.subtract(body.crop(box),shoe.crop(box)).histogram()[255]
    assert uncovered==0,('uncovered foot pixels',uncovered)
    for b in BUILDS:
        body=images[f'base-body/{b}/light.png'].load()
        skirt=images[f'outfits/{b}/outfit-free-fem.png'].load()
        standard_hem=items['outfit-free-fem']['detail']['skirtHem']
        leaks=[(x,y) for y in range(standard_hem+1,molds[b]['crotch']+5) for x in range(192)
               if body[x,y][3]>=200 and body[x,y][2]>body[x,y][0]+10 and skirt[x,y][3]==0]
        assert not leaks,(b,'base shorts exposed below skirt',leaks[:10])
    derivatives=0
    for rel in sorted(paths):
        master=images[rel];mp=master.load()
        for tier,f in [('hd',2),('sd',4)]:
            im=Image.open(TREE/tier/rel);px=im.load()
            for y in range(im.height):
                for x in range(im.width):
                    sub=[mp[x*f+i,y*f+j] for j in range(f) for i in range(f)]
                    a=sum(p[3] for p in sub)
                    expected=tuple(round(sum(p[k]*p[3] for p in sub)/a) if a else 0 for k in range(3))+(round(a/(f*f)),)
                    assert px[x,y]==expected,(tier,rel,x,y,px[x,y],expected)
            derivatives+=1
    print(json.dumps({'pngs':len(paths)*3,'bases':24,'expressions':96,'hair_colours':60,
                      'exact_derivatives':derivatives,'opaque_feature_occlusions':occlusions,
                      'uncovered_foot_pixels':uncovered},indent=2))


if __name__=='__main__':
    main()
