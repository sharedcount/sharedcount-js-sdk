const SharedCountApi = require('../');

async function main() {
    const apiKey = process.env.SHAREDCOUNT_API_KEY;
    if (!apiKey) {
        throw new Error('Set SHAREDCOUNT_API_KEY before running this example.');
    }
    const client = new SharedCountApi(apiKey);
    const urls = [
        'https://example.com/?a=1&b=two+three#section',
        'https://example.org/hello%20world',
    ];

    const counts = await client.get(urls[0]);
    console.log(counts.data);

    const submission = await client.bulkPost(urls);
    const bulkId = submission.data?.bulk_id;
    if (bulkId == null) {
        throw new Error('No bulk ID returned.');
    }
    // Check once. Large jobs may still be processing.
    const result = await client.bulkGet(bulkId);
    console.log(result.data);

    console.log((await client.usage()).data);
    console.log((await client.quota()).data);
    console.log((await client.getWhiteListedDomains()).data);
    console.log((await client.status()).data);
}

main().catch(error => {
    // Raw Axios errors can include the API key in the request config.
    const detail = error.isAxiosError ? error.response?.status ?? error.code : error.message;
    console.error('SharedCount example failed', detail);
    process.exitCode = 1;
});
