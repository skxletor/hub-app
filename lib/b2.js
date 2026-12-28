// Talks to Backblaze B2 storage. The SAME file lives in hub-app/lib and login-node.
// Every request is signed with the key (the standard "AWS Signature V4" way),
// so the key itself is never sent.
const crypto = require('crypto');

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const mac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const EMPTY = sha('');

class B2Error extends Error {
    constructor(status, code) { super(`Backblaze said ${status} ${code}`); this.status = status; this.code = code; }
}

class B2 {
    constructor({ keyId, appKey, bucket, endpoint, scheme = 'https' }) {
        Object.assign(this, { keyId, appKey, bucket, endpoint, scheme });
        this.region = (endpoint.match(/^s3\.([a-z0-9-]+)\./) || [])[1] || 'us-east-1';
    }

    sign({ method, path, query, headers, payload, date }) {
        const day = date.slice(0, 8), scope = `${day}/${this.region}/s3/aws4_request`;
        const names = Object.keys(headers).sort();
        const q = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(query[k])}`).join('&');
        const canon = [method, path, q, ...names.map((n) => `${n}:${headers[n]}`), '', names.join(';'), payload].join('\n');
        const text = ['AWS4-HMAC-SHA256', date, scope, sha(canon)].join('\n');
        const key = ['s3', 'aws4_request'].reduce(mac, mac(mac('AWS4' + this.appKey, day), this.region));
        return { signature: mac(key, text).toString('hex'), signed: names.join(';'), scope, q };
    }
    path(key) { return `/${enc(this.bucket)}${key ? '/' + key.split('/').map(enc).join('/') : ''}`; }
    now() { return new Date().toISOString().replace(/[-:]|\.\d{3}/g, ''); }

    // A link anyone can use to download one object, for a short time.
    link(key, seconds = 600, date = this.now()) {
        const path = this.path(key);
        const query = {
            'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${this.keyId}/${date.slice(0, 8)}/${this.region}/s3/aws4_request`,
            'X-Amz-Date': date, 'X-Amz-Expires': String(seconds), 'X-Amz-SignedHeaders': 'host',
        };
        const s = this.sign({ method: 'GET', path, query, headers: { host: this.endpoint }, payload: 'UNSIGNED-PAYLOAD', date });
        return `${this.scheme}://${this.endpoint}${path}?${s.q}&X-Amz-Signature=${s.signature}`;
    }

    async request(method, key, { query = {}, body, headers = {}, timeout = 120000 } = {}) {
        for (let tries = 0; ; tries++) {
            const date = this.now(), path = this.path(key), payload = body ? sha(body) : EMPTY;
            const h = { host: this.endpoint, 'x-amz-content-sha256': payload, 'x-amz-date': date };
            const s = this.sign({ method, path, query, headers: h, payload, date });
            let r;
            try {
                r = await fetch(`${this.scheme}://${this.endpoint}${path}${s.q ? '?' + s.q : ''}`, {
                    method, body, signal: AbortSignal.timeout(timeout),
                    headers: { ...headers, 'x-amz-content-sha256': payload, 'x-amz-date': date, authorization: `AWS4-HMAC-SHA256 Credential=${this.keyId}/${s.scope}, SignedHeaders=${s.signed}, Signature=${s.signature}` },
                });
            } catch (e) { if (tries >= 2) throw e; await wait(1000 * 2 ** tries); continue; }
            if (r.ok) return r;
            const code = ((await r.text().catch(() => '')).match(/<Code>([^<]+)/) || [])[1] || '';
            if ((r.status >= 500 || r.status === 429) && tries < 4) { await wait(1000 * 2 ** tries); continue; }
            throw new B2Error(r.status, code);
        }
    }

    // Gives back the version, so exactly this copy can be deleted for good later.
    async put(key, body) { const r = await this.request('PUT', key, { body }); return r.headers.get('x-amz-version-id') || ''; }
    async get(key) {
        try { return Buffer.from(await (await this.request('GET', key)).arrayBuffer()); }
        catch (e) { if (e.status === 404) return null; throw e; }
    }
    async remove(key, version) {
        try { await this.request('DELETE', key, { query: version ? { versionId: version } : {} }); }
        catch (e) { if (e.status !== 404) throw e; }
    }
    async list(prefix, max = 100000) {
        const out = [];
        let token = '';
        do {
            const xml = await (await this.request('GET', '', { query: { 'list-type': '2', prefix, ...(token ? { 'continuation-token': token } : {}) } })).text();
            for (const [, c] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
                const pick = (t) => (c.match(new RegExp(`<${t}>([^<]*)`)) || [])[1] || '';
                out.push({ key: pick('Key').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'), size: Number(pick('Size')), time: Date.parse(pick('LastModified')) });
            }
            token = (xml.match(/<NextContinuationToken>([^<]*)/) || [])[1] || '';
        } while (token && out.length < max);
        return out;
    }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { B2, B2Error };
