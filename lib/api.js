const axios = require('axios');
const { toUSVString, types: { isStringObject } } = require('node:util');

function createRedactor(key, error) {
    if (!key) return value => value;

    const encoded = encodeURIComponent(toUSVString(key));
    const query = encoded.replaceAll('%20', '+');
    const variants = new Set([
        key, encoded, query,
        // Axios leaves these three characters literal in query values.
        query.replace(/%3A|%24|%2C/g, decodeURIComponent),
        new URLSearchParams({ apikey: key }).toString().slice('apikey='.length),
    ]);
    // Include the exact wire spelling used by a custom serializer or interceptor.
    for (const url of [error.request?.path, error.config?.url]) {
        const value = url?.match(/[?&]apikey=([^&#]+)/i)?.[1];
        if (value) variants.add(value);
    }
    const longestFirst = [...variants].sort((a, b) => b.length - a.length);
    return function redact(text) {
        if (typeof text !== 'string') return text;
        for (const value of longestFirst) {
            if (value.length < 4) {
                // Short keys can be common letters. Only mask them as separate
                // values, including after the '=' in a query string.
                text = text.replaceAll(value, (match, at) => {
                    const before = text[at - 1] || '';
                    const after = text[at + match.length] || '';
                    return /\w/.test(before + after) ? match : '[REDACTED]';
                });
            } else {
                text = text.replaceAll(value, '[REDACTED]');
            }
        }
        return text;
    };
}

function redactData(data, redact) {
    // Iterate through the copies so deeply nested JSON and cycles introduced
    // by interceptors cannot overflow the stack while handling an error.
    const copies = new Map();
    function copy(value) {
        if (!value || typeof value !== 'object') return redact(value);
        if (!copies.has(value)) copies.set(value, Array.isArray(value) ? [] : {});
        return copies.get(value);
    }
    const result = copy(data);
    for (const [source, target] of copies) {
        for (const [name, value] of Object.entries(source)) {
            // Define JSON fields such as "__proto__" as ordinary own properties.
            Object.defineProperty(target, Array.isArray(source) ? name : redact(name), {
                value: copy(value), enumerable: true, writable: true, configurable: true,
            });
        }
    }
    return data instanceof axios.AxiosHeaders ? new axios.AxiosHeaders(result) : result;
}

function sanitizeError(error, params, key) {
    const redact = createRedactor(key, error);
    // Axios and Node retain the full query in several places, including sockets
    // and nested causes. Keep only request details that don't carry the key.
    const config = error.config && {
        method: redact(error.config.method),
        url: redact(error.config.url?.split('?')[0]),
        timeout: error.config.timeout,
        params: redactData(params, redact),
    };
    const request = error.request && {
        method: redact(error.request.method),
        path: redact(error.request.path?.split('?')[0]),
    };
    const response = error.response && {
        status: error.response.status,
        statusText: redact(error.response.statusText),
        headers: redactData(error.response.headers, redact),
        data: redactData(error.response.data, redact),
        config,
        request,
    };
    const message = redact(error.message);
    const code = redact(error.code);
    // Interceptors can also throw ordinary errors with the URL in the message.
    const sanitized = axios.isAxiosError(error)
        ? new axios.AxiosError(message, code, config, request, response)
        : Object.assign(new Error(message), { code, config, request, response });
    if (error.status != null) sanitized.status = error.status;
    sanitized.name = redact(error.name);
    sanitized.stack = redact(error.stack);
    return sanitized;
}

class SharedCountApi {
    #timeout;

    constructor(apiToken, subDomain = "api", { timeout = 30000 } = {}) {
        // Keep the API key on a SharedCount host even if given a URL or path.
        const subdomain = String(subDomain);
        if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i.test(subdomain)) {
            throw new Error("Invalid SharedCount subdomain");
        }
        if (!Number.isInteger(timeout) || timeout < 1 || timeout > 2147483647) {
            throw new RangeError("timeout must be an integer from 1 to 2147483647 milliseconds");
        }
        this.apiToken = apiToken;
        this.url = `https://${subdomain}.sharedcount.com/v1.0`;
        this.#timeout = timeout;
    }

    async #request(path, { authenticated = true, params, ...options } = {}) {
        const key = authenticated ? String(this.apiToken) : undefined;
        const timeout = this.#timeout;
        // Axios's socket timeout alone can be kept alive by a slow response.
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeout);
        try {
            return await axios.request({
                method: 'get',
                url: this.url + path,
                params: authenticated ? { apikey: key, ...params } : undefined,
                timeout,
                signal: controller.signal,
                ...options,
            });
        } catch (error) {
            if (controller.signal.aborted && axios.isCancel(error)) {
                error = new axios.AxiosError(`timeout of ${timeout}ms exceeded`,
                    'ECONNABORTED', error.config, error.request);
            }
            if (authenticated && (axios.isAxiosError(error) || error instanceof Error)) {
                throw sanitizeError(error, params, key);
            }
            throw error;
        } finally {
            clearTimeout(timer);
        }
    }

    async quota() {
        return this.#request('/quota');
    }

    async usage() {
        return this.#request('/usage');
    }

    async get(urlToCheck) {
        if (isStringObject(urlToCheck)) {
            urlToCheck = String.prototype.valueOf.call(urlToCheck);
        }
        if (typeof urlToCheck !== 'string' || !urlToCheck) {
            throw new Error("Url must be a string");
        }
        return this.#request('/', { params: { url: urlToCheck } });
    }

    async getWhiteListedDomains() {
        return this.#request('/domain_whitelist');
    }

    async status() {
        return this.#request('/status', { authenticated: false });
    }

    async bulkGet(bulkId) {
        return this.#request('/bulk', { params: { bulk_id: String(bulkId) } });
    }

    async bulkPost(urlsToCheck) {
        if (!Array.isArray(urlsToCheck)) {
            throw new Error("Array must be provided");
        }
        return this.#request('/bulk', {
            method: 'post',
            data: urlsToCheck.join("\n"),
            headers: { "Content-Type": "text/plain" },
        });
    }
}

module.exports = SharedCountApi;
