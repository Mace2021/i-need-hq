#!/usr/bin/env python3
"""Build the browser-only demo (demo/dist) from the real front end in public/.
Only paths and the API are swapped: the UI code is the product's own."""
import os, re, shutil, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB, DEMO = os.path.join(ROOT, 'public'), os.path.join(ROOT, 'demo')
OUT = os.path.join(DEMO, 'dist')
QR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'node_modules', 'qrcode-generator', 'qrcode.js')

shutil.rmtree(OUT, ignore_errors=True)
for d in ('css', 'js', 'assets'): os.makedirs(os.path.join(OUT, d))
for f in os.listdir(os.path.join(PUB, 'assets')): shutil.copy(os.path.join(PUB, 'assets', f), os.path.join(OUT, 'assets', f))
shutil.copy(os.path.join(PUB, 'css', 'app.css'), os.path.join(OUT, 'css'))
shutil.copy(os.path.join(DEMO, 'shell.css'), os.path.join(OUT, 'css'))
shutil.copy(os.path.join(DEMO, 'shell.js'), os.path.join(OUT, 'js'))
shutil.copy(os.path.join(DEMO, 'mock-api.js'), os.path.join(OUT, 'js'))
shutil.copy(QR, os.path.join(OUT, 'js', 'qrcode.js'))
shutil.copy(os.path.join(DEMO, 'shell.html'), os.path.join(OUT, 'index.html'))

def sub(text, pairs, name):
    for a, b in pairs:
        if a not in text: raise SystemExit(f'build: pattern not found in {name}: {a!r}')
        text = text.replace(a, b)
    return text

def page(src, dst):
    t = open(os.path.join(PUB, src)).read()
    t = re.sub(r'(href|src)="/(css|js|assets)/', r'\1="\2/', t)
    t = t.replace('href="/#signup"', 'href="landing.html#signup"').replace('href="/app"', 'href="app.html"').replace('href="/track"', 'href="request.html?view=track"').replace('href="/"', 'href="landing.html"')
    t = t.replace('<script src="js/common.js"></script>', '<script src="js/qrcode.js"></script>\n<script src="js/mock-api.js"></script>\n<script src="js/common.js"></script>')
    open(os.path.join(OUT, dst), 'w').write(t)

page('index.html', 'landing.html'); page('request.html', 'request.html'); page('app.html', 'app.html')

js = lambda n: open(os.path.join(PUB, 'js', n)).read()
def w(n, t): open(os.path.join(OUT, 'js', n), 'w').write(t)
w('pow-worker.js', js('pow-worker.js'))
w('common.js', sub(js('common.js'), [("new Worker('/js/pow-worker.js')", "new Worker('js/pow-worker.js')")], 'common.js'))
w('landing.js', sub(js('landing.js'), [("$('#sDone').hidden = false;", "$('#sDone').hidden = false; $('#sDone').textContent = '✅ In the real product you’d now get a confirmation email. For this demo, use the team sign-in shown at the top.';")], 'landing.js'))
w('request.js', sub(js('request.js'), [
    ("const slug = (location.pathname.match(/^\\/r\\/([\\w-]{1,80})/) || [])[1] || '';", "const slug = 'sunrise-academy-demo';"),
    ("if (location.pathname === '/track') {", "if (params.get('view') === 'track') {"),
    ("history.replaceState(null, '', '/track');", "history.replaceState(null, '', location.pathname + '?view=track');"),
    ("$('#homeLink').href = '/';", "$('#homeLink').href = 'request.html';"),
    ('href="/track#${esc(trackCode)}"', 'href="request.html?view=track#${esc(trackCode)}"'),
], 'request.js'))
w('app.js', sub(js('app.js'), [
    ("history.replaceState(null, '', '/app');", "history.replaceState(null, '', 'app.html');"),
    ('<a href="/#signup">', '<a href="landing.html#signup">'),
    ("src=\"${att('audio')}\"", "src=\"${esc(t.audioUrl) || att('audio')}\""),
    ("src=\"${att('photo')}\"", "src=\"${esc(t.photoUrl) || att('photo')}\""),
    ('pollT = setInterval(() => this.refresh(), 15000);', 'pollT = setInterval(() => this.refresh(), 3000);'),
], 'app.js'))
print('demo built →', OUT)
