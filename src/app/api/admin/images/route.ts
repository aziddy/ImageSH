import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import getRedis, { getBufferByteLength } from '@/lib/redis';

export async function GET() {
    try {
        // Check authentication
        const session = await getServerSession(authOptions);
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        // Get Redis client
        const redis = await getRedis();

        // Get all image keys
        const keys = await redis.keys('image:*:data');

        // Fetch image data for each key
        const images = [];
        for (const key of keys) {
            const data = await redis.get(key);
            if (!data) continue;
            let image;
            try {
                image = JSON.parse(data);
            } catch (parseError) {
                console.error(`Failed to parse image data for key ${key}:`, parseError);
                continue;
            }
            if (!image || typeof image !== 'object' || !image.id) {
                console.warn(`Invalid image data structure for key ${key}`);
                continue;
            }
            // A failed Redis read must not silently remove an upload from the list.
            // Older metadata sometimes recorded the original upload size.
            const size = await getBufferByteLength(`image:${image.id}:binary`);
            if (size !== null) images.push({ ...image, size });
        }

        // Sort by upload date (newest first)
        images.sort((a, b) => {
            const dateA = a.uploadedAt ? new Date(a.uploadedAt).getTime() : 0;
            const dateB = b.uploadedAt ? new Date(b.uploadedAt).getTime() : 0;
            return dateB - dateA;
        });

        return NextResponse.json({ images }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch (error) {
        console.error('List images error:', error);
        return NextResponse.json(
            { error: 'Failed to list images' },
            { status: 500 }
        );
    }
}
