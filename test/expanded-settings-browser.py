"""Expanded production settings library: synthetic data, no accounts or external traffic."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright, expect

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
BASE = 'http://display.invalid'
GITHUB = 'ahvmnpigtdloxc'
HARNESS = 'rbAFBRPSHMCT'
ALL = GITHUB + HARNESS + 'z'
SPRITE = 'rbspviahmngctoldxFBHRPMCSATz'


def run(browser, screenshots):
    device = dict(id='fixture', address='192.0.2.10', widgets=5, pages='rb', online=True, pending=False,
                  flags=127, brightness=70, bindings='np0', count=1, index=1,
                  github=dict(state='off'))
    actions, external, errors = [], [], []
    hold = False
    page = browser.new_page(viewport=dict(width=1280, height=1000))
    page.on('pageerror', lambda error: errors.append(str(error)))

    def route(r):
        u = urlsplit(r.request.url)
        if u.netloc != 'display.invalid':
            external.append(r.request.url)
            return r.abort()
        assets = {'/settings':'settings.html', '/phone/settings':'settings.html',
                  '/settings.js':'settings.js', '/styles.css':'styles.css', '/tiles.webp':'tiles.webp'}
        if u.path in assets:
            return r.fulfill(path=PUBLIC / assets[u.path], headers={
                'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'"})
        if u.path == '/api/display-settings':
            if r.request.method == 'POST':
                action = parse_qs(u.query)['action'][0]
                actions.append(action)
                if action.startswith('pages-'):
                    keys = action[6:]
                    assert set(keys) <= set(ALL) and len(set(keys)) == len(keys) and set(keys) & set('rb')
                    if hold: device['pending'] = action
                    else: device['pages'] = keys
                elif action == 'gh-connect': device['github'] = dict(state='connected', login='octocat')
                elif action == 'gh-off': device['github'] = dict(state='off')
                else: raise AssertionError(action)
                return r.fulfill(json={})
            return r.fulfill(json={'devices':[device]})
        return r.fulfill(status=404)

    page.route('**/*', route)

    def load(phone=False):
        page.goto(BASE + ('/phone/settings' if phone else '/settings'))
        expect(page.locator('#widgets-state')).to_contain_text('Layout saved')

    def library(label):
        if page.locator('#widget-hidden-wrap').is_hidden(): page.locator('#widget-add').click()
        details = page.locator('.library-category').filter(has=page.get_by_text(label + ' ·', exact=False))
        if not details.evaluate('(d) => d.open'): details.locator('summary').click()
        return details

    def wait_for_readback():
        page.wait_for_event('response', timeout=7000, predicate=lambda r:
                            r.url == BASE + '/api/display-settings' and r.request.method == 'GET')

    def saved(keys):
        expect(page.locator('#widget-order .widget-tile')).to_have_count(len(keys)+1)
        assert page.locator('#widget-order .widget-tile').evaluate_all('(rows)=>rows.map(r=>r.dataset.key).join("")') == keys+'s'

    load()
    for key in GITHUB:
        group = library('GitHub')
        group.locator(f'[data-key="{key}"] .tile-toggle').click()
        expect(page.locator('#github-dialog')).to_be_visible()
        expect(page.locator('#github-widget-title')).not_to_contain_text('undefined')
        page.locator('#github-back').click()
        saved('rb')
    library('GitHub').locator('[data-key="a"] .tile-toggle').click()
    page.locator('#github-connect').click()
    expect(page.locator('#github-dialog')).to_be_hidden()
    saved('rba')
    # Every supported tile can be appended and ordered without sorting the saved lineup.
    for label, keys in [('GitHub', GITHUB[1:]), ('Harness', HARNESS[2:]), ('System','z')]:
        for key in keys:
            library(label).locator(f'[data-key="{key}"] .tile-toggle').click()
            expect(page.locator(f'#widget-order [data-key="{key}"]')).to_be_visible()
    saved('rba'+GITHUB[1:]+HARNESS[2:]+'z')
    page.get_by_role('button', name='Remove Usage bars', exact=True).click()
    expect(page.locator('#widget-order [data-key="b"]')).to_have_count(0)
    expect(page.get_by_role('button', name='Reorder System monitor', exact=True)).to_be_enabled()
    expect(page.get_by_role('button', name='Remove Usage rings', exact=True)).to_be_disabled()
    page.get_by_role('button', name='Reorder System monitor', exact=True).press('ArrowUp')
    expect(page.locator('#widget-order .widget-tile').nth(-3)).to_have_attribute('data-key','z')
    state = page.locator('#widgets-state')
    expect(state).to_contain_text('Layout saved')
    for width, phone in [(1280,False),(390,True)]:
        page.set_viewport_size(dict(width=width,height=844))
        device.update(pages='rbxhniz', pending=False)
        load(phone)
        start = len(actions)
        hold = True
        for key in 'xhn':
            page.locator(f'#widget-order [data-key="{key}"] .tile-toggle').click()
        page.get_by_role('button', name='Reorder System monitor', exact=True).press('ArrowUp')
        wait_for_readback()
        saved('rbzi')
        expect(state).to_contain_text('keep editing')
        assert actions[start:] == ['pages-rbhniz']
        device.update(pages='rbhniz', pending=False)
        hold = False
        wait_for_readback()
        expect(state).to_contain_text('Layout saved')
        saved('rbzi')
        assert actions[start:] == ['pages-rbhniz','pages-rbzi']
        # A negative readback must discard the queued edits, not overwrite the panel.
        hold = True
        for key in 'zi':
            page.locator(f'#widget-order [data-key="{key}"] .tile-toggle').click()
        saved('rb')
        wait_for_readback()
        device['pending'] = False
        wait_for_readback()
        expect(state).to_contain_text('not confirmed')
        saved('rbzi')
        assert actions[start+2:] == ['pages-rbi']
        hold = False
        for light in [True,False]:
            device['pages'] = 'rb'
            device['flags'] = 127 if light else 95
            page.set_viewport_size(dict(width=width,height=844))
            load(phone)
            for label, keys in [('GitHub',GITHUB),('Harness',HARNESS[2:]),('System','z')]:
                group = library(label)
                assert group.locator('.widget-tile').evaluate_all('(rows)=>rows.map(r=>r.dataset.key).join("")') == keys
                for tile in group.locator('.widget-tile').all():
                    key = tile.get_attribute('data-key')
                    preview = tile.locator('.tile-preview')
                    position = preview.evaluate('(n) => getComputedStyle(n).backgroundPositionX')
                    assert abs(float(position.rstrip('%')) - SPRITE.index(key)*100/27) < .001
                    assert preview.evaluate('(n) => getComputedStyle(n).backgroundSize') == '2800% 400%'
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                if screenshots:
                    screenshots.mkdir(parents=True,exist_ok=True)
                    page.screenshot(path=str(screenshots/f'{width}-{"light" if light else "dark"}-{label.lower()}.png'),full_page=True)
                group.locator('summary').click()
    # Explicit future/old versions preserve the existing library and reject expanded pages.
    for version in [None,4,9,'5','6','7','8']:
        device['widgets'] = version
        device['pages'] = 'rb'
        load(); page.locator('#widget-add').click()
        assert page.locator('.library-category').count() == 0
        assert page.locator('#widget-hidden .widget-tile').count() == 3
    device['widgets'] = 5
    for invalid in ['rra','az','rs','rq']:
        device['pages'] = invalid
        page.reload()
        expect(page.locator('#widgets-state')).to_contain_text('unavailable')
    assert not external and not errors, (external, errors)
    assert page.evaluate('localStorage.length === 0 && sessionStorage.length === 0')
    page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--screenshots',type=Path)
    parser.add_argument('--browser',choices=['chromium','firefox','webkit'],default='chromium')
    args = parser.parse_args()
    with sync_playwright() as p:
        browser = getattr(p,args.browser).launch()
        run(browser,args.screenshots)
        browser.close()
    print('PASS: expanded groups, all GitHub connection dialogs, lineup ordering, required usage, capability isolation, desktop/phone themes, CSP and no external traffic.')
