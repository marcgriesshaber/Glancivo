"""Synthetic source setup and v7/v8/v9 metric editor and lineup checks; never contacts a provider."""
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
                'uid': '', 'query': '', 'unit': ''},
    'trello': {'feed': 'https://calendar.invalid/one.ics\nhttps://calendar.invalid/two.ics'},
    'azure': {'subscription': '00000000-0000-4000-8000-000000000001', 'budget': '100'},
    'aws': {'profile': 'fixture', 'budget': '100'},
}


def run(browser, phone=False, no_display=False, legacy=False, v8=False, v9=False):
    device = dict(id='fixture', address='192.0.2.10', widgets=6 if legacy else 9 if v9 else 8 if v8 else 7,
                  pages='rb', online=True, pending=False, flags=65, brightness=75,
                  bindings='np0', count=1, index=1, github={'state': 'connected'})
    states = dict.fromkeys(ids, 'connected' if phone else 'off')
    configurations = {
        id: dict.fromkeys(configs[id], '') if no_display and id in ('azure', 'aws') else configs[id]
        for id in ids
    }
    if no_display:
        configurations['grafana'] = {**configs['grafana'], 'uid': '', 'query': '', 'unit': ''}
    page = browser.new_page(viewport={'width': 390 if phone else 1280, 'height': 844 if phone else 960})
    errors, posts = [], []
    metrics = {key: dict(name=f'Metric {i}') for i,key in enumerate('QXYZ',1)} if phone else {}
    fail_list = False
    fail = False
    page.on('pageerror', lambda e: errors.append(str(e)))

    def route(r):
        nonlocal fail, fail_list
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
                data['grafanaMetrics'] = metrics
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
            if 'action' in payload:
                assert payload['id'] == 'grafana'
                action = payload['action']
                if action == 'list':
                    assert payload == {'id': 'grafana', 'action': 'list'}
                    if fail_list:
                        fail_list = False
                        return r.fulfill(status=503, json={'error': 'synthetic-response-must-not-appear'})
                    return r.fulfill(json={'datasources': [{'uid': 'prometheus', 'name': 'Production Prometheus'}]})
                if action == 'catalog':
                    assert payload == {'id': 'grafana', 'action': 'catalog', 'metric': {'uid': 'prometheus'}}
                    return r.fulfill(json={'metrics': ['up', 'node_memory_MemAvailable_bytes', 'http_requests_total', 'custom_queue_depth']})
                assert payload['key'] in 'QXYZefjkquwy0123456789'
                if action == 'clear':
                    assert set(payload) == {'id', 'action', 'key'}
                    metrics.pop(payload['key'], None)
                    return r.fulfill(status=204)
                assert action in ('preview', 'save')
                assert set(payload) == {'id', 'action', 'key', 'metric'}
                assert set(payload['metric']) == {'uid', 'name', 'query', 'unit'}
                if action == 'save':
                    metrics[payload['key']] = payload['metric']
                return r.fulfill(json={'value': '42.5'})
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
        expect(page.locator('#source-title .source-'+id)).to_be_visible()

    def fill(id):
        if id == 'grafana':
            page.locator('#source-fields details summary').click()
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
            for button in page.locator('#' + id + '-settings button').all():
                expect(button).to_be_hidden()
            expect(page.locator('#add-' + id)).to_be_hidden()
        expect(page.locator('#source-dialog')).to_be_hidden()
        expect(page.locator('#grafana-metrics')).to_be_hidden()
        expect(page.locator('#metric-dialog')).to_be_hidden()
        empty()
        states['grafana'] = 'error'
        states['aws'] = 'loading'
        expect(page.locator('#grafana-status')).to_have_text('Check access')
        expect(page.locator('#aws-status')).to_have_text('Loading…')
        shot('sources')
    else:
        expect(page.locator('#add-toggle')).to_be_visible()
        for provider in ids:
            expect(page.locator('#available-'+provider)).to_be_visible()
        page.click('#add-toggle')
        for col, provider in enumerate(('agents','grafana','trello','azure','aws'),13):
            mark = page.locator('#add-'+provider+' .source-logo')
            expect(mark).to_be_visible()
            pos = mark.evaluate('n=>getComputedStyle(n).backgroundPositionX')
            assert abs(float(pos.rstrip('%')) - col*100/27) < .001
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
        expect(page.locator('#source-uid')).to_be_hidden()
        page.locator('#source-fields details summary').click()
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
        if not no_display:
            page.click('a[href="#widgets"]')
            page.click('#widget-add')
            group = page.locator('.library-category').filter(has=page.locator('ul[aria-label="Grafana widgets"]'))
            group.locator('summary').click()
            expect(group.locator('.metric-add')).to_have_count(1)
            group.get_by_role('button', name='Add Grafana Metric', exact=True).click()
            expect(page.locator('#metric-query')).to_have_value('')
            page.locator('.metric-option', has_text='Available targets').click()
            fail = True
            page.click('#metric-save')
            expect(page.locator('#metric-feedback')).to_contain_text('Could not save')
            assert device['pages'] == 'rb'
            page.click('#metric-save')
            expect(page.locator('#metric-feedback')).to_contain_text('Metric saved')
            expect(page.locator('#widget-order [data-key="Q"]')).to_have_count(1)
            expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
            assert device['pages'] == 'rbQ'
            page.click('#metric-back')
            page.get_by_role('button', name='Remove Available targets', exact=True).click()
            expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
            metrics.clear()
            page.reload()
            page.click('a[href="#account"]')
        # Account uses one add control and only creates cards after configuration.
        expect(page.locator('#grafana-metrics > .metric-add')).to_have_count(1)
        expect(page.locator('#grafana-metrics [data-metric]')).to_have_count(0)
        # Preserve discovery, failures and legacy configuration coverage for QXYZ.
        for index, key in enumerate('QXYZ', 1):
            page.locator('#grafana-metrics > .metric-add').click()
            expect(page.locator('#metric-dialog')).to_be_visible()
            expect(page.locator('#metric-datasource option')).to_have_count(2)
            expect(page.locator('#metric-datasource')).to_have_value('prometheus')
            expect(page.locator('#metric-query')).to_be_hidden()
            expect(page.locator('.metric-option')).to_have_count(5)
            expect(page.locator('#metric-filters button',has_text='CPU')).to_have_count(0)
            page.locator('#metric-filters button',has_text='Memory').click()
            expect(page.locator('.metric-option')).to_have_count(1)
            page.fill('#metric-search','queue')
            expect(page.locator('#metric-count')).to_contain_text('No matches')
            page.get_by_role('button',name='Clear filters').click()
            page.fill('#metric-search','depth Queue')
            expect(page.locator('.metric-option')).to_have_count(1)
            page.press('#metric-search','Enter')
            expect(page.locator('#metric-query')).to_have_value('avg(custom_queue_depth)')
            expect(page.locator('#metric-value')).to_have_text('42.5')
            page.fill('#metric-search','')
            expect(page.locator('#metric-query')).to_have_value('avg(custom_queue_depth)')
            page.locator('.metric-option',has_text='Available targets').click()
            expect(page.locator('#metric-value')).to_have_text('42.5')
            expect(page.locator('#metric-query')).to_have_value('sum(up)')
            expect(page.locator('#metric-name')).to_have_value('Available targets')
            if key == 'X' and not no_display:
                page.locator('#metric-dialog').screenshot(path=out / 'grafana-editor.png')
            if key != 'Q':
                page.locator('#metric-advanced summary').click()
                page.fill('#metric-name', f'Cluster {index}')
            if key == 'X':
                fail = True
                page.click('#metric-preview')
                expect(page.locator('#metric-feedback')).to_contain_text('Could not preview')
                expect(page.locator('#metric-query')).to_have_value('sum(up)')
            page.click('#metric-preview')
            expect(page.locator('#metric-value')).to_have_text('42.5')
            assert key not in metrics
            if key == 'Q':
                fail = True
                page.click('#metric-save')
                expect(page.locator('#metric-feedback')).to_contain_text('Could not save')
                expect(page.locator('#metric-name')).to_have_value('Available targets')
                assert 'synthetic-response-must-not-appear' not in page.locator('body').inner_text()
            if key != 'Q':
                page.fill('#metric-query', f'sum(up) + {index}')
                page.fill('#metric-unit', f'unit{index}')
            page.click('#metric-save')
            expect(page.locator('#metric-feedback')).to_have_text('Metric saved.')
            assert metrics[key] == dict(uid='prometheus', name='Available targets' if key == 'Q' else f'Cluster {index}', query='sum(up)' if key == 'Q' else f'sum(up) + {index}', unit='nodes' if key == 'Q' else f'unit{index}')
            shot('metric-'+key)
            page.click('#metric-back')
        page.reload()
        expect(page.locator('[data-metric="Q"] strong')).to_have_text('Available targets')
        fail_list = True
        page.locator('[data-metric="Z"] button').click()
        expect(page.locator('#metric-feedback')).to_contain_text('Enter a UID manually')
        page.fill('#metric-uid', 'manual-uid')
        page.click('#metric-preview')
        expect(page.locator('#metric-value')).to_have_text('42.5')
        assert posts[-1]['metric']['uid'] == 'manual-uid'
        fail = True
        page.click('#metric-clear')
        expect(page.locator('#metric-feedback')).to_contain_text('Could not clear')
        assert 'Z' in metrics
        page.click('#metric-clear')
        expect(page.locator('#metric-feedback')).to_have_text('Metric cleared.')
        assert 'Z' not in metrics
        page.click('#metric-back')
        expect(page.locator('[data-metric="Z"]')).to_have_count(0)
        page.locator('[data-metric="Y"] button').click()
        expect(page.locator('#metric-query')).to_have_value('sum(up) + 3')
        page.locator('#metric-advanced summary').click()
        page.fill('#metric-query', 'max(up) + 1')
        page.click('#metric-save')
        expect(page.locator('#metric-feedback')).to_have_text('Metric saved.')
        page.fill('#metric-name', 'Unsaved')
        page.keyboard.press('Escape')
        page.locator('[data-metric="Y"] button').click()
        expect(page.locator('#metric-name')).to_have_value('Cluster 3')
        expect(page.locator('#metric-query')).to_have_value('max(up) + 1')
        page.click('#metric-back')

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

    if v9:
        # Repeat the very same add tile ten times, including numeric instance keys.
        metrics.clear()
        device['pages'] = 'rb'
        states['grafana'] = 'connected'
        page.goto('http://meter.invalid/settings#widgets')
        page.reload()
        added = 'QXYZefjkqu'
        for index, key in enumerate(added):
            page.click('#widget-add')
            group = page.locator('.library-category').filter(has=page.locator('ul[aria-label="Grafana widgets"]'))
            group.locator('summary').click()
            expect(group.locator('.metric-add')).to_have_count(1)
            group.get_by_role('button', name='Add Grafana Metric', exact=True).click()
            expect(page.locator('#metric-name')).to_have_value('')
            expect(page.locator('#metric-query')).to_have_value('')
            page.locator('.metric-option', has_text='Available targets').click()
            page.locator('#metric-advanced summary').click()
            page.fill('#metric-name', f'Independent {index}')
            page.fill('#metric-query', f'sum(up) + {index}')
            page.click('#metric-save')
            expect(page.locator('#metric-feedback')).to_have_text('Metric saved.')
            expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
            page.click('#metric-back')
            assert device['pages'] == 'rb' + added[:index+1]
        original = {key: dict(value) for key, value in metrics.items()}
        page.locator('#widget-order [data-key="e"] .metric-configure').click()
        page.locator('#metric-advanced summary').click()
        page.fill('#metric-query', 'max(up) + 99')
        page.click('#metric-save')
        expect(page.locator('#metric-feedback')).to_have_text('Metric saved.')
        page.click('#metric-back')
        assert metrics['e']['query'] == 'max(up) + 99'
        assert all(metrics[key] == value for key, value in original.items() if key != 'e')
        page.get_by_role('button', name='Remove Independent 4', exact=True).click()
        expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
        assert 'e' in metrics and 'e' not in device['pages']
        page.click('#widget-add')
        group.locator('summary').click()
        expect(group.locator('select')).to_have_value('')
        group.locator('select').select_option('e')
        group.get_by_role('button', name='Add Grafana Metric', exact=True).click()
        expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
        # All remaining keys, including digits, use the same keyed APIs and preview.
        for key in 'wy0123456789':
            metrics[key] = dict(uid='prometheus', name='Numeric '+key, query='sum(up)', unit='nodes')
        device['pages'] += '0123456789'
        page.reload()
        expect(page.locator('#widget-order [data-key="0"] .tile-title')).to_have_text('Numeric 0')
        page.locator('#widget-order [data-key="0"] .metric-configure').click()
        page.click('#metric-preview')
        expect(page.locator('#metric-value')).to_have_text('42.5')
        assert posts[-1]['key'] == '0'
        page.click('#metric-save')
        expect(page.locator('#metric-feedback')).to_have_text('Metric saved.')
        page.click('#metric-back')
        page.get_by_role('button', name='Remove Numeric 0', exact=True).click()
        expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
        assert '0' not in device['pages'] and '0' in metrics
        page.click('#widget-add')
        group.locator('summary').click()
        group.locator('select').select_option('0')
        group.get_by_role('button', name='Add Grafana Metric', exact=True).click()
        expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
        assert device['pages'].endswith('0')
        for _ in range(len(device['pages'])):
            if page.locator('#preview-frame').get_attribute('data-key') == '0':
                break
            page.click('#preview-next')
        expect(page.locator('#preview-name')).to_have_text('Numeric 0')
        expect(page.locator('#preview-frame')).to_have_attribute('data-metric-tile', 'true')
        shot('v9-ten-metrics')
        assert not errors, errors
        page.close()
        return

    if not legacy and not no_display:
        page.click('a[href="#widgets"]')
        # Disconnection blocks new external adds, but never removal/reordering.
        for provider in ids:
            states[provider] = 'off'
        page.reload()
        page.click('#widget-add')
        page.locator('.library-category').filter(has=page.locator('ul[aria-label="AI Agents widgets"]')).locator('summary').click()
        expect(page.locator('#widget-hidden [data-key="E"] .tile-toggle')).to_be_disabled()
        expect(page.locator('.source-connect-help a').first).to_have_attribute('href', '#account')
        for provider in ids:
            states[provider] = 'connected'
        if not phone:
            metrics['Z'] = dict(uid='prometheus', name='Cluster 4', query='max(up)', unit='targets')
        page.reload()
        for label, keys in [('AI Agents', 'EIJL'), ('Grafana', 'GQXYZ' if v8 else 'GQ'), ('Trello', 'UV'),
                            ('Azure', 'N'), ('AWS', 'O')]:
            if page.is_hidden('#widget-hidden-wrap'):
                page.click('#widget-add')
            group = page.locator('.library-category').filter(has=page.locator('ul[aria-label="' + label + ' widgets"]'))
            expect(group.locator('summary .source-logo')).to_be_visible()
            if not group.evaluate('d=>d.open'):
                group.locator('summary').click()
            for key in keys:
                if key in 'QXYZ':
                    expect(group.locator('.metric-add')).to_have_count(1)
                    group.locator('select[aria-label="Saved Grafana metric"]').select_option(key)
                    group.get_by_role('button', name='Add Grafana Metric', exact=True).click()
                else:
                    group.locator('[data-key="' + key + '"] .tile-toggle').click()
                expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
                if key != keys[-1]:
                    page.click('#widget-add')
                    group.locator('summary').click()
        assert device['pages'] == ('rbEIJLGQXYZUVNO' if v8 else 'rbEIJLGQUVNO')
        expect(page.locator('#widget-order .tile-kicker .source-logo')).to_have_count(13 if v8 else 10)
        for col,keys in enumerate(['E','I','J','L','G','QXYZ' if v8 else 'Q','U','V','NO'],18):
            for key in keys:
                title=page.locator(f'#widget-order [data-key="{key}"] .tile-title')
                mask=title.evaluate('n=>{const s=getComputedStyle(n,"::before");return [s.maskImage,s.maskPosition.split(" ")[0]]}')
                assert 'tiles.webp' in mask[0] and abs(float(mask[1].rstrip('%'))-col*100/27)<.001, (key,mask)
        assert page.locator('#widget-order > li').last.get_attribute('data-key') == 's'
        if not phone:
            keys = 'QXYZ' if v8 else 'Q'
            for key in keys:
                tile = page.locator(f'#widget-order [data-key="{key}"]')
                expect(tile.locator('.tile-title')).to_have_text(metrics.get(key, {}).get('name', 'Metric 4'))
                assert tile.locator('button button').count() == 0
                tile.get_by_role('button', name='Configure', exact=False).click()
                expect(page.locator('#metric-title')).to_contain_text(metrics.get(key, {}).get('name', 'Metric 4'))
                page.click('#metric-back')
                preview = tile.locator('.tile-preview')
                for theme, row in [('dark', 200/3), ('light', 100)]:
                    page.locator('body').evaluate('(n,t)=>n.dataset.theme=t', theme)
                    col = 8 if key == 'Q' else 13 + 'XYZ'.index(key) + (3 if theme == 'light' else 0)
                    position = preview.evaluate('n=>getComputedStyle(n).backgroundPositionX')
                    assert abs(float(position.rstrip('%')) - col*100/27) < .001
                    actual = preview.evaluate('n=>getComputedStyle(n).backgroundPositionY')
                    assert abs(float(actual.rstrip('%')) - (row if key == 'Q' else 200/3)) < .001
        else:
            assert page.locator('.metric-configure').count() == 0
        if not v8:
            assert page.locator('.widget-tile[data-key="X"],.widget-tile[data-key="Y"],.widget-tile[data-key="Z"]').count() == 0
        shot('lineup')
        states['grafana'] = 'off'
        page.get_by_role('button', name='Remove '+('Metric 1' if phone else 'Available targets'), exact=True).click()
        expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
        page.click('#widget-add')
        grafana = page.locator('.library-category').filter(has=page.locator('ul[aria-label="Grafana widgets"]'))
        grafana.locator('summary').click()
        grafana.locator('select').select_option('Q')
        expect(grafana.get_by_role('button', name='Add Grafana Metric', exact=True)).to_be_disabled()
        states['grafana'] = 'connected'
        expect(grafana.locator('.metric-add button').first).to_be_enabled(timeout=10000)
        # Polling can rebuild and close the library when connection status changes.
        if page.is_hidden('#widget-hidden-wrap'):
            page.click('#widget-add')
        if not grafana.evaluate('n=>n.open'):
            grafana.locator('summary').click()
        grafana.locator('select').select_option('Q')
        grafana.get_by_role('button', name='Add Grafana Metric', exact=True).click()
        expect(page.locator('#widgets-state')).to_contain_text('Layout saved')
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
    run(browser, v9=True)
    run(browser, v8=True)
    run(browser, phone=True, v8=True)
    browser.close()
    print('Source dialogs, phone readback, no-display setup, legacy compatibility and v7/v8/v9 metric editor and lineup passed')
