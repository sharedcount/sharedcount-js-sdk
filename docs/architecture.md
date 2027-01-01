# SharedCount client architecture

## Modules and request flow

- `index.js` exports the `SharedCountApi` class directly via CommonJS. Consumers instantiate it with `new`.
- `lib/api.js` owns the API methods, request configuration and validation. The instance retains the public `apiToken` and `url` fields and a private timeout. The constructor builds `https://<subDomain>.sharedcount.com/v1.0`. Never set `url` from untrusted input because requests to that destination can include the key.
- `lib/errors.js` provides the internal `sanitizeError` function for authenticated failures.
- `examples/index.js` is a standalone live example. Only the example reads `SHAREDCOUNT_API_KEY`.
- `test/api.test.js` and `test/fixtures.test.js` exercise the package entry point through Axios using the HTTP stub in `test-support/http.js`.

Every public method is asynchronous. The private request helper appends a fixed path to the base URL, supplies the authentication parameter unless explicitly disabled, and calls `axios.request`. Axios handles query serialization. The client passes the original URL value, including any percent escapes, without decoding or pre-encoding it. Keys and bulk IDs are converted to scalar strings to preserve the old wire format for values such as numeric IDs.

| Method | Verb | Path relative to `/v1.0` | Query parameters | Body |
| --- | --- | --- | --- | --- |
| `get(url)` | GET | `/` | `apikey`, `url` | None |
| `quota()` | GET | `/quota` | `apikey` | None |
| `usage()` | GET | `/usage` | `apikey` | None |
| `getWhiteListedDomains()` | GET | `/domain_whitelist` | `apikey` | None |
| `status()` | GET | `/status` | None | None |
| `bulkPost(urls)` | POST | `/bulk` | `apikey` | `text/plain`, joined with LF |
| `bulkGet(bulkId)` | GET | `/bulk` | `apikey`, `bulk_id` | None |

The caller extracts `data.bulk_id` from a successful submission and decides when to poll. Empty arrays still produce an empty body. No automatic retries or polling occur. A timeout during submission does not establish whether the service accepted the job.

## Deadlines and errors

The helper sets Axios's `timeout` and starts an independent abort timer for the same duration. This also bounds a response that keeps the socket active with small chunks. A `finally` block clears the timer. When the SDK deadline cancels a request, the helper reports an Axios timeout error with code `ECONNABORTED`.

For authenticated requests, the helper rebuilds Axios errors with a limited config and request summary shared by the error and its response. These retain the method, timeout, URL and path without query strings, and lookup or bulk parameters. The live request, socket and underlying cause can contain the full query, so the helper omits them.

The helper captures the key when starting each request. On failure it masks the raw key, common query encodings and the value found in the outgoing path or config URL. It replaces matches with `[REDACTED]` in messages, stacks, request summaries, response status text, headers and nested JSON or text bodies. Empty keys are ignored and strings shorter than four characters are matched only as separate values. An interceptor that throws an ordinary error still produces a non-Axios error. The unauthenticated `status()` method bypasses this sanitization.

If an interceptor rejects with a response directly, the helper wraps it in an `Error` and applies the same request and config summaries to `error.response`. Other non-Error values appear in `error.rejection`. The helper copies enumerable string fields, drops callable hooks, converts symbols and bigints to strings and substitutes `[Repeated]` for repeated object references. Nested responses omit request and config internals. If reading a rejection throws, the caller receives a generic error with no original value attached.

The client retains Axios's default status validation and response parsing. A 2xx result returns the complete response, even for an application-level error. Valid JSON is parsed and malformed JSON remains text. Final HTTP errors carry `error.response`, including its status and body. A failed connection may have no response. Use `axios.isAxiosError(error)` to distinguish Axios failures from input validation errors. Never log the entire error or config.

## Testing and packaging

Run `npm ci`, `npm run check`, `npm test` and `npm pack --dry-run` in the checkout. No build or test dependencies are required beyond Node, npm and the package dependencies.

The tests replace the instance base URL with a `node:http` server on an ephemeral port at `127.0.0.1`. An interceptor restricts requests to loopback, and the tests disable proxies and redirects. If the OS denies listening with `EPERM` and Node provides `stream.duplexPair`, an in-memory HTTP agent connects the same client and server parsers. Neither mode uses live keys or external HTTP. Tests compare query entries after one parse, including duplicates, and inspect the raw bulk body. They also cover validation, full responses, error payloads, broken connections, and stalled and streaming responses.

The shared corpus in `test/fixtures/v1/` covers all seven methods. Tests compare the full decoded payload, including Facebook and Pinterest counts, nulls and unknown fields. The `malformed_json` case resolves with the original text in `response.data` under Axios's default parsing rules. The `empty_body` case rejects with HTTP 502 and an empty string in `error.response.data`.

The GitHub Actions workflow runs these checks on Node 18, 20, 22 and 24. It also installs `sharedcount-sdk-2.0.0.tgz` into a fresh consumer directory and instantiates the class from `require('sharedcount-sdk')`. The package allowlist includes `index.js`, `lib/api.js` and `lib/errors.js`. npm includes the README and manifest automatically.

## Changes in sharedcount-sdk 2.0.0

- Axios moved from `^0.19.2` to `^1.22.0`. The package declares Node 18 or later and uses a refreshed npm lockfile. Query values now appear in `config.params`. Axios 1.x supplies its own error classes, codes and header objects. Rely on response fields and HTTP status when handling API failures.
- Remove caller-side escaping of the entire lookup URL. Query delimiters in URLs, keys and bulk IDs now survive one round trip.
- Requests previously had no SDK deadline. The default is now 30,000 ms. Override it with the optional third constructor argument `{ timeout }`, using an integer from 1 to 2,147,483,647. Invalid timeouts and subdomains containing URL syntax throw during construction.
- The old lookup guard allowed truthy non-strings. The new guard accepts primitive and boxed nonempty strings and rejects other values before HTTP. The original validation messages, endpoint names, CommonJS export and full response contract remain intact.
- The package now excludes examples, tests and maintainer files from its tarball. The license remains ISC.

### Before any manual release

Local tests exercise the client's wire format only. Verify the v1.0 endpoints above before release. The [public API reference](https://www.sharedcount.com/api-docs/reference) shows v1.1 examples. Review dependency changes and advisories. Use `npm install` to refresh the lockfile when updating dependencies, review the diff and repeat the clean installation and CI checks. See [RELEASING.md](RELEASING.md) for the release workflow and npm publishing instructions.
