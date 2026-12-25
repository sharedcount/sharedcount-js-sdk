const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const axios = require('axios');
const { stub, key, assertKeyHidden } = require('../test-support/http');
const manifest = require('./fixtures/v1/manifest.json');

const directory = join(__dirname, 'fixtures', 'v1');
const methods = {
    lookup: (client, query) => client.get(query.url),
    quota: client => client.quota(),
    usage: client => client.usage(),
    domain_whitelist: client => client.getWhiteListedDomains(),
    status: client => client.status(),
    bulk_submit: (client, query, lines) => client.bulkPost(lines),
    bulk_poll: (client, query) => client.bulkGet(query.bulk_id),
};

test('v1 manifest covers all endpoints and every body exactly once', () => {
    assert.equal(manifest.corpus, 'sharedcount-api-fixtures');
    assert.equal(manifest.version, 1);
    assert.equal(manifest.revision, 2);
    assert.equal(manifest.api_version, 'v1.0');
    assert.deepEqual(manifest.served_providers, ['Facebook', 'Pinterest']);
    const { cases } = manifest;
    assert.equal(cases.length, 22);
    assert.equal(new Set(cases.map(item => item.id)).size, cases.length);
    assert.deepEqual(new Set(cases.map(item => item.endpoint)), new Set(Object.keys(methods)));
    assert.deepEqual(['manifest.json', ...cases.map(item => item.file)].sort(), readdirSync(directory).sort());

    for (const id of ['usage', 'domain_whitelist', 'bulk_submit_invalid_urls', 'error_expired_bulk_id']) {
        const fixture = cases.find(item => item.id === id);
        assert.equal(fixture?.status, id === 'error_expired_bulk_id' ? 410 : 200, id);
    }

    for (const { id, file, method, endpoint, path, status } of cases) {
        assert.match(id, /^[a-z_]+$/);
        assert.equal(file, id + (['empty_body', 'malformed_json'].includes(id) ? '.txt' : '.json'));
        assert.equal(method, endpoint === 'bulk_submit' ? 'POST' : 'GET');
        assert.ok(path.startsWith('/v1.0/'));
        assert.ok(Number.isInteger(status) && status >= 200 && status < 600);
    }
    const primary = require('./fixtures/v1/lookup_facebook_pinterest.json');
    assert.deepEqual(Object.keys(primary).sort(), manifest.served_providers);
    assert.equal(require('./fixtures/v1/lookup_legacy_reddit_field.json').Reddit, 0);
});

for (const { id, endpoint, method, path, request = {}, status, file } of manifest.cases) {
    test(`v1 fixture: ${id}`, async t => {
        const body = readFileSync(join(directory, file), 'utf8');
        const { client, requests } = await stub(t, res => {
            res.statusCode = status;
            res.end(body);
        });

        // Some error and parsing cases specify only a response. Exercise the
        // corresponding method with a sample URL, a batch or an empty ID.
        const query = request.query ?? {};
        if (!request.query && endpoint === 'lookup') query.url = 'https://example.org/';
        if (!request.query && endpoint === 'bulk_poll') query.bulk_id = '';
        const lines = request.body_lines ?? ['https://example.org/a', 'https://example.org/b'];
        const expected = file.endsWith('.json') ? JSON.parse(body) : body;
        const result = methods[endpoint](client, query, lines);
        if (status >= 200 && status < 300) {
            const response = await result;
            assert.equal(response.status, status);
            assert.equal(response.config.method, method.toLowerCase());
            assert.equal(response.headers['content-type'], 'application/json');
            assert.ok(response.request);
            // Axios silently falls back to the original text on a JSON parse error.
            if (id === 'malformed_json') assert.throws(() => JSON.parse(body), SyntaxError);
            assert.deepEqual(response.data, expected);
            if (id === 'usage') {
                assert.strictEqual(response.data['2026-12-24'].allow_overages, 0);
                assert.strictEqual(response.data['2026-12-25'].allow_overages, null);
            } else if (id === 'domain_whitelist') {
                assert.deepEqual(response.data.domains, ['example.org', 'blog.example.org']);
                assert.strictEqual(response.data.whitelist_domains_enabled, true);
            } else if (id === 'bulk_submit_invalid_urls') {
                assert.equal(response.data.error['Failed urls'], 'not a url, ');
            }
        } else {
            await assert.rejects(result, error => {
                assert.ok(error instanceof axios.AxiosError);
                assert.equal(error.response.status, status);
                assert.deepEqual(error.response.data, expected);
                if (id === 'error_expired_bulk_id') {
                    assert.equal(error.status, 410);
                    assert.deepEqual(error.response.data, {
                        Type: 'expired_bulk_id',
                        Error: 'Expired bulk ID.',
                    });
                }
                assertKeyHidden(error);
                return true;
            });
        }

        assert.equal(requests.length, 1);
        const [sent] = requests;
        assert.equal(sent.method, method);
        assert.equal(sent.path, path);
        const params = endpoint === 'status' ? {} : { apikey: key, ...query };
        // The stub parses the outer query once, preserving duplicates and nested escapes.
        assert.deepEqual(sent.query.slice().sort(), Object.entries(params).sort());
        assert.equal(sent.body, method === 'POST' ? lines.join('\n') : '');
        if (method === 'POST') assert.equal(sent.contentType, request.content_type ?? 'text/plain');
    });
}
