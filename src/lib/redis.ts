import { createClient } from 'redis';
import type { ImageData } from '@/lib/format';

let redisClient: ReturnType<typeof createClient> | null = null;
const BINARY_PREFIX = 'BINARY:';

/*
	Lazy Initizalization, because NextJS Build Process Runs 
	Modules before Whole App is Ready
*/
const getRedisClient = () => {
	if (!redisClient) {
		redisClient = createClient({
			url: process.env.REDIS_URL || 'redis://localhost:6384',
			password: process.env.REDIS_PASSWORD,
			socket: {
				reconnectStrategy: (retries) => {
					if (retries > 10) {
						console.error('Redis connection failed after 10 retries');
						return new Error('Redis connection failed');
					}
					return Math.min(retries * 100, 3000);
				}
			}
		});

		redisClient.on('error', (err) => console.error('Redis Client Error', err));
	}
	return redisClient;
};

// Ensure connection is established
const connectRedis = async () => {
	if (!process.env.REDIS_PASSWORD) {
		throw new Error('REDIS_PASSWORD environment variable is not set');
	}

	const client = getRedisClient();
	if (!client.isOpen) {
		await client.connect();
	}
	return client;
};

// Publish both keys together so readers never see an upload in progress.
export const saveImage = async (image: ImageData, buffer: Buffer) => {
	const client = await connectRedis();
	const expiration = { type: 'PXAT' as const, value: Date.parse(image.expiresAt) };
	await client.multi()
		.set(`image:${image.id}:binary`, BINARY_PREFIX + buffer.toString('base64'), { expiration })
		.set(`image:${image.id}:data`, JSON.stringify(image), { expiration })
		.execTyped();
};

// Measure decoded file bytes, excluding Redis's base64/prefix overhead. Only the
// length and a few characters cross the network, even for large image libraries.
export const getBufferByteLength = async (key: string): Promise<number | null> => {
	const client = await connectRedis();
	const [length, prefix, suffix] = await client.multi()
		.strLen(key)
		.getRange(key, 0, BINARY_PREFIX.length - 1)
		.getRange(key, -2, -1)
		.execTyped();
	if (length === 0) return null;
	const encodedLength = Number(length) - (prefix === BINARY_PREFIX ? BINARY_PREFIX.length : 0);
	const padding = String(suffix).endsWith('==') ? 2 : String(suffix).endsWith('=') ? 1 : 0;
	return Math.floor(encodedLength * 3 / 4) - padding;
};

// Only a missing key means the image is gone. Let storage failures reach the route.
export const getBuffer = async (key: string): Promise<Buffer | null> => {
	const client = await connectRedis();
	const result = await client.get(key);
	if (!result) return null;
	if (Buffer.isBuffer(result)) return result;
	// Legacy values contain the same base64 data without the prefix.
	const base64 = result.startsWith(BINARY_PREFIX) ? result.slice(BINARY_PREFIX.length) : result;
	return Buffer.from(base64, 'base64');
};

// Export a function that ensures connection
export default async function getRedis() {
	return await connectRedis();
}
