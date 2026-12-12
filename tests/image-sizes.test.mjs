import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { loadSource } from './helpers/load-source.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('file size formatting uses decimal units and the same precision as iOS', () => {
    const { formatFileSize } = loadSource('src/lib/format.ts');
    const sizes = [
        [0, '0 B'], [999, '999 B'], [1000, '1 KB'], [1024, '1.02 KB'],
        [629848, '629.85 KB'], [1000000, '1 MB'], [1048576, '1.05 MB'],
        [1719130, '1.72 MB'], [10485760, '10.49 MB'], [1000000000, '1 GB'],
    ];
    for (const [bytes, expected] of sizes) assert.equal(formatFileSize(bytes), expected);
});

class MemoryRedis {
    isOpen = true;
    values = new Map();
    deadlines = new Map();
    on() {}
    async set(key, value) { this.values.set(key, value); }
    async setEx(key, _ttl, value) { this.values.set(key, value); }
    async get(key) { return this.values.get(key) ?? null; }
    async ttl() { return 7200; }
    async keys() { return [...this.values.keys()].filter(key => key.endsWith(':data')); }
    multi() {
        const commands = [];
        const transaction = {
            set: (key, value, { expiration }) => {
                commands.push(() => {
                    this.values.set(key, value);
                    this.deadlines.set(key, expiration);
                    return 'OK';
                });
                return transaction;
            },
            strLen: key => { commands.push(() => (this.values.get(key) ?? '').length); return transaction; },
            getRange: (key, start, end) => {
                commands.push(() => {
                    const value = this.values.get(key) ?? '';
                    return value.slice(start, end === -1 ? undefined : end + 1);
                });
                return transaction;
            },
            execTyped: async () => commands.map(command => command()),
        };
        return transaction;
    }
}

test('image storage, library entries and downloaded bytes', async t => {
    const previous = { url: process.env.REDIS_URL, password: process.env.REDIS_PASSWORD, maxSize: process.env.NEXT_PUBLIC_MAX_FILE_SIZE };
    process.env.REDIS_URL = 'redis://image-size-test.invalid';
    process.env.REDIS_PASSWORD = 'image-size-test-only';
    process.env.NEXT_PUBLIC_MAX_FILE_SIZE = '10485760';
    t.after(() => {
        for (const [key, value] of [['REDIS_URL', previous.url], ['REDIS_PASSWORD', previous.password], ['NEXT_PUBLIC_MAX_FILE_SIZE', previous.maxSize]]) {
            if (value === undefined) delete process.env[key]; else process.env[key] = value;
        }
    });
    const redis = new MemoryRedis();
    const storage = loadSource('src/lib/redis.ts', { redis: { createClient: () => redis } });
    const overrides = {
        '@/lib/redis': storage,
        '@/lib/format': loadSource('src/lib/format.ts'),
        '@/lib/auth': { authOptions: {} },
        'next-auth': { getServerSession: async () => ({ user: { name: 'size-test' } }) },
    };
    const upload = loadSource('src/app/api/admin/upload/route.ts', overrides).POST;
    const list = loadSource('src/app/api/admin/images/route.ts', overrides).GET;
    const download = loadSource('src/app/api/i/[id]/route.ts', overrides).GET;

    await t.test('storage size handles padding, old base64 and absent keys', async () => {
        assert.equal(await storage.getBufferByteLength('missing'), null);
        for (let length = 1; length <= 32; length++) {
            const data = Buffer.alloc(length, 255);
            for (const prefix of ['', 'BINARY:']) {
                await redis.set('padding-test', prefix + data.toString('base64'));
                assert.equal(await storage.getBufferByteLength('padding-test'), data.length);
                assert.deepEqual(await storage.getBuffer('padding-test'), data);
            }
        }
    });

    const png = readFileSync(resolve(root, 'src/test-fixtures/images/1.png'));
    await t.test('a rejected upload transaction cannot publish a link or partial entry', async t => {
        const transaction = redis.multi();
        t.mock.method(redis, 'multi', () => transaction);
        t.mock.method(transaction, 'execTyped', async () => { throw new Error('Transaction aborted'); });
        t.mock.method(console, 'error', () => {});
        const form = new FormData();
        form.set('file', new File([await sharp(png).resize(8).png().toBuffer()], 'screen.png', { type: 'image/png' }));
        const response = await upload(new Request('http://image-size-test.invalid/api/admin/upload', { method: 'POST', body: form }));
        assert.equal(response.status, 500);
        assert.equal((await response.json()).shareUrl, undefined);
        assert.deepEqual([...redis.values.keys()].filter(key => key.startsWith('image:')), []);
    });

    await t.test('a shared iOS screenshot is listed and viewable without a custom name', async () => {
        const filename = 'Screenshot 2026-12-11 at 2.37.05\u202fPM.png';
        const form = new FormData();
        form.set('expiration', '1d');
        form.set('name', '');
        form.set('file', new File([png], filename, { type: 'image/png' }));
        const response = await upload(new Request('http://image-size-test.invalid/api/admin/upload', { method: 'POST', body: form }));
        assert.equal(response.status, 200);
        const { image } = await response.json();
        const deadline = { type: 'PXAT', value: Date.parse(image.uploadedAt) + 86_400_000 };
        assert.equal(Date.parse(image.expiresAt), deadline.value);
        assert.deepEqual(redis.deadlines.get(`image:${image.id}:data`), deadline);
        assert.deepEqual(redis.deadlines.get(`image:${image.id}:binary`), deadline);
        const { images } = await (await list()).json();
        assert.equal(images.find(record => record.id === image.id)?.displayName, filename);

        const context = { params: Promise.resolve({ id: image.id }) };
        const getImage = () => download(new Request('http://image-size-test.invalid/api/i/' + image.id), context);
        const original = await getImage();
        assert.equal(original.status, 200);
        assert.equal(original.headers.get('content-type'), 'image/png');
        assert.equal(original.headers.get('content-disposition'),
            `inline; filename="Screenshot 2026-12-11 at 2.37.05 PM.png"; filename*=UTF-8''${encodeURIComponent(filename)}`);
        const bytes = Buffer.from(await original.arrayBuffer());
        assert.equal(bytes.length, image.size);
        assert.equal((await sharp(bytes).metadata()).format, 'png');

        // A stored name can also come from the rename API or an older upload.
        const displayName = '東京 📷 "Sam\'s" (1)*\r\n/photo\\test.png';
        await redis.set('image:' + image.id + ':data', JSON.stringify({ ...image, displayName }));
        const renamed = await getImage();
        assert.equal(renamed.status, 200);
        const disposition = renamed.headers.get('content-disposition');
        assert.match(disposition, /^inline; filename="[^"\\/\r\n]+"; filename\*=UTF-8''[A-Za-z0-9%_.~-]+$/);
        assert.equal(decodeURIComponent(disposition.split("''")[1]), '東京 📷 "Sam\'s" (1)*___photo_test.png');
        assert.deepEqual(Buffer.from(await renamed.arrayBuffer()), bytes);
    });

    await t.test('Redis read failures are distinct from missing images', async t => {
        const id = 'transient-error';
        await redis.set(`image:${id}:data`, JSON.stringify({ id }));
        const get = redis.get.bind(redis);
        t.mock.method(console, 'error', () => {});
        t.mock.method(redis, 'multi', () => { throw new Error('Redis unavailable'); });
        t.mock.method(redis, 'get', async key => {
            if (key.endsWith(':binary')) throw new Error('Redis unavailable');
            return get(key);
        });
        assert.equal((await list()).status, 500);
        const response = await download(new Request('http://image-size-test.invalid/api/i/' + id),
            { params: Promise.resolve({ id }) });
        assert.equal(response.status, 500);
    });

    const fixtures = [
        ['small.png', 'image/png', png],
        ['large.png', 'image/png', readFileSync(resolve(root, 'src/test-fixtures/images/2.png'))],
        ['photo.jpg', 'image/jpeg', await sharp(png).jpeg({ quality: 35 }).toBuffer()],
        ['photo.webp', 'image/webp', await sharp(png).webp({ quality: 35 }).toBuffer()],
        ['transparent.gif', 'image/gif', Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')],
    ];
    for (const [filename, type, input] of fixtures) {
        await t.test(filename, async () => {
            const form = new FormData();
            form.set('file', new File([input], filename, { type }));
            form.set('expiration', '2h');
            const response = await upload(new Request('http://image-size-test.invalid/api/admin/upload', { method: 'POST', body: form }));
            assert.equal(response.status, 200);
            const { image } = await response.json();
            const context = { params: Promise.resolve({ id: image.id }) };
            const downloaded = await download(new Request('http://image-size-test.invalid/api/i/' + image.id), context);
            assert.equal(downloaded.status, 200);
            const body = Buffer.from(await downloaded.arrayBuffer());
            assert.ok(body.length > 0);
            assert.equal(image.size, body.length);
            assert.equal(downloaded.headers.get('content-length'), String(body.length));
            assert.equal(downloaded.headers.get('content-type'), image.mimeType);
            assert.deepEqual(body, await storage.getBuffer(`image:${image.id}:binary`));

            // Simulate an older upload with an incorrect size and unprefixed storage.
            await redis.set(`image:${image.id}:data`, JSON.stringify({ ...image, size: input.length * 2 }));
            await redis.set(`image:${image.id}:binary`, body.toString('base64'));
            const { images } = await (await list()).json();
            assert.equal(images.find(record => record.id === image.id).size, body.length);
            // PATCH's stored-size correction is exercised against its actual Lua
            // operation in lifetimes.test.mjs, rather than emulating Lua here.
        });
    }
});
