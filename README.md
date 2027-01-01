# SharedCount JavaScript SDK

`sharedcount-sdk` 2.0.0 is a CommonJS client for the SharedCount v1.0 API. Use it in a Node.js application that can keep the API key private. Each method returns a promise for the **full Axios response**. Read the payload from `res.data`.

SharedCount serves Facebook and Pinterest counts. The client preserves zero counts, nulls and any additional response fields. A historical `Reddit` field passes through like any other unknown key.

## Installation

Use Node.js 18 or later. This README covers the 2.0.0 checkout. The official npm package is [`sharedcount-sdk`](https://www.npmjs.com/package/sharedcount-sdk). The package named `sharedcount` belongs to an unrelated project.

To try 2.0.0 from source, run `npm pack` in the repository and install the resulting tarball from your application's directory.

```sh
npm install /path/to/sharedcount-js-sdk/sharedcount-sdk-2.0.0.tgz
```

If npm lists 2.0.0, install it with `npm install sharedcount-sdk@2.0.0`. For development in this repository, use `npm ci` and `require('./')` from the checkout root. See the [2.0.0 changelog](https://github.com/sharedcount/sharedcount-js-sdk/blob/master/CHANGELOG.md) for upgrade notes.

## Look up a URL

Supply `SHAREDCOUNT_API_KEY` through your application's secret store. The example reads it and passes it to the constructor. The SDK itself does not read the key from the environment.

```js
const SharedCountApi = require('sharedcount-sdk');

async function main() {
    const key = process.env.SHAREDCOUNT_API_KEY;
    if (!key) {
        console.error('Set SHAREDCOUNT_API_KEY before running the example.');
        process.exitCode = 1;
        return;
    }

    const client = new SharedCountApi(key);
    const res = await client.get('https://example.com/a%20b?x=1&y=a+b#section');
    console.log(res.data);
}

main().catch(error => {
    console.error('Lookup failed', error.response?.status ?? error.code ?? 'Unknown error');
    process.exitCode = 1;
});
```

Pass the URL exactly as you want SharedCount to receive it. Axios encodes it once as a query value. The SDK never decodes input. Existing escapes such as `%20`, literal plus signs, spaces, Unicode, nested queries and fragments survive the outer query parse. If you previously applied `encodeURIComponent` to the entire URL as a workaround, remove that step. API keys and bulk IDs also use structured query parameters.

## Configuration

`new SharedCountApi(apiToken, subDomain = "api", { timeout = 30000 } = {})` keeps the original one- and two-argument forms. The default base URL is `https://api.sharedcount.com/v1.0`. Supply only the subdomain, for example `"api"`. The client rejects URL syntax in this argument to keep credentials on a SharedCount host. Use dot-separated labels containing ASCII letters, digits and hyphens.

The optional third argument sets the per-request deadline in milliseconds, including time spent reading the body. For example, use `new SharedCountApi(key, undefined, { timeout: 5000 })` for five seconds on the default host. The constructor throws a `RangeError` for values outside the integer range 1–2,147,483,647. Zero cannot disable the deadline.

## Methods

| Method | Purpose |
| --- | --- |
| `get(url)` | Look up share counts for one URL. |
| `quota()` | Read the daily quota allocation. |
| `usage()` | Read historical quota usage. |
| `getWhiteListedDomains()` | Read the domain whitelist and its enforcement state. |
| `status()` | Check service status without sending the API key. |
| `bulkPost(urls)` | Submit an array of URLs as newline-separated plain text. |
| `bulkGet(bulkId)` | Check a submitted job once. |

For bulk lookups, await submission and check `submission.data?.bulk_id` for a nonempty string before calling `client.bulkGet(id)`. A successful response can include both a job ID for accepted URLs and `submission.data?.error?.["Failed urls"]` for rejected ones. A job may still be processing. Your application controls subsequent polls.

[examples/index.js](https://github.com/sharedcount/sharedcount-js-sdk/blob/master/examples/index.js) demonstrates all seven methods. Running `node examples/index.js` from a configured checkout makes live calls and can consume quota. The test suite runs separately and needs no credentials.

## Compatibility and errors

- `get()` accepts nonempty strings and boxed strings such as `new String(url)`. Empty strings and other types now reject with `Url must be a string`. Pass `url.href` for a WHATWG URL object. The SDK does not validate the URL's syntax.
- `bulkPost()` still rejects non-arrays with `Array must be provided`. It joins array entries with a single line feed, without query encoding or an added trailing newline. Supply one URL per element.
- Axios 1.x resolves 2xx responses, including API error payloads. Inspect `res.data` before using it. Invalid JSON still comes back as a string under Axios's default parsing rules.
- A final non-2xx response rejects with an Axios error. Inspect `error.response.status` and `error.response.data` when available. Transport errors can lack a response. The new 30-second default deadline rejects with code `ECONNABORTED`. The SDK does not retry.
- On authenticated failures, the SDK replaces the API key and its common URL-encoded forms with `[REDACTED]` in error messages, stacks, request summaries, response headers and response data, including nested strings. Successful responses and unauthenticated `status()` errors are unchanged.
- If an interceptor rejects an authenticated request with an Axios response, the SDK throws an `Error` with `error.status` and a sanitized `error.response`. Read the body from `error.response.data`. Other non-Error rejections become an `Error` with a redacted copy in `error.rejection`. A rejected string or an object's string `message` also supplies the redacted error message. If the SDK cannot safely read the rejection, it throws a generic `Error` without the original value.
- Avoid logging entire errors, request URLs, configs or responses. They can still contain customer URLs and other sensitive data. Successful responses include the API key in `config.params`.

## Development

```sh
npm ci
npm run check
npm test
node --test --experimental-test-coverage
npm pack --dry-run
```

Tests use Node's built-in test runner and a local HTTP stub. On pushes and pull requests, CI tests the client and installs the tarball on Node 18, 20, 22 and 24 without publishing. A separate [release workflow](https://github.com/sharedcount/sharedcount-js-sdk/blob/master/docs/RELEASING.md) stages eligible GitHub Releases for npm review or runs by confirmed manual dispatch. See [architecture and release notes](https://github.com/sharedcount/sharedcount-js-sdk/blob/master/docs/architecture.md) for the request flow, test isolation and package checks.

The package retains its ISC license.
