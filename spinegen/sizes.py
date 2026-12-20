"""Physical size of every book on the shelf: height from its edition's format, thickness from its pages.

Writes `ht` (height in mm) and `sr` (spine width / height) into the DATA line of index.html. The page
draws each book `ht * 1.1` px tall (before the shelf's own scaling) and `sr` times that wide, and
spinegen renders each designed spine at width 1100 * sr, so after changing anything here run:

    python3 spinegen/sizes.py && python3 spinegen/first8.py && python3 spinegen/rest.py

Thickness = pages * paper caliper + boards, exaggerated by up to EXAG for thin books, tapering to none
at TAPER mm, (a shelf of true-to-scale spines is too
thin to letter), with a floor so slim books still take a few words. EXAG 1.5 is what makes the model agree with the
photographed first editions (Woosters, Rabbit Is Rich: ratio 1.00); those photo spines keep their own measured `sr`. Caliper, height and a little of the
boards vary per book (seeded by id), so two 240-page Norton paperbacks don't come out identical.
"""
import json, re, os, hashlib

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + '/'
EXAG, TAPER, FLOOR, CAP = 1.5, 70, 0.10, 0.32

# format: (height mm, height jitter mm, caliper mm/page, boards mm)
FMT = {
    'mm':  (175, 3, 0.056, 0.6),   # mass-market paperback: short (Pocket Lonesome Dove, 960 p., is ~53 mm thick)
    'pb':  (206, 6, 0.058, 0.8),   # trade paperback
    'pbb': (198, 2, 0.056, 0.8),   # UK B-format / Penguin-size paperback
    'hc':  (238, 5, 0.062, 3.4),   # full-size hardback
    'hcs': (194, 3, 0.068, 3.0),   # small hardback: Overlook/Everyman Wodehouse, thick cream paper
    'tiny': (178, 2, 0.070, 3.0),  # pocket gift hardback (Here Is New York)
    'old': (192, 3, 0.095, 3.2),   # 1920s-70s first editions (Herbert Jenkins, Appleton...): bulky antique paper
}

# Each book as the spine on the shelf shows it (the edition of its cover/spine design), not always the
# Goodreads edition. Pages missing on Goodreads are filled in from the edition.
BOOK = {
    '199698485': 'hc', '194802722': 'pb', '256008': 'pb', '5': 'hc', '58613424': 'hc', '38787': 'pb',
    '40526': 'pbb', '374233': 'pb', '9850375': 'hcs', '56692': 'pb', '16241200': 'old', '166997': 'pb',
    '9858081': 'old', '192893': 'mm', '41081373': 'pbb', '34066798': 'hc', '9928818': 'hcs', '16390': 'hcs',
    '292408': 'pb', '58733693': 'hc', '10975': 'pb', '18029': 'hcs', '52845775': 'hc', '608287': 'pb',
    '40656712': 'mm', '16375': 'hcs', '1736739': 'hc', '320': 'mm', '49552': 'pb', '28921': 'pbb',
    '5439': 'pb', '46917': 'mm', '16404': 'hcs', '58613451': 'hc', '18025': 'hcs', '13707720': 'pbb',
    '7331435': 'hc', '58817174': 'hc', '187020': 'pb', '12550': 'hcs',
    '22498786': 'old', '127918224': 'hc', '16394': 'hc', '7354': 'pb', '85391': 'hc', '60194162': 'hc',
    '13707660': 'old', '239522729': 'hc', '720987': 'hcs', '426504': 'old', '13707659': 'pb', '77554': 'hc',
    '11666': 'hc', '54983': 'pbb', '13707658': 'old', '11529868': 'hc', '13707721': 'hcs', '11376': 'pb',
    '22237161': 'pb', '18053': 'hcs', '55817233': 'pbb', '2187': 'pb', '39927096': 'hc', '16376': 'hcs',
    '13055592': 'hc', '40180098': 'pb', '18041': 'hcs', '138758152': 'pb', '28251250': 'pbb', '30929': 'pb',
    '34381330': 'pb', '16241167': 'pbb', '40605285': 'hc', '17333223': 'hc', '10814': 'tiny', '60521': 'pbb',
    '211721806': 'hc', '242445364': 'hc', '200700624': 'pb', '18016': 'hcs', '203200544': 'pbb', '11': 'mm',
    '16241184': 'pb', '16241186': 'pb', '14942': 'hc', '297673': 'hc', '898737': 'hcs', '2247142': 'mm',
    '36692478': 'hc', '294081': 'pb', '2956': 'pbb', '173754979': 'hc', '18077': 'hcs', '18057': 'old',
    '659388': 'pb',
}
PAGES = {'127918224': 282, '138758152': 228, '200700624': 256}
# Measured copies (height mm, thickness mm) override the format model. Lonesome Dove is Ian's Simon & Schuster
# 2010 anniversary trade paperback: 8 x 5.25 x 1.9 in, 864 p. (Goodreads lists a Pocket mass-market).
MEASURED = {'256008': (203.2, 48.3)}


def rnd(id, salt):
    """deterministic -1..1 per book"""
    return int(hashlib.md5(f'{id}:{salt}'.encode()).hexdigest()[:8], 16) / 0x7fffffff - 1


def size(b):
    h, hj, cal, boards = FMT[BOOK.get(b['id'], 'pb')]
    pages = b.get('pages') or PAGES.get(b['id']) or 240
    ht = h + hj * rnd(b['id'], 'h')
    thick = pages * cal * (1 + 0.09 * rnd(b['id'], 'c')) + boards * (1 + 0.2 * rnd(b['id'], 'b'))
    if b['id'] in MEASURED:
        ht, thick = MEASURED[b['id']]
    # widen slim books so they can be lettered, but let the widening fade out with thickness, so a brick
    # keeps its real proportions (Ian, 20 Dec 2026: a flat 1.5x made Lonesome Dove nearly a cube)
    exag = 1 + (EXAG - 1) * max(0.0, 1 - thick / TAPER)
    sr = min(CAP, max(FLOOR, exag * thick / ht))
    return round(ht), round(sr, 3)


if __name__ == '__main__':
    p = REPO + 'index.html'
    s = open(p, encoding='utf8').read()
    m = re.search(r'const DATA = (\{.*?\});\n', s)
    d = json.loads(m.group(1))
    for y in d:
        for b in d[y]:
            ht, sr = size(b)
            b['ht'] = ht
            if '-spine-b' in b.get('spine', '-spine-b'):  # photographed spines keep the proportions of the real copy
                b['sr'] = sr
            print(f"{b['id']:>10} {BOOK.get(b['id'], 'pb?'):4} {b.get('pages') or PAGES.get(b['id'], '?'):>4}p  ht {b['ht']}  sr {b['sr']}  {b['title'][:34]}")
    s = s[:m.start(1)] + json.dumps(d, ensure_ascii=False, separators=(',', ':')) + s[m.end(1):]
    open(p, 'w', encoding='utf8').write(s)
