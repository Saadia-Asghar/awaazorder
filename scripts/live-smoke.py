#!/usr/bin/env python3
"""Smoke test of a deployed Awaaz Order (uses only the Python standard library).
Usage: python3 scripts/live-smoke.py <APP_URL>   (uses the demo account)
Creates a few SYNTHETIC orders, approves one, records a payment and sends simulated reminders."""
import json, sys, urllib.request, urllib.parse, uuid

URL = sys.argv[1].rstrip('/')
TOKEN = ''
fails = 0

def call(method, path, body=None, form=None, raw=None, ctype=None, pin=True):
    headers = {'Authorization': 'Bearer ' + TOKEN} if pin and TOKEN else {}
    data = None
    if body is not None:
        data = json.dumps(body).encode(); headers['Content-Type'] = 'application/json'
    elif form is not None:
        data = urllib.parse.urlencode(form).encode(); headers['Content-Type'] = 'application/x-www-form-urlencoded'
    elif raw is not None:
        data = raw; headers['Content-Type'] = ctype
    req = urllib.request.Request(URL + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            txt = r.read().decode('utf-8', 'replace'); code = r.status
    except urllib.error.HTTPError as e:
        txt = e.read().decode('utf-8', 'replace'); code = e.code
    try: return code, json.loads(txt)
    except Exception: return code, txt

def settle(order):
    import time
    for _ in range(30):
        if order.get('state') not in ('received', 'transcribing'): return order
        time.sleep(1); _, order = call('GET', f"/api/orders/{order['id']}"); order = order.get('order', order)
    return order

def check(ok, msg):
    global fails
    print(('PASS  ' if ok else 'FAIL  ') + msg)
    if not ok: fails += 1

code, cfg = call('GET', '/api/config', pin=False)
check(code == 200, f"config: runtime={cfg.get('runtime')} store={cfg.get('store')} bedrock={cfg.get('bedrock')} s3={cfg.get('s3')}")
code, _ = call('GET', '/api/orders', pin=False)
check(code == 401, 'API refuses requests without sign-in')
code, d = call('POST', '/api/auth/demo', {}, pin=False); TOKEN = d.get('token', '')
check(code == 200 and TOKEN, 'demo account sign-in')

code, o = call('POST', '/api/orders/text', {'phone': '+923000000109', 'text': 'Ali bhai ka order: do peti Olpers, teen darjan Lux sabun aur 10 kilo cheeni'})
o = settle(o)
check(code == 200 and len(o.get('lines', [])) == 3, f"text order {o.get('id')} -> {o.get('state')} via {o.get('processing', {}).get('extractor')}, {len(o.get('lines', []))} lines")
lines = o.get('lines', [])
for l in lines:
    print(f"        {l.get('qty')} {l.get('unit')} -> {l.get('productName')} = {l.get('qtyBase')} ({l.get('color')})")

code, pv = call('POST', f"/api/orders/{o['id']}/preview", {'lines': lines})
check(code == 200 and not pv.get('blocking'), f"preview total Rs {pv.get('total')}, blockers {pv.get('blocking')}")
code, ap = call('POST', f"/api/orders/{o['id']}/approve", {'lines': lines})
check(code == 200 and ap.get('order', {}).get('state') == 'confirmed', f"approve -> {ap.get('order', {}).get('state')} (send: {'simulated' if ap.get('order', {}).get('confirmation', {}).get('simulated') else 'WhatsApp'})")

code, pl = call('GET', '/api/picklist')
check(code == 200 and len(pl.get('items', [])) > 0, f"pick list: {len(pl.get('orders', []))} orders, {len(pl.get('items', []))} products")
code, st = call('POST', f"/api/orders/{o['id']}/status", {'state': 'packed'})
check(code == 200 and st.get('state') == 'packed', 'mark packed')

code, g = call('GET', '/api/growth')
check(code == 200 and len(g.get('reorders', [])) > 0, f"reminders: {len(g.get('reorders', []))} shops due to reorder, udhaar Rs {g.get('udhaarTotal')}")
if g.get('udhaar'):
    u = g['udhaar'][0]
    code, rem = call('POST', '/api/reminders/send', {'type': 'udhaar', 'phone': u['phone'], 'body': u['body']})
    check(code == 200, f"udhaar reminder approved for {u['shopName']} ({'simulated' if rem.get('simulated') else 'sent'})")
    code, pay = call('POST', f"/api/retailers/{urllib.parse.quote(u['phone'])}/payment", {'amount': 2000, 'method': 'jazzcash', 'note': 'smoke test'})
    check(code == 200, f"payment recorded, new balance Rs {pay.get('retailer', {}).get('udhaarBalance')}")

code, xml = call('POST', '/webhooks/whatsapp', form={'From': 'whatsapp:+923000000110', 'Body': 'teen peti tapal danedar aur do darjan colgate', 'NumMedia': '0', 'MessageSid': 'SMtest' + uuid.uuid4().hex[:8]}, pin=False)
check(code == 200 and 'mil gaya' in str(xml), 'WhatsApp webhook creates an order and replies')
code, xml = call('POST', '/webhooks/whatsapp', form={'From': 'whatsapp:+923000000110', 'Body': 'cancel kar do', 'NumMedia': '0', 'MessageSid': 'SMtest' + uuid.uuid4().hex[:8]}, pin=False)
check(code == 200 and 'owner tak' in str(xml), '"cancel" reply flags the order for the owner')

b = '----awaaz' + uuid.uuid4().hex[:6]
body = (f'--{b}\r\nContent-Disposition: form-data; name="phone"\r\n\r\n+923000000111\r\n'
        f'--{b}\r\nContent-Disposition: form-data; name="text"\r\n\r\nایک پیٹی لکس اور دو درجن کولگیٹ\r\n'
        f'--{b}\r\nContent-Disposition: form-data; name="audio"; filename="voice.webm"\r\nContent-Type: audio/webm\r\n\r\n').encode() + b'synthetic-audio' + f'\r\n--{b}--\r\n'.encode()
code, a = call('POST', '/api/orders/audio', raw=body, ctype=f'multipart/form-data; boundary={b}')
a = settle(a)
check(code == 200 and a.get('audio') and len(a.get('lines', [])) == 2, f"voice note stored in S3 + Urdu transcript -> {len(a.get('lines', []))} lines")

code, s = call('GET', '/api/stats')
check(code == 200, f"stats: waiting {s.get('waiting')}, today {s.get('todayOrders')}, approved value Rs {s.get('todayValue')}")
print('\n' + (f'{fails} FAILED' if fails else 'Live app: all checks passed'))
sys.exit(1 if fails else 0)
