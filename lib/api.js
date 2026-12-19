const axios = require('axios');
const { isStringObject } = require('node:util').types;

function sanitizeError(error, params) {
    // Axios and Node retain the full query in several places, including sockets
    // and nested causes. Keep only request details that don't carry the key.
    const config = error.config && {
        method: error.config.method,
        url: error.config.url?.split('?')[0],
        timeout: error.config.timeout,
        params,
    };
    const request = error.request && {
        method: error.request.method,
        path: error.request.path?.split('?')[0],
    };
    const response = error.response && { ...error.response, config, request };
    const sanitized = new axios.AxiosError(error.message, error.code, config, request, response);
    sanitized.name = error.name;
    sanitized.stack = error.stack;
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
        const timeout = this.#timeout;
        // Axios's socket timeout alone can be kept alive by a slow response.
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeout);
        try {
            return await axios.request({
                method: 'get',
                url: this.url + path,
                params: authenticated ? { apikey: String(this.apiToken), ...params } : undefined,
                timeout,
                signal: controller.signal,
                ...options,
            });
        } catch (error) {
            if (controller.signal.aborted && axios.isCancel(error)) {
                error = new axios.AxiosError(`timeout of ${timeout}ms exceeded`,
                    'ECONNABORTED', error.config, error.request);
            }
            if (authenticated && axios.isAxiosError(error)) {
                throw sanitizeError(error, params);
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
