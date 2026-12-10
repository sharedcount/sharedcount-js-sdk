# SharedCount JavaScript SDK

**Legacy client, unarchived on GitHub.** The default branch ends at `e240e7c` (May 2020). No first-party production host or current registry publication was verified. This package runs inside a consumer's Node application and talks over HTTPS to [the SharedCount API](https://github.com/sharedcount/sharedcount-hetzner).

[index.js](index.js) exports the CommonJS `SharedCountApi` class from [lib/api.js](lib/api.js). `examples/` contains historical usage. The constructor accepts an API key and an optional SharedCount subdomain, defaulting to `api`. Methods cover URL counts, quota, usage, whitelist, status and bulk submission/polling against `/v1.0`. Calls return Axios responses; bulk submission is newline-separated plaintext.

## Local validation and release

```sh
npm ci --ignore-scripts
node --check lib/api.js
node -e "console.log(typeof require('./index'))"
```

[package.json](package.json) declares package `sharedcount` version `1.0.0` and Axios `^0.19.2`. The test script is a failing scaffold, and the checkout has no build or publish workflow. The lockfile comes from an older npm generation. Review the package and dependency audit before any registry release. Verify registry ownership and current compatibility separately.

Pass the API key at runtime from the caller's secret store, for example via its `SHAREDCOUNT_API_KEY` environment variable. The SDK itself does not load that variable. The lookup URL is concatenated into the query, so caller-side encoding is necessary for URLs with query delimiters. The checked-in string guard is ineffective for truthy non-string values. Avoid logging Axios request configs containing `apikey`.
