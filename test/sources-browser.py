"""Synthetic source setup and v7 lineup checks; never contacts a provider."""
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
import os
import sys
from playwright.sync_api import sync_playwright, expect

public = Path(__file__).resolve().parents[1] / 'public'
out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(os.environ.get('TMPDIR', '/tmp')) / 'sources-browser'
out.mkdir(parents=True, exist_ok=True)
ids = ['agents', 'grafana', 'trello', 'azure', 'aws']
configs = {
    'agents': {'url': 'https://agents.invalid/status\nhttps://hermes.invalid/export', 'token': 'synthetic-only'},
    'grafana': {'url': 'https://grafana.invalid/subpath/', 'token': 'synthetic-only',
                'uid': 'prometheus', 'query': 'up', 'unit': 'nodes'},
    'trello': {'feed': 'https://calendar.invalid/one.ics\nhttps://calendar.invalid/two.ics'},
    'azure': {'subscription': '00000000-0000-4000-8000-000000000001', 'budget': '100'},
    'aws': {'profile': 'fixture', 'budget': '100'},
}


def run(browser, phone=False, no_display=False, legacy=False):
    device = dict(id='fixture', address='192.0.2.10', widgets=6 if legacy else 7,
                  pages='rb', online=True, pending=False, flags=65, brightness=75,
                  bindings='np0', count=1, index=1, github={'state': 'connected'})
    states = dict.fromkeys(ids, 'connected' if phone else 'off')
    configurations = {
        id: dict.fromkeys(configs[id], '') if no_display and id in ('azure', 'aws') else configs[id]
        for id in ids
    }
    page = browser.new_page(viewport={'width': 390 if phone else 1280, 'height': 844 if phone else 960})
    errors, posts = [], []
    fail = False
    page.on('pageerror', lambda e: errors.append(str(e)))

    def route(r):
        nonlocal fail
        u = urlsplit(r.request.url)
        assert u.netloc == 'meter.invalid'
        if u.path == '/api/display-settings':
            if r.request.method == 'POST':
                action = parse_qs(u.query)['action'][0]
                assert action.startswith('pages-')
                device['pages'] = action[6:]
                return r.fulfill(json={})
            data = {'devices': [] if no_display else [device],
                    'github': {'state': 'connected'}, 'clockodo': 'connected'}
            if not legacy:
                data['sources'] = states
            return r.fulfill(json=data)
        if u.path == '/api/sources':
            assert not phone and r.request.method == 'POST' and not u.query
            assert r.request.headers['x-meter-dashboard'] == '1'
            assert r.request.headers['content-type'] == 'application/json'
            payload = r.request.post_data_json
            posts.append(payload)
            if fail:
                fail = False
                return r.fulfill(status=422, json={'error': 'synthetic-response-must-not-appear'})
            if payload.get('disconnect'):
                assert payload == {'id': payload['id'], 'disconnect': True}
                states[payload['id']] = 'off'
            else:
                assert payload == {'id': payload['id'], 'config': configurations[payload['id']]}
                states[payload['id']] = 'connected'
            return r.fulfill(json={'sources': states})
        if u.path in ('/settings', '/phone/settings'):
            return r.fulfill(path=public / 'settings.html')
        if u.path in ('/tiles.webp', '/styles.css', '/settings.js'):
            return r.fulfill(path=public / u.path[1:])
        return r.fulfill(status=404)

    def shot(name):
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.screenshot(path=out / (('phone-' if phone else 'desktop-') +
                                   ('no-display-' if no_display else '') + name + '.png'), full_page=True)

    def open_add(id):
        if page.is_hidden('#provider-list'):
            page.click('#add-toggle')
        page.click('#add-' + id)
        expect(page.locator('#source-dialog')).to_be_visible()

    def fill(id):
        for name, value in configurations[id].items():
            page.fill('#source-' + name, value)

    def empty():
        assert page.locator('#source-fields input, #source-fields textarea').count() == 0

    page.route('**/*', route)
    page.goto('http://meter.invalid' + ('/phone' if phone else '') + '/settings#account')
    expect(page.locator('#account')).to_have_text('No account reported.' if no_display else 'Account 1 of 1')
    if legacy:
        for id in ids:
            expect(page.locator('#add-' + id)).to_be_hidden()
            expect(page.locator('#' + id + '-settings')).to_be_hidden()
        page.click('a[href="#widgets"]')
        page.click('#widget-add')
        assert page.locator('[data-key="E"]').count() == 0
    elif phone:
        for id in ids:
            expect(page.locator('#' + id + '-status')).to_have_text('Connected')
            expect(page.locator('#' + id + '-settings button')).to_be_hidden()
            expect(page.locator('#add-' + id)).to_be_hidden()
        expect(page.locator('#source-dialog')).to_be_hidden()
        empty()
        states['grafana'] = 'error'
        states['aws'] = 'loading'
        expect(page.locator('#grafana-status')).to_have_text('Check access')
        expect(page.locator('#aws-status')).to_have_text('Loading…')
        shot('sources')
    else:
        expect(page.locator('#add-toggle')).to_be_visible()
        page.click('#add-toggle')
        shot('picker')
        open_add('agents')
        fill('agents')
        page.keyboard.press('Escape')
        empty()
        open_add('trello')
        fill('trello')
        page.click('#source-back')
        empty()
        open_add('grafana')
        page.fill('#source-url', configs['grafana']['url'])
        page.fill('#source-uid', 'prometheus')
        page.click('#source-save')
        expect(page.locator('#source-feedback')).to_contain_text('both')
        assert not posts
        page.click('#source-back')
        for id in ids:
            open_add(id)
            fill(id)
            shot(id + '-dialog')
            if id == 'agents':
                fail = True
                page.click('#source-save')
                expect(page.locator('#source-feedback')).to_contain_text('Could not save')
                expect(page.locator('#source-token')).to_have_value('')
                assert 'synthetic-response-must-not-appear' not in page.locator('body').inner_text()
                fill(id)
            page.click('#source-save')
            expect(page.locator('#source-dialog')).to_be_hidden()
            empty()
            expect(page.locator('#' + id + '-status')).to_have_text('Connected')
            expect(page.locator('#available-' + id)).to_be_hidden()
        expect(page.locator('#add-account')).to_be_hidden()
        shot('connected')
        page.locator('#aws-settings button').click()
        expect(page.locator('#source-title')).to_have_text('Disconnect AWS')
        page.click('#source-back')
        assert states['aws'] == 'connected'
        page.locator('#aws-settings button').click()
        page.click('#source-save')
        expect(page.locator('#available-aws')).to_be_visible()
        expect(page.locator('#aws-settings')).to_be_hidden()
        empty()
        # Hash navigation also destroys private multiline links.
        open_add('aws')
        page.fill('#source-profile', 'synthetic-close')
        page.evaluate("location.hash='widgets'")
        expect(page.locator('#source-dialog')).to_be_hidden()
        empty()

    if not legacy and not no_display:
        page.click('a[href="#widgets"]')
        for label, keys in [('AI Agents', 'EIJL'), ('Grafana', 'GQ'), ('Trello', 'UV'),
                            ('Azure', 'N'), ('AWS', 'O')]:
            if page.is_hidden('#widget-hidden-wrap'):
                page.click('#widget-add')
            group = page.locator('.library-category').filter(has=page.locator('ul[aria-label="' + label + ' widgets"]'))
            if not group.evaluate('d=>d.open'):
                group.locator('summary').click()
            for key in keys:
                group.locator('[data-key="' + key + '"] .tile-toggle').click()
                expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
                if key != keys[-1]:
                    page.click('#widget-add')
                    group.locator('summary').click()
        assert device['pages'] == 'rbEIJLGQUVNO'
        assert page.locator('#widget-order > li').last.get_attribute('data-key') == 's'
        shot('lineup')
        page.get_by_role('button', name='Remove Active agents', exact=True).click()
        expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
        assert 'E' not in device['pages']
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    browser = p.chromium.launch()
    run(browser)
    run(browser, phone=True)
    run(browser, no_display=True)
    run(browser, legacy=True)
    browser.close()
    print('Source dialogs, phone readback, no-display setup, legacy compatibility and v7 lineup passed')
