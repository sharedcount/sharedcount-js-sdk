const axios = require('axios');
const { toUSVString } = require('node:util');

function createRedactor(key, error) {
    const scalar = toUSVString(key);
    const encoded = encodeURIComponent(scalar);
    const query = encoded.replaceAll('%20', '+');
    const variants = new Set([
        key, encodeURI(scalar), encoded, query,
        // Axios leaves these three characters literal in query values.
        query.replace(/%3A|%24|%2C/g, decodeURIComponent),
        new URLSearchParams({ apikey: key }).toString().slice('apikey='.length),
    ]);
    variants.delete('');
    // Include the exact wire spelling used by a custom serializer or interceptor.
    for (const url of [error?.request?.path, error?.config?.url]) {
        if (typeof url !== 'string') continue;
        const value = url.match(/[?&]apikey=([^&#]+)/i)?.[1];
        if (value) variants.add(value);
    }
    // A string rejection may be all that remains of a custom query serializer.
    for (const value of [...variants]) {
        variants.add(value.replace(/%[\dA-F]{2}/g, escape => escape.toLowerCase()));
    }
    const longestFirst = [...variants].sort((a, b) => b.length - a.length);
    return function redact(text) {
        if (text == null) return text;
        // Never retain objects or callable hooks in scalar diagnostic fields.
        if (typeof text === 'function' || typeof text === 'object') return undefined;
        if (typeof text === 'symbol' || typeof text === 'bigint') text = String(text);
        if (typeof text !== 'string') return variants.has(String(text)) ? '[REDACTED]' : text;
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

function isResponse(value) {
    return value !== null && typeof value === 'object' && typeof value.status === 'number' && 'data' in value;
}

function redactData(data, redact, { serializable = false } = {}) {
    // Iterate through the copies so deeply nested JSON and cycles introduced
    // by interceptors cannot overflow the stack while handling an error.
    const copies = new Map();
    function copy(value) {
        if (!value || typeof value !== 'object') return redact(value);
        if (copies.has(value)) return serializable ? '[Repeated]' : copies.get(value);
        const target = Array.isArray(value) ? [] : {};
        copies.set(value, target);
        return target;
    }
    const result = copy(data);
    for (const [source, target] of copies) {
        for (const [name, value] of Object.entries(source)) {
            // Nested responses in arbitrary rejection values can lead back to
            // sockets and agents. Only the top-level response gets summaries.
            if (serializable && (name === 'config' || name === 'request') && isResponse(source)) continue;
            // Define JSON fields such as "__proto__" as ordinary own properties.
            const index = Array.isArray(source) && /^\d+$/.test(name);
            Object.defineProperty(target, index ? name : redact(name), {
                value: copy(value), enumerable: true, writable: true, configurable: true,
            });
        }
    }
    return data instanceof axios.AxiosHeaders ? new axios.AxiosHeaders(result) : result;
}

function wrapRejection(message, details, redact) {
    const error = new Error(redact(typeof message === 'string' ? message : 'SharedCount request failed'));
    error.stack = redact(error.stack);
    return Object.assign(error, details);
}

function sanitizeError(error, params, key) {
    const redact = createRedactor(key, error);
    const axiosError = axios.isAxiosError(error);
    const nonError = !axiosError && !(error instanceof Error);
    if (nonError && !isResponse(error)) {
        const rejection = redactData(error, redact, { serializable: true });
        const message = typeof rejection === 'string' ? rejection : rejection?.message;
        return wrapRejection(message, { rejection }, redact);
    }
    // An interceptor may reject with the response itself.
    const source = nonError ? error : error.response;
    // Axios and Node retain the full query in several places, including sockets
    // and nested causes. Keep only request details that don't carry the key.
    const config = error.config && {
        method: redact(error.config.method),
        url: redact(error.config.url?.split('?')[0]),
        timeout: redact(error.config.timeout),
        params: redactData(params, redact),
    };
    const request = error.request && {
        method: redact(error.request.method),
        path: redact(error.request.path?.split('?')[0]),
    };
    const response = source && {
        status: redact(source.status),
        statusText: redact(source.statusText),
        headers: redactData(source.headers, redact, { serializable: nonError }),
        data: redactData(source.data, redact, { serializable: nonError }),
        config,
        request,
    };
    if (nonError) {
        const { status } = response;
        return wrapRejection(`Request failed with status code ${status}`, { status, response }, redact);
    }
    const message = redact(error.message);
    const code = redact(error.code);
    // Interceptors can also throw ordinary errors with the URL in the message.
    const sanitized = axiosError
        ? new axios.AxiosError(message, code, config, request, response)
        : Object.assign(new Error(message), { code, config, request, response });
    if (error.status != null) sanitized.status = redact(error.status);
    sanitized.name = redact(error.name);
    sanitized.stack = redact(error.stack);
    return sanitized;
}

module.exports = sanitizeError;
