#!/usr/bin/env python3
"""Exercises EVERY route of a running Awaaz Order (local or deployed). Standard library only.
Usage: python3 scripts/full-route-test.py <APP_URL>
Signs in to the shared DEMO shop (and creates one throw-away test account to check data separation).
Creates SYNTHETIC orders, edits a product/alias/retailer (and puts them back), approves, packs, delivers, cancels."""
import json, sys, time, urllib.request, urllib.parse, uuid

URL = sys.argv[1].rstrip('/')
TOKEN = ''
fails, passes = 0, 0

def call(method, path, body=None, form=None, raw=None, ctype=None, pin=True, want_bytes=False):
    headers = {'Authorization': 'Bearer ' + TOKEN} if pin and TOKEN else {}
    data = None
    if body is not None: data = json.dumps(body).encode(); headers['Content-Type'] = 'application/json'
    elif form is not None: data = urllib.parse.urlencode(form).encode(); headers['Content-Type'] = 'application/x-www-form-urlencoded'
    elif raw is not None: data = raw; headers['Content-Type'] = ctype
    req = urllib.request.Request(URL + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as r: content, code, ct = r.read(), r.status, r.headers.get('content-type', '')
    except urllib.error.HTTPError as e: content, code, ct = e.read(), e.code, e.headers.get('content-type', '')
    if want_bytes: return code, content, ct
    txt = content.decode('utf-8', 'replace')
    try: return code, json.loads(txt)
    except Exception: return code, txt

def check(ok, msg):
    global fails, passes
    print(('PASS  ' if ok else 'FAIL  ') + msg)
    if ok: passes += 1
    else: fails += 1

def settle(o):
    for _ in range(40):
        if o.get('state') not in ('received', 'transcribing'): return o
        time.sleep(1); _, d = call('GET', f"/api/orders/{o['id']}"); o = d.get('order', o)
    return o

q = urllib.parse.quote
print(f'== Testing {URL}\n')

# ---- static, public, auth
c, html = call('GET', '/', pin=False); check(c == 200 and 'Awaaz Order' in html, 'GET /  (dashboard HTML)')
c, b, ct = call('GET', '/app.js', pin=False, want_bytes=True); check(c == 200 and b'renderHome' in b, 'GET /app.js')
c, b, ct = call('GET', '/styles.css', pin=False, want_bytes=True); check(c == 200 and 'css' in ct, 'GET /styles.css')
c, html = call('GET', '/some/deep/link', pin=False); check(c == 200 and 'Awaaz Order' in html, 'SPA fallback for unknown paths')
c, h = call('GET', '/healthz', pin=False); check(c == 200 and h.get('ok'), 'GET /healthz')
c, cfg = call('GET', '/api/config', pin=False); check(c == 200 and cfg.get('authRequired'), f"GET /api/config (store={cfg.get('store')}, runtime={cfg.get('runtime')}, bedrock={cfg.get('bedrock')}, s3={cfg.get('s3')})")
c, _ = call('GET', '/api/orders', pin=False); check(c == 401, 'GET /api/orders without sign-in -> 401')
c, _ = call('GET', '/api/products', pin=False); check(c == 401, 'GET /api/products without sign-in -> 401')
TOKEN = 'bad.token'; c, _ = call('GET', '/api/stats'); check(c == 401, 'forged token -> 401')
TOKEN = ''
c, d = call('POST', '/api/auth/demo', {}, pin=False); check(c == 200 and d.get('token') and d['user']['demo'], 'POST /api/auth/demo (demo account, no password)')
DEMO = d['token']
login = '0300' + str(uuid.uuid4().int)[:7]
c, d = call('POST', '/api/auth/signup', {'name': 'Route Test', 'business': 'Route Test Traders', 'login': login, 'password': 'test-pass-1'}, pin=False)
check(c == 200 and d.get('token') and d['user']['business'] == 'Route Test Traders', f"POST /api/auth/signup ({d.get('user', {}).get('login')})")
c, d2 = call('POST', '/api/auth/signup', {'name': 'Route Test', 'business': 'Other Traders', 'login': login, 'password': 'test-pass-1'}, pin=False); check(c == 409, 'duplicate sign-up -> 409')
c, _ = call('POST', '/api/auth/signup', {'name': 'A', 'business': '', 'login': 'nope', 'password': '1'}, pin=False); check(c == 400, 'invalid sign-up -> 400')
c, _ = call('POST', '/api/auth/signin', {'login': login, 'password': 'wrong-pass'}, pin=False); check(c == 401, 'sign-in with wrong password -> 401')
c, d = call('POST', '/api/auth/signin', {'login': login, 'password': 'test-pass-1'}, pin=False); check(c == 200 and d.get('token'), 'POST /api/auth/signin')
TOKEN = d['token']
c, m = call('GET', '/api/me'); check(c == 200 and m['business'] == 'Route Test Traders' and not m['demo'], 'GET /api/me (own shop)')
c, own = call('GET', '/api/orders?history=1'); _, prods = call('GET', '/api/products')
check(c == 200 and len(own) == 0 and len(prods) >= 40, f'new shop: own empty order book + starter catalog ({len(prods)} products)')
c, mine = call('POST', '/api/orders/text', {'phone': '+923000000101', 'text': 'aik peti olpers'}); mine = settle(mine)
TOKEN = DEMO
_, dmine = call('GET', f"/api/orders/{mine['id']}")
check(not (isinstance(dmine, dict) and dmine.get('order', {}).get('text') == 'aik peti olpers'), "demo shop cannot see the new account's order")
c, m = call('GET', '/api/me'); check(c == 200 and m['demo'], 'GET /api/me (demo)')

# ---- catalog
c, products = call('GET', '/api/products'); check(c == 200 and len(products) >= 40, f'GET /api/products ({len(products)} products)')
p = next(x for x in products if x['id'] == 'P032')
c, upd = call('PATCH', '/api/products/P032', {'stock': p['stock'] + 5}); check(c == 200 and upd['stock'] == p['stock'] + 5, 'PATCH /api/products/:id (stock)')
call('PATCH', '/api/products/P032', {'stock': p['stock']})
c, _ = call('PATCH', '/api/products/NOPE', {'stock': 1}); check(c == 404, 'PATCH unknown product -> 404')
c, aliases = call('GET', '/api/aliases'); check(c == 200 and len(aliases) >= 12, f'GET /api/aliases ({len(aliases)})')
tag = 'test nick ' + uuid.uuid4().hex[:4]
c, a = call('POST', '/api/aliases', {'text': tag, 'productId': 'P009'}); check(c == 200 and a.get('productId') == 'P009', 'POST /api/aliases')
c, _ = call('POST', '/api/aliases', {'text': ''}); check(c == 400, 'POST /api/aliases invalid -> 400')
c, d = call('DELETE', '/api/aliases/' + q(a['text'])); check(c == 200 and d.get('ok'), 'DELETE /api/aliases/:text')

# ---- retailers
c, rets = call('GET', '/api/retailers'); check(c == 200 and len(rets) >= 12, f'GET /api/retailers ({len(rets)})')
c, rd = call('GET', '/api/retailers/' + q('+923000000103')); check(c == 200 and rd['retailer']['shopName'] and 'payments' in rd, f"GET /api/retailers/:phone ({len(rd.get('orders', []))} orders incl. history)")
c, rp = call('PATCH', '/api/retailers/' + q('+923000000103'), {'area': 'Railway Road'}); check(c == 200 and rp['area'] == 'Railway Road', 'PATCH /api/retailers/:phone')
c, _ = call('GET', '/api/retailers/' + q('+920000000999')); check(c == 404, 'GET unknown retailer -> 404')

# ---- orders: text -> preview -> approve -> packed -> delivered
c, o = call('POST', '/api/orders/text', {'phone': '+923000000103', 'text': 'Noor bhai: do peti Olpers, teen darjan Lux sabun, aur 10 kilo cheeni kal subah'})
o = settle(o)
check(c == 200 and len(o.get('lines', [])) == 3, f"POST /api/orders/text -> {o.get('id')} {o.get('state')} by {o.get('processing', {}).get('extractor')}")
for l in o.get('lines', []): print(f"        {l['qty']} {l['unit']} -> {l['productName']} = {l['qtyBase']} ({l['color']})")
c, _ = call('POST', '/api/orders/text', {'phone': '+923000000103', 'text': ''}); check(c == 400, 'POST /api/orders/text empty -> 400')
c, lst = call('GET', '/api/orders'); check(c == 200 and any(x['id'] == o['id'] for x in lst) and not any(x['source'] == 'history' for x in lst), f'GET /api/orders ({len(lst)}, history hidden)')
c, lh = call('GET', '/api/orders?history=1'); check(c == 200 and len(lh) > len(lst), f'GET /api/orders?history=1 ({len(lh)})')
c, od = call('GET', f"/api/orders/{o['id']}"); check(c == 200 and od['order']['id'] == o['id'] and len(od['audit']) >= 2, f"GET /api/orders/:id (audit {len(od['audit'])} steps)")
c, _ = call('GET', '/api/orders/AO-0'); check(c == 404, 'GET unknown order -> 404')
c, rp = call('POST', f"/api/orders/{o['id']}/reprocess", {'text': 'do peti olpers aur teen darjan lux'}); check(c == 200 and len(rp.get('lines', [])) == 2, 'POST /api/orders/:id/reprocess (owner retypes)')
lines = rp['lines']
c, pv = call('POST', f"/api/orders/{o['id']}/preview", {'lines': lines}); check(c == 200 and pv['total'] > 0 and 'Assalam' in pv['message'] and not pv['blocking'], f"POST /api/orders/:id/preview (Rs {pv.get('total')})")
bad = [dict(lines[0], productId=None)]
c, pvb = call('POST', f"/api/orders/{o['id']}/preview", {'lines': bad}); check(c == 200 and pvb['blocking'], 'preview blocks a line with no product')
c, ab = call('POST', f"/api/orders/{o['id']}/approve", {'lines': bad}); check(c == 400, 'approve refused while a line has no product -> 400')
big = [dict(lines[0], qty=99999)]
c, ab = call('POST', f"/api/orders/{o['id']}/approve", {'lines': big}); check(c == 400, 'approve refused when stock is short -> 400')
c, ap = call('POST', f"/api/orders/{o['id']}/approve", {'lines': lines}); check(c == 200 and ap['order']['state'] == 'confirmed', f"POST /api/orders/:id/approve -> {ap.get('order', {}).get('state')}")
c, ap2 = call('POST', f"/api/orders/{o['id']}/approve", {'lines': lines}); check(c != 200, 'approving twice is refused')
c, pl = call('GET', '/api/picklist'); check(c == 200 and any(x['id'] == o['id'] for x in pl['orders']), f"GET /api/picklist ({len(pl['items'])} products)")
c, plr = call('GET', '/api/picklist?route=' + q('Route A')); check(c == 200 and all(x['route'] == 'Route A' for x in plr['orders']), 'GET /api/picklist?route=Route A')
c, st = call('POST', f"/api/orders/{o['id']}/status", {'state': 'packed'}); check(c == 200 and st['state'] == 'packed', 'status -> packed')
_, before = call('GET', '/api/retailers/' + q('+923000000103'))
c, st = call('POST', f"/api/orders/{o['id']}/status", {'state': 'delivered'}); check(c == 200 and st['state'] == 'delivered', 'status -> delivered')
_, after = call('GET', '/api/retailers/' + q('+923000000103'))
check(after['retailer']['udhaarBalance'] == before['retailer']['udhaarBalance'] + ap['order']['total'], 'delivery adds the order total to udhaar')
c, _ = call('POST', f"/api/orders/{o['id']}/status", {'state': 'packed'}); check(c == 400, 'invalid status change -> 400')

# ---- cancel restores stock
c, o2 = call('POST', '/api/orders/text', {'phone': '+923000000104', 'text': 'aik peti colgate'}); o2 = settle(o2)
pid = o2['lines'][0]['productId']; _, prods = call('GET', '/api/products'); s0 = next(x for x in prods if x['id'] == pid)['stock']
call('POST', f"/api/orders/{o2['id']}/approve", {'lines': o2['lines']})
c, cx = call('POST', f"/api/orders/{o2['id']}/status", {'state': 'cancelled'})
_, prods = call('GET', '/api/products'); s1 = next(x for x in prods if x['id'] == pid)['stock']
check(c == 200 and cx['state'] == 'cancelled' and s1 == s0, 'cancel after approve puts stock back')

# ---- voice note upload (S3) with browser transcript, and audio playback
b = '----awaaz' + uuid.uuid4().hex[:6]
audio = b'OggS-synthetic-voice-' + uuid.uuid4().hex.encode()
body = (f'--{b}\r\nContent-Disposition: form-data; name="phone"\r\n\r\n+923000000106\r\n'
        f'--{b}\r\nContent-Disposition: form-data; name="text"\r\n\r\nدو پیٹی ٹپال دانے دار اور تین درجن لائف بوائے\r\n'
        f'--{b}\r\nContent-Disposition: form-data; name="audio"; filename="voice.ogg"\r\nContent-Type: audio/ogg\r\n\r\n').encode() + audio + f'\r\n--{b}--\r\n'.encode()
c, va = call('POST', '/api/orders/audio', raw=body, ctype=f'multipart/form-data; boundary={b}'); va = settle(va)
check(c == 200 and va.get('audio') and len(va.get('lines', [])) == 2, f"POST /api/orders/audio (Urdu speech text -> {len(va.get('lines', []))} lines, audio {va.get('audio', {}).get('key')})")
c, got, ct = call('GET', f"/api/orders/{va['id']}/audio?t={TOKEN}", pin=False, want_bytes=True); check(c == 200 and got == audio and 'audio' in ct, 'GET /api/orders/:id/audio returns the exact recording')
body2 = (f'--{b}\r\nContent-Disposition: form-data; name="phone"\r\n\r\n+923000000106\r\n--{b}\r\nContent-Disposition: form-data; name="audio"; filename="v.ogg"\r\nContent-Type: audio/ogg\r\n\r\n').encode() + audio + f'\r\n--{b}--\r\n'.encode()
c, vn = call('POST', '/api/orders/audio', raw=body2, ctype=f'multipart/form-data; boundary={b}'); vn = settle(vn)
check(c == 200 and vn['state'] == 'needs_review' and vn.get('error'), 'voice note without transcript waits for the owner to type it')
c, _ = call('POST', '/api/orders/audio', raw=b'--x--', ctype='multipart/form-data; boundary=x'); check(c == 400, 'POST /api/orders/audio without file -> 400')

# ---- growth, reminders, payments
c, g = call('GET', '/api/growth'); check(c == 200 and 'reorders' in g and 'udhaar' in g, f"GET /api/growth ({len(g['reorders'])} reorders due, {len(g['udhaar'])} udhaar)")
if g['reorders']:
    r0 = g['reorders'][0]
    c, s = call('POST', '/api/reminders/send', {'type': 'reorder', 'phone': r0['phone'], 'body': r0['body']}); check(c == 200, f"POST /api/reminders/send reorder ({'simulated' if s.get('simulated') else 'sent'})")
if g['udhaar']:
    u0 = g['udhaar'][0]
    c, s = call('POST', '/api/reminders/send', {'type': 'udhaar', 'phone': u0['phone'], 'body': u0['body']}); check(c == 200, 'POST /api/reminders/send udhaar')
c, _ = call('POST', '/api/reminders/send', {'type': 'spam', 'phone': '+923000000101', 'body': 'x'}); check(c == 400, 'reminder of unknown type refused -> 400')
c, pay = call('POST', '/api/retailers/' + q('+923000000108') + '/payment', {'amount': 1500, 'method': 'easypaisa', 'note': 'route test'})
check(c == 200 and pay['payment']['balanceAfter'] == pay['payment']['balanceBefore'] - 1500, 'POST /api/retailers/:phone/payment')
c, _ = call('POST', '/api/retailers/' + q('+923000000108') + '/payment', {'amount': 0}); check(c == 400, 'payment of 0 refused -> 400')
c, pays = call('GET', '/api/payments'); check(c == 200 and len(pays) >= 1, f'GET /api/payments ({len(pays)})')
c, g2 = call('GET', '/api/growth'); check(c == 200 and len(g2['sent']) >= 1, 'sent reminders listed and cooled down')

# ---- WhatsApp webhook
sid = lambda: 'SM' + uuid.uuid4().hex[:10]
c, x = call('POST', '/webhooks/whatsapp', form={'From': 'whatsapp:+923000000107', 'Body': 'do peti tapal danedar aur aik darjan colgate', 'NumMedia': '0', 'MessageSid': sid()}, pin=False)
check(c == 200 and 'mil gaya' in x, 'webhook: text order -> receipt')
c, x = call('POST', '/webhooks/whatsapp', form={'From': 'whatsapp:+923000000107', 'Body': 'theek hai', 'NumMedia': '0', 'MessageSid': sid()}, pin=False)
check(c == 200 and 'mil gaya' not in x, 'webhook: "theek hai" is not an order')
c, x = call('POST', '/webhooks/whatsapp', form={'From': 'whatsapp:+923000000107', 'Body': 'nahi chahiye cancel', 'NumMedia': '0', 'MessageSid': sid()}, pin=False)
check(c == 200 and 'owner tak' in x, 'webhook: "cancel" flags the open order')
c, x = call('POST', '/webhooks/whatsapp', form={'From': 'whatsapp:+923009998877', 'Body': 'aik peti lux', 'NumMedia': '0', 'MessageSid': sid()}, pin=False)
_, rr = call('GET', '/api/retailers/' + q('+923009998877'))
check(c == 200 and rr.get('retailer', {}).get('isNew'), 'webhook: unknown number becomes a "New shop"')

# ---- dashboard data
c, s = call('GET', '/api/stats'); check(c == 200 and 'byState' in s, f"GET /api/stats (waiting {s.get('waiting')}, today {s.get('todayOrders')}, Rs {s.get('todayValue')})")
c, au = call('GET', '/api/audit'); check(c == 200 and len(au) > 5, f'GET /api/audit ({len(au)} rows)')

print(f'\n{passes} passed, {fails} failed')
sys.exit(1 if fails else 0)
