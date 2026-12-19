const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { duplexPair } = require('node:stream');
const { test } = require('node:test');
const { inspect } = require('node:util');
const axios = require('axios');
const SharedCountApi = require('..');

const key = 'fixture :$,(!)~&+=?/#%2F雪';
const lookup = 'https://example.com/search?q=a+b&next=x=y#results';

// Keep all HTTP traffic in this test process on loopback, including on proxy setups.
axios.defaults.proxy = false;
axios.interceptors.request.use(config => {
    const target = new URL(config.url);
    assert.equal(target.protocol, 'http:');
    assert.equal(target.hostname, '127.0.0.1');
    config.maxRedirects = 0;
    return config;
});

async function listen(t, server) {
    try {
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        return server.address().port;
    } catch (error) {
        // In restricted Node 22+ sandboxes, feed the same HTTP server in memory.
        if (error.code !== 'EPERM' || !duplexPair) throw error;
        const agent = new http.Agent();
        agent.createConnection = () => {
            const [client, peer] = duplexPair();
            client.setTimeout = () => client;
            client.on('close', () => peer.destroy());
            peer.on('close', () => client.destroy());
            server.emit('connection', peer);
            return client;
        };
        axios.defaults.httpAgent = agent;
        t.after(() => {
            delete axios.defaults.httpAgent;
            agent.destroy();
        });
        return 80;
    }
}

async function stub(t, reply = res => res.end('{"ok":true}'), options) {
    const requests = [];
    const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const url = new URL(req.url, 'http://127.0.0.1');
        requests.push({
            method: req.method,
            path: url.pathname,
            query: [...url.searchParams],
            body: Buffer.concat(chunks).toString(),
            contentType: req.headers['content-type'],
        });
        res.setHeader('Content-Type', 'application/json');
        reply(res, requests.length);
    });
    const port = await listen(t, server);
    t.after(() => {
        server.close();
        server.closeAllConnections();
    });

    const client = new SharedCountApi(key, 'api', options);
    client.url = `http://127.0.0.1:${port}/v1.0`;
    return { client, requests };
}

function assertRequest(request, method, path, params, body = '') {
    assert.equal(request.method, method);
    assert.equal(request.path, '/v1.0' + path);
    assert.deepEqual(request.query.slice().sort(), Object.entries(params).sort());
    assert.equal(request.body, body);
}

const keyForms = [
    key,
    encodeURIComponent(key),
    axios.getUri({ url: '/', params: { apikey: key } }).split('apikey=')[1],
    new URLSearchParams({ apikey: key }).toString().slice('apikey='.length),
];

function assertKeyHidden(error, forms = keyForms) {
    for (const [format, output] of [
        ['message', error.message],
        ['stack', error.stack],
        ['JSON.stringify', JSON.stringify(error)],
        ['util.inspect', inspect(error, { depth: null })],
        ['toJSON', axios.isAxiosError(error) ? JSON.stringify(error.toJSON()) : ''],
    ]) {
        for (const value of forms) {
            assert.ok(!output.includes(value), `${format} exposed the API key`);
        }
    }
}

test('CommonJS export and legacy constructor select HTTPS API hosts', () => {
    assert.equal(SharedCountApi.name, 'SharedCountApi');
    assert.equal(SharedCountApi, require('../lib/api'));
    const client = new SharedCountApi(key);
    assert.equal(client.url, 'https://api.sharedcount.com/v1.0');
    assert.equal(client.apiToken, key);
    assert.equal(new SharedCountApi(key, 'custom-1').url, 'https://custom-1.sharedcount.com/v1.0');
});

test('a subdomain cannot override the host with URL syntax', () => {
    for (const value of ['bad.example/path', 'bad.example?', 'bad.example#', 'api@bad', 'bad\\path']) {
        assert.throws(() => new SharedCountApi(key, value), /subdomain/);
    }
});

for (const [method, path] of [
    ['quota', '/quota'],
    ['usage', '/usage'],
    ['getWhiteListedDomains', '/domain_whitelist'],
    ['status', '/status'],
]) {
    test(`${method} returns the full Axios response`, async t => {
        const { client, requests } = await stub(t);
        const response = await client[method]();
        assert.equal(requests.length, 1);
        assertRequest(requests[0], 'GET', path, method === 'status' ? {} : { apikey: key });
        assert.equal(response.status, 200);
        assert.deepEqual(response.data, { ok: true });
        assert.equal(response.headers['content-type'], 'application/json');
        assert.equal(response.config.timeout, 30000);
        assert.ok(response.request);
    });
}

test('SDK methods keep their HTTP verbs when Axios defaults to POST', async t => {
    const { client, requests } = await stub(t);
    const previous = axios.defaults.method;
    t.after(() => {
        if (previous === undefined) delete axios.defaults.method;
        else axios.defaults.method = previous;
    });
    axios.defaults.method = 'post';

    await client.quota();
    await client.usage();
    await client.get(lookup);
    await client.getWhiteListedDomains();
    await client.status();
    await client.bulkGet(123);
    await client.bulkPost([lookup]);
    assert.deepEqual(requests.map(req => req.method),
        ['GET', 'GET', 'GET', 'GET', 'GET', 'GET', 'POST']);
});

test('get preserves each URL exactly after one query parse', async t => {
    const { client, requests } = await stub(t);
    const urls = [
        lookup,
        'https://example.org/a b/€?q=雪☃&lang=عربي#é',
        'https://例え.テスト/🚀?url=https://example.com/?x=1&apikey=extra',
        'https://example.com/%2F%23%25?a=%2B+%20%26&b=%3D#%3F',
        'https://example.org/100%?x[]=+&flag&x=two words',
        new String(lookup),
    ];
    for (const url of urls) {
        const res = await client.get(url);
        assert.equal(res.status, 200);
        assert.deepEqual(res.data, { ok: true });
        assert.equal(res.config.timeout, 30000);
        assertRequest(requests.at(-1), 'GET', '/', { apikey: key, url: String(url) });
    }
    assert.equal(requests.length, urls.length);
});

test('invalid lookup and bulk inputs reject asynchronously without a request', async t => {
    const { client, requests } = await stub(t);
    for (const value of [undefined, null, '', new String(''), false, true, 0, 42, {}, [lookup]]) {
        await assert.rejects(client.get(value), { message: 'Url must be a string' });
    }
    for (const value of [undefined, null, lookup, {}]) {
        await assert.rejects(client.bulkPost(value), { message: 'Array must be provided' });
    }
    assert.equal(requests.length, 0);
});

test('bulkPost sends plain text and bulkGet polls with the returned ID exactly once', async t => {
    const bulkId = 'batch +&=?/#%2F雪';
    const urls = [lookup, 'https://example.org/雪?q=%2B#two words'];
    const { client, requests } = await stub(t, (res, count) => {
        res.statusCode = count === 1 ? 202 : 200;
        res.end(JSON.stringify(count === 1 ? { bulk_id: bulkId } : { complete: true }));
    }, { timeout: 5000 });

    const submission = await client.bulkPost(urls);
    assert.equal(submission.status, 202);
    assert.equal(submission.data.bulk_id, bulkId);
    assert.equal(submission.config.timeout, 5000);
    assertRequest(requests[0], 'POST', '/bulk', { apikey: key }, urls.join('\n'));
    assert.equal(requests[0].contentType, 'text/plain');

    const poll = await client.bulkGet(submission.data.bulk_id);
    assert.equal(poll.status, 200);
    assert.deepEqual(poll.data, { complete: true });
    assert.equal(poll.config.timeout, 5000);
    assertRequest(requests[1], 'GET', '/bulk', { apikey: key, bulk_id: bulkId });
    assert.equal(requests.length, 2);
});

test('numeric bulk IDs and empty bulk arrays retain the legacy wire format', async t => {
    const { client, requests } = await stub(t);
    await client.bulkGet(123);
    await client.bulkPost([]);
    assertRequest(requests[0], 'GET', '/bulk', { apikey: key, bulk_id: '123' });
    assertRequest(requests[1], 'POST', '/bulk', { apikey: key });
});

test('2xx API error payloads remain available in response.data', async t => {
    const { client } = await stub(t, res => res.end('{"Error":"quota exceeded"}'));
    assert.deepEqual((await client.quota()).data, { Error: 'quota exceeded' });
});

test('non-2xx responses reject with Axios errors and the original response data', async t => {
    const { client, requests } = await stub(t, (res, count) => {
        res.statusCode = count === 1 ? 401 : 503;
        res.end(count === 1 ? '{"Error":"unauthorized"}' : 'Service unavailable');
    });
    function checkError(status, data) {
        return error => {
            assert.ok(axios.isAxiosError(error));
            assert.equal(error.message, `Request failed with status code ${status}`);
            assert.equal(error.code, status === 401 ? 'ERR_BAD_REQUEST' : 'ERR_BAD_RESPONSE');
            assert.equal(error.status, status);
            assert.equal(error.response.status, status);
            assert.deepEqual(error.response.data, data);
            assertKeyHidden(error);
            return true;
        };
    }
    await assert.rejects(client.get(lookup), checkError(401, { Error: 'unauthorized' }));
    await assert.rejects(client.bulkPost([lookup]), checkError(503, 'Service unavailable'));
    assert.equal(requests.length, 2);
});

test('HTTP errors hide the key when an interceptor moves params into the URL', async t => {
    const { client } = await stub(t, res => {
        res.statusCode = 401;
        res.end();
    });
    const id = axios.interceptors.request.use(config => {
        config.url = axios.getUri(config);
        delete config.params;
        return config;
    });
    t.after(() => axios.interceptors.request.eject(id));

    await assert.rejects(client.quota(), error => {
        assert.equal(error.response.status, 401);
        assert.equal(error.config.url, client.url + '/quota');
        assertKeyHidden(error);
        return true;
    });
});

test('response interceptor diagnostics hide raw and encoded credentials', async t => {
    const { client } = await stub(t);
    const id = axios.interceptors.response.use(response => {
        const url = axios.getUri(response.config);
        response.data.diagnostic = { url, parent: response.data };
        client.apiToken = 'rotated';
        throw new axios.AxiosError(`Rejected ${url} (${keyForms.join(' | ')})`,
            'ERR_BAD_RESPONSE', response.config, response.request, response);
    });
    t.after(() => axios.interceptors.response.eject(id));

    await assert.rejects(client.bulkGet('batch-' + key), error => {
        assert.ok(axios.isAxiosError(error));
        assert.equal(error.code, 'ERR_BAD_RESPONSE');
        assert.equal(error.status, 200);
        assertKeyHidden(error);
        assert.equal(error.config.params.bulk_id, 'batch-[REDACTED]');
        assert.ok(error.message.includes('/bulk?apikey=[REDACTED]&bulk_id=batch-[REDACTED]'));
        assert.ok(error.stack.includes(error.message));
        assert.equal(error.response.data.diagnostic.parent, error.response.data);
        return true;
    });
});

test('plain interceptor errors keep their code and hide the request URL credential', async t => {
    const { client } = await stub(t);
    const id = axios.interceptors.response.use(response => {
        const error = new Error(`Rejected ${axios.getUri(response.config)}`);
        error.code = 'REJECTED';
        throw error;
    });
    t.after(() => axios.interceptors.response.eject(id));

    await assert.rejects(client.quota(), error => {
        assert.equal(axios.isAxiosError(error), false);
        assert.equal(error.code, 'REJECTED');
        assert.equal(error.message, `Rejected ${client.url}/quota?apikey=[REDACTED]`);
        assertKeyHidden(error);
        return true;
    });
});

test('a rejected Axios response keeps HTTP details without live request internals', async t => {
    const { client } = await stub(t, res => {
        res.statusCode = 401;
        res.setHeader('X-Request-Path', res.req.url);
        res.end(JSON.stringify({ reason: 'unauthorized', values: keyForms }));
    });
    const id = axios.interceptors.response.use(undefined, error => Promise.reject(error.response));
    t.after(() => axios.interceptors.response.eject(id));

    await assert.rejects(client.get(lookup), error => {
        assert.ok(error instanceof Error);
        assertKeyHidden(error);
        assert.equal(error.status, 401);
        assert.equal(error.response.status, 401);
        assert.deepEqual(error.response.data, {
            reason: 'unauthorized', values: keyForms.map(() => '[REDACTED]'),
        });
        assert.deepEqual(error.response.config.params, { url: lookup });
        assert.deepEqual(error.response.request, { method: 'GET', path: '/v1.0/' });
        return true;
    });
});

test('plain object rejections redact names and nested values without copying serialization hooks', async t => {
    const { client } = await stub(t);
    const reason = {
        message: 'Denied ' + keyForms[1],
        details: [{ [key]: keyForms }],
        toJSON: () => key,
        [inspect.custom]: () => key,
    };
    reason.self = reason;
    const id = axios.interceptors.response.use(() => Promise.reject(reason));
    t.after(() => axios.interceptors.response.eject(id));

    await assert.rejects(client.usage(), error => {
        assert.ok(error instanceof Error);
        assertKeyHidden(error);
        assert.equal(error.message, 'Denied [REDACTED]');
        assert.deepEqual(error.rejection.details, [{ '[REDACTED]': keyForms.map(() => '[REDACTED]') }]);
        return true;
    });
});

test('string rejections use the redacted string as the error message and leave status unchanged', async t => {
    const { client } = await stub(t);
    const lowercase = encodeURIComponent(key).replace(/%[\dA-F]{2}/g, escape => escape.toLowerCase());
    const forms = [...keyForms, lowercase];
    const reason = 'Rejected ' + forms.join(' | ');
    const id = axios.interceptors.response.use(() => Promise.reject(reason));
    t.after(() => axios.interceptors.response.eject(id));

    await assert.rejects(client.quota(), error => {
        assert.ok(error instanceof Error);
        assertKeyHidden(error, forms);
        assert.equal(error.message, 'Rejected ' + forms.map(() => '[REDACTED]').join(' | '));
        assert.equal(error.rejection, error.message);
        return true;
    });
    await assert.rejects(client.status(), value => value === reason);
});

test('a getter that throws during sanitization cannot expose the original credential', async t => {
    const { client } = await stub(t);
    const id = axios.interceptors.response.use(() => Promise.reject({
        get details() { throw new Error(key); },
    }));
    t.after(() => axios.interceptors.response.eject(id));

    await assert.rejects(client.usage(), error => {
        assertKeyHidden(error);
        assert.equal(error.message, 'SharedCount request failed');
        return true;
    });
});

test('array and primitive rejections produce safe, serializable errors', async t => {
    const { client } = await stub(t);
    const reasons = [keyForms, null, undefined, false, 0, 42n, Symbol(key)];
    const id = axios.interceptors.response.use(() => Promise.reject(reasons.shift()));
    t.after(() => axios.interceptors.response.eject(id));

    while (reasons.length) {
        await assert.rejects(client.quota(), error => {
            assert.ok(error instanceof Error);
            assertKeyHidden(error);
            return true;
        });
    }
});

test('responses nested in rejected arrays omit the original config and request', async t => {
    const { client } = await stub(t);
    const id = axios.interceptors.response.use(response => Promise.reject([response]));
    t.after(() => axios.interceptors.response.eject(id));

    await assert.rejects(client.quota(), error => {
        assertKeyHidden(error);
        const [response] = error.rejection;
        assert.equal(response.status, 200);
        assert.deepEqual(response.data, { ok: true });
        assert.ok(!('config' in response || 'request' in response));
        return true;
    });
});

test('HTTP errors hide the exact query value sent by a custom serializer', async t => {
    const { client } = await stub(t, res => {
        res.statusCode = 400;
        res.end(res.req.url);
    });
    const id = axios.interceptors.request.use(config => {
        config.paramsSerializer = {
            encode: value => encodeURIComponent(value).replace(/%[\dA-F]{2}/g, escape => escape.toLowerCase()),
        };
        return config;
    });
    t.after(() => axios.interceptors.request.eject(id));

    await assert.rejects(client.usage(), error => {
        assert.equal(error.response.data, '/v1.0/usage?apikey=[REDACTED]');
        return true;
    });
});

test('HTTP 400 errors redact echoed paths in text, JSON and headers', async t => {
    const { client } = await stub(t, (res, count) => {
        res.statusCode = 400;
        res.setHeader('X-Request-Path', res.req.url);
        if (count === 1) return res.end(`Invalid path ${res.req.url}`);
        res.end(JSON.stringify({
            details: [{ path: res.req.url, values: keyForms }, null, false, 0],
            reason: 'Invalid batch',
        }));
    });
    function checkError(error) {
        assert.ok(axios.isAxiosError(error));
        assert.equal(error.code, 'ERR_BAD_REQUEST');
        assert.equal(error.status, 400);
        assert.equal(error.response.status, 400);
        assertKeyHidden(error);
        assert.equal(error.response.headers.get('X-Request-Path'), '/v1.0/bulk?apikey=[REDACTED]');
    }
    await assert.rejects(client.bulkPost([lookup]), error => {
        checkError(error);
        assert.equal(error.response.data, 'Invalid path /v1.0/bulk?apikey=[REDACTED]');
        return true;
    });
    await assert.rejects(client.bulkPost([lookup]), error => {
        checkError(error);
        assert.deepEqual(error.response.data, {
            details: [
                { path: '/v1.0/bulk?apikey=[REDACTED]', values: keyForms.map(() => '[REDACTED]') },
                null, false, 0,
            ],
            reason: 'Invalid batch',
        });
        return true;
    });
});

test('empty and short keys leave unrelated diagnostics readable', async t => {
    const { client } = await stub(t, res => {
        res.statusCode = 400;
        res.end(`Invalid request ${res.req.url}`);
    });
    for (const value of ['', 'e']) {
        client.apiToken = value;
        await assert.rejects(client.quota(), error => {
            assert.equal(error.message, 'Request failed with status code 400');
            assert.equal(error.response.data, 'Invalid request /v1.0/quota?apikey=' + (value ? '[REDACTED]' : ''));
            return true;
        });
    }
});

test('successful responses and unauthenticated status errors retain their data', async t => {
    const { client, requests } = await stub(t, (res, count) => {
        res.statusCode = count === 1 ? 200 : 503;
        res.end(JSON.stringify({ value: key }));
    });
    assert.deepEqual((await client.usage()).data, { value: key });
    await assert.rejects(client.status(), error => {
        assert.ok(axios.isAxiosError(error));
        assert.equal(error.status, 503);
        assert.deepEqual(error.response.data, { value: key });
        return true;
    });
    assertRequest(requests[1], 'GET', '/status', {});
});

test('malformed JSON in a successful response remains a string', async t => {
    const { client } = await stub(t, res => res.end('{"broken":'));
    const result = await client.status();
    assert.equal(result.status, 200);
    assert.equal(result.data, '{"broken":');
});

test('connection resets reject without an HTTP response', async t => {
    const { client } = await stub(t, res => res.destroy());
    await assert.rejects(client.usage(), error => {
        assert.ok(axios.isAxiosError(error));
        assert.equal(error.code, 'ECONNRESET');
        assert.equal(error.response, undefined);
        assertKeyHidden(error);
        return true;
    });
});

test('invalid timeouts cannot disable or overflow the timer', () => {
    for (const timeout of [0, -1, 1.5, Infinity, NaN, 2147483648, null, '1']) {
        assert.throws(() => new SharedCountApi(key, undefined, { timeout }), RangeError);
    }
});

for (const slowBody of [false, true]) {
    test(`timeout covers ${slowBody ? 'a streaming body' : 'a stalled request'}`, { timeout: 3000 }, async t => {
        const { client } = await stub(t, res => {
            if (slowBody) {
                res.write('[');
                const interval = setInterval(() => res.write(' '), 10);
                res.on('close', () => clearInterval(interval));
            }
        }, { timeout: 150 });

        await assert.rejects(client.quota(), error => {
            assert.ok(axios.isAxiosError(error));
            assert.equal(error.code, 'ECONNABORTED');
            assert.equal(error.config.timeout, 150);
            assert.match(error.message, /timeout/);
            assertKeyHidden(error);
            return true;
        });
    });
}
