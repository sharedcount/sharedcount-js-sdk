# Changelog

## 2.0.0

### Upgrading from 1.1.0

- Corrected the package name in this checkout to `sharedcount-sdk`, the official npm package. Use `require('sharedcount-sdk')`. The npm package `sharedcount` is an unrelated third-party project.
- Node.js 18 or later is required. Axios moved from 0.19 to 1.x. Authenticated HTTP failures now carry a sanitized Axios error with limited request and config details. Use `error.response?.status` and `error.response?.data` for HTTP failures.
- Pass the original URL to `get()` without pre-encoding it. The client encodes query values once. Lookup inputs must be nonempty primitive or boxed strings. The constructor rejects subdomains containing URL syntax.
- Requests now have a 30-second deadline. Set `{ timeout }` in milliseconds as the third constructor argument to override it.

### Response compatibility

- The CommonJS export remains the client class. All seven methods still resolve with the full Axios response. Malformed JSON in a successful response remains text.
- The shared fixtures cover Facebook and Pinterest, the two served providers. Zero counts, nulls and additional fields, including historical `Reddit` keys, pass through unchanged.
