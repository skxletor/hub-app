// Setting up Backblaze: checking the key and spotting missing steps.
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const { B2 } = require('./b2');

const LOOKUP = process.env.HUB_B2_LOOKUP || 'https://api.backblazeb2.com/b2api/v3/b2_authorize_account';
const SITE = 'https://justinprichardson.com';
const oops = (friendly) => Object.assign(new Error(friendly), { friendly });
const open = (key) => new B2(key);

// Asks Backblaze which bucket a key is for, so there's less to type.
async function lookUp(keyId, appKey) {
    if (!keyId || !appKey) throw oops('Fill in both boxes.');
    const r = await fetch(LOOKUP, { headers: { Authorization: 'Basic ' + Buffer.from(`${keyId}:${appKey}`).toString('base64') }, signal: AbortSignal.timeout(20000) });
    if (r.status === 401) throw oops("Backblaze doesn't recognize that key. Copy both parts again, or make a new one.");
    if (!r.ok) throw new Error(`Backblaze said ${r.status}`);
    const info = (await r.json()).apiInfo.storageApi;
    if (!info.bucketName) throw oops('That key can open every bucket you have. Make one that only works for your hub bucket.');
    if (info.namePrefix) throw oops('That key only works for some file names. Make a new one and leave the file name box empty.');
    if (!['readFiles', 'writeFiles', 'deleteFiles', 'listFiles'].every((c) => info.capabilities.includes(c))) throw oops('That key can only read or only write. Make one with Read and Write access.');
    const url = new URL(info.s3ApiUrl);
    return { keyId, appKey, bucket: info.bucketName, endpoint: url.host, scheme: url.protocol.replace(':', '') };
}

async function tryOut(key) {
    const b2 = open(key), name = `v1/check-${crypto.randomUUID()}`, words = crypto.randomBytes(16);
    const version = await b2.put(name, words);
    const back = await b2.get(name);
    await b2.remove(name, version);
    if (!back || !back.equals(words)) throw new Error('Test file came back different');
}

// Would the browser be allowed to download from the bucket? Asks the way a browser does.
function siteAllowed(key) {
    return new Promise((done, fail) => {
        const url = open(key).link('v1/index');
        (url.startsWith('https') ? https : http).get(url, { headers: { Origin: SITE }, timeout: 15000 }, (r) => {
            r.resume();
            done([SITE, '*'].includes(r.headers['access-control-allow-origin']));
        }).on('error', fail).on('timeout', function () { this.destroy(new Error('timed out')); });
    });
}

// Tries to give the website permission itself. Some keys aren't allowed to.
async function allowSite(key) {
    const body = `<CORSConfiguration><CORSRule><ID>hub</ID><AllowedOrigin>${SITE}</AllowedOrigin><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><MaxAgeSeconds>3600</MaxAgeSeconds></CORSRule></CORSConfiguration>`;
    await open(key).request('PUT', '', { query: { cors: '' }, body, headers: { 'content-md5': crypto.createHash('md5').update(body).digest('base64'), 'content-type': 'application/xml' } });
}

// true = done, false = still needed, null = couldn't tell.
async function outside(key, server) {
    let site = null, render = null;
    try {
        site = await siteAllowed(key);
        if (!site) { await allowSite(key).catch(() => {}); site = await siteAllowed(key); }
    } catch { /* leave as unknown */ }
    try {
        const r = await fetch(server.replace(/^ws/, 'http').replace('/hub/device', '/hub/ready'), { signal: AbortSignal.timeout(70000) });
        render = r.ok ? !!(await r.json()).cloud : r.status === 404 ? false : null;
    } catch { /* leave as unknown */ }
    return { site, render };
}

module.exports = { open, lookUp, tryOut, outside };
