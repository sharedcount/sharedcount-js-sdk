const axios = require('axios');
const { types: { isStringObject } } = require('node:util');
const sanitizeError = require('./errors');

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
            try {
                if (controller.signal.aborted && axios.isCancel(error)) {
                    error = new axios.AxiosError(`timeout of ${timeout}ms exceeded`,
                        'ECONNABORTED', error.config, error.request);
                }
                if (authenticated) error = sanitizeError(error, params, key);
            } catch (failure) {
                if (!authenticated) throw failure;
                // A throwing getter or proxy must not replace a sanitized failure
                // with an exception containing the original credentials.
                throw new Error('SharedCount request failed');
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
