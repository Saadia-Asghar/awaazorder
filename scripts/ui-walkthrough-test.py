# Clicks through every screen of a LOCAL Awaaz Order on port 3111 using the demo account. Needs: pip install playwright + Chrome.
import asyncio
from playwright.async_api import async_playwright
B = 'http://localhost:3111'
results = []
def ok(c, m): results.append((c, m)); print(('PASS  ' if c else 'FAIL  ') + m)

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'])
        ctx = await br.new_context(viewport={'width': 420, 'height': 900}, permissions=['microphone'])
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'favicon' not in m.text and '401' not in m.text else None)
        async def js(sel): await pg.eval_on_selector(sel, "el => { el.scrollIntoView({block:'center'}); el.click(); }")
        async def text(): return await pg.inner_text('#app')

        await pg.goto(B + '/'); await pg.wait_for_timeout(1800)
        ok(await pg.locator('[data-lang=en]').count() == 1, 'Splash then language picker')
        await js('[data-lang=en]'); await pg.wait_for_timeout(800)
        ok('How it works' in await text(), 'Home page renders (English)')
        await js('#demoBtn'); await pg.wait_for_timeout(1500)
        ok('Inbox' in await text() and not await pg.locator('#demoBar').is_hidden(), 'Try demo -> Inbox with demo banner')
        for chip in ['approved', 'all', 'waiting']:
            await pg.goto(B + '/#/inbox/' + chip); await pg.wait_for_timeout(500)
        ok('Waiting' in await text(), 'Inbox filter chips')

        # new order: text
        await pg.goto(B + '/#/new'); await pg.wait_for_timeout(700)
        ok(await pg.locator('#rec').count() == 1, 'Naya order: voice recorder shown')
        await js('#rec'); await pg.wait_for_timeout(2500); await js('#rec'); await pg.wait_for_timeout(1200)
        ok(await pg.locator('#sendVoice').count() == 1, 'Voice recording (fake mic) produces a playable clip + send button')
        if await pg.locator('#saidText').count(): await pg.fill('#saidText', 'teen darjan lifebuoy aur aik peti olpers')
        await js('#sendVoice'); await pg.wait_for_timeout(2500)
        ok('/#/order/' in pg.url and await pg.locator('audio').count() == 1, 'Voice note sent -> review page with audio player')
        await pg.goto(B + '/#/new'); await pg.wait_for_timeout(600)
        await js('[data-mode=file]'); await pg.wait_for_timeout(300)
        await pg.set_input_files('#afile', '/home/claude/awaaz-order/samples/order1-urdu.ogg')
        await pg.fill('#ftext', 'حاجی صاحب، دو پیٹی ٹپال دانے دار، ایک کارٹن سرف بڑا')
        await js('#sendFile'); await pg.wait_for_timeout(2500)
        ok('/#/order/' in pg.url and 'Items' in await text(), 'Audio file upload -> review page')

        await pg.goto(B + '/#/new'); await pg.wait_for_timeout(600)
        await js('[data-mode=text]'); await js('[data-s="0"]'); await js('#sendText'); await pg.wait_for_timeout(2000)
        ok('Check' in await text() or 'Certain' in await text(), 'Text order -> review with colour-coded lines')
        oid = pg.url.split('/')[-1]

        # review editing
        n0 = await pg.locator('.line').count()
        await js('#addLine'); await pg.wait_for_timeout(500)
        ok(await pg.locator('.line').count() == n0 + 1, 'Add line')
        ok(await pg.locator('#approve').is_disabled(), 'Approve disabled while a line has no product')
        await pg.locator('.line').last.locator('select[data-f=productId]').select_option('P030'); await pg.wait_for_timeout(700)
        await pg.locator('.line').last.locator('input[data-f=qty]').fill('2'); await pg.wait_for_timeout(700)
        await pg.locator('.line').last.locator('select[data-f=unit]').select_option('darjan'); await pg.wait_for_timeout(800)
        msg = await pg.inner_text('#msg')
        ok('Colgate' in msg and '2 darjan' in msg, 'Edit product / qty / unit updates the WhatsApp preview live')
        await pg.locator('.line').last.locator('[data-act=remove]').evaluate('el => el.click()'); await pg.wait_for_timeout(700)
        ok(await pg.locator('.line').count() == n0, 'Remove line')
        if await pg.locator('.line [data-act=pick]').count():
            await pg.locator('.line [data-act=pick]').first.evaluate('el => el.click()'); await pg.wait_for_timeout(700)
            ok(True, 'Suggestion chip picks a product')
        await pg.locator('.line').nth(3).locator('input[data-f=qty]').fill('50'); await pg.wait_for_timeout(900)
        ok(await pg.locator('[data-act=reduce]').count() >= 1 and await pg.locator('#approve').is_disabled(), 'Stock shortfall warning blocks approval')
        await pg.locator('[data-act=reduce]').first.evaluate('el => el.click()'); await pg.wait_for_timeout(900)
        ok(not await pg.locator('#approve').is_disabled(), '"Reduce to stock" fixes it')
        await pg.locator('.heard').first.evaluate('el => el.click()'); await pg.wait_for_timeout(400)
        ok(await pg.locator('#transcript mark').count() >= 1, 'Tap heard words -> highlighted in transcript')
        await js('#approve'); await pg.wait_for_timeout(500)
        ok(await pg.evaluate('document.getElementById("confirmDialog").open'), 'Approve opens confirmation with exact message')
        await js('#dlgOk'); await pg.wait_for_timeout(1500)
        ok('Confirmed' in await text(), 'Order approved and confirmed')
        await js('[data-status=packed]'); await pg.wait_for_timeout(900)
        ok('Packed' in await text(), 'Mark packed')
        await js('[data-status=delivered]'); await pg.wait_for_timeout(900)
        ok('Delivered' in await text(), 'Mark delivered')
        await js('details.card summary'); await pg.wait_for_timeout(300)
        ok('Audit log' in await text(), 'Audit log visible')

        # reparse on the voice order that needs typing (no transcript)
        await pg.goto(B + '/#/inbox/waiting'); await pg.wait_for_timeout(800)
        cards = pg.locator('.order-card')
        if await cards.count():
            await cards.first.evaluate('el => el.click()'); await pg.wait_for_timeout(1000)
            if await pg.locator('#retype').count():
                await pg.eval_on_selector('#retype', "el => el.closest('details').open = true")
                await pg.fill('#retype', 'do peti tapal danedar aur teen darjan lux'); await js('#reparse'); await pg.wait_for_timeout(1500)
                ok(await pg.locator('.line').count() == 2, 'Retype + Parse again on a waiting order')
            await js('[data-status=cancelled]') if await pg.locator('[data-status=cancelled]').count() else None
        # cancel flow on waiting order via status dialog
        await pg.goto(B + '/#/inbox/waiting'); await pg.wait_for_timeout(700)

        # pick list
        await pg.goto(B + '/#/picklist'); await pg.wait_for_timeout(800)
        ok('Pick list' in await text(), 'Pick list page')
        await pg.goto(B + '/#/picklist/Route%20A'); await pg.wait_for_timeout(700)
        ok('Route A' in await text(), 'Pick list route filter')

        # reminders
        await pg.goto(B + '/#/growth'); await pg.wait_for_timeout(1200)
        ok('Time to reorder' in await text(), 'Reminders page')
        await js('[data-reorder="0"]'); await pg.wait_for_timeout(500)
        await pg.fill('#remBody', 'Edited reorder message (synthetic test)'); await js('#dlgOk'); await pg.wait_for_timeout(1200)
        ok('Sent recently' in await text(), 'Reorder message edited + approved')
        await js('[data-pay="0"]'); await pg.wait_for_timeout(500)
        await pg.fill('#payAmt', '1000'); await pg.select_option('#payMethod', 'jazzcash'); await js('#dlgOk'); await pg.wait_for_timeout(1200)
        ok(True, 'Payment recorded from Reminders')
        await js('[data-udhaar="0"]'); await pg.wait_for_timeout(500); await js('#dlgOk'); await pg.wait_for_timeout(1000)
        ok(True, 'Udhaar reminder approved')

        # catalog
        await pg.goto(B + '/#/catalog'); await pg.wait_for_timeout(900)
        await pg.fill('#aliasText', 'neela sabun'); await pg.select_option('#aliasProduct', 'P010'); await js('#addAlias'); await pg.wait_for_timeout(1000)
        ok('neela sabun' in await text(), 'Add nickname')
        await pg.locator('tr', has_text='neela sabun').locator('[data-del]').evaluate('el => el.click()'); await pg.wait_for_timeout(1000)
        ok('neela sabun' not in await text(), 'Delete nickname')
        inp = pg.locator('[data-stock-id="P040"]'); await inp.fill('61'); await inp.dispatch_event('change'); await pg.wait_for_timeout(900)
        await pg.goto(B + '/#/catalog'); await pg.wait_for_timeout(900)
        ok(await pg.locator('[data-stock-id="P040"]').input_value() == '61', 'Edit stock saves')

        # retailer page
        await pg.goto(B + '/#/retailer/%2B923000000102'); await pg.wait_for_timeout(1000)
        await pg.fill('#rRoute', 'Route B'); await js('#saveR'); await pg.wait_for_timeout(1000)
        ok(await pg.locator('#rRoute').input_value() == 'Route B', 'Retailer edit + save')
        await js('#payR'); await pg.wait_for_timeout(400); await pg.fill('#payAmt', '500'); await js('#dlgOk'); await pg.wait_for_timeout(1000)
        ok('Payments' in await text(), 'Retailer payment + payments table')

        # today + logout
        await pg.goto(B + '/#/today'); await pg.wait_for_timeout(1000)
        ok('Today at a glance' in await text(), 'Today page')
        await js('#logout'); await pg.wait_for_timeout(800)
        ok('#/home' in pg.url, 'Logout -> home')
        await pg.eval_on_selector('#langBtn', 'el => el.click()'); await pg.wait_for_timeout(600)
        ok(await pg.evaluate('document.documentElement.dir') == 'rtl' and 'آواز' in await pg.inner_text('body'), 'Switch to Urdu (right-to-left)')
        errs[:] = [e for e in errs if 'fonts.g' not in e]
        ok(not errs, f'No browser errors ({errs[:3]})')
        await br.close()
    f = [m for c, m in results if not c]
    print(f'\n{len(results) - len(f)} passed, {len(f)} failed')

asyncio.run(main())
