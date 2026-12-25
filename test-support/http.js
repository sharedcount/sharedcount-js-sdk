const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { duplexPair } = require('node:stream');
const { inspect } = require('node:util');
const axios = require('axios');
const SharedCountApi = require('..');

const key = 'fixture :$,(!)~&+=?/#%2F雪';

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

module.exports = { stub, key, keyForms, assertKeyHidden };
