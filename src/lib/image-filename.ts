import type { ImageData } from '@/lib/format';

const EXTENSIONS: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
};

// Public links never reveal the image's name, so a saved copy gets a generic one.
export function inlineDispositionFor(image: Pick<ImageData, 'mimeType'>): string {
    const extension = EXTENSIONS[image.mimeType ?? ''] ?? 'png';
    return `inline; filename="image.${extension}"`;
}
