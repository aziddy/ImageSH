import type { ImageData } from '@/lib/format';

const IMAGE_EXTENSION = /\.(jpe?g|png|gif|webp)$/i;

export function downloadNameFor(image: ImageData): string {
    const subtype = image.mimeType?.split('/')[1] || 'png';
    const extension = subtype === 'jpeg' ? 'jpg' : subtype;
    const base = (image.displayName || image.originalName || 'image').replace(IMAGE_EXTENSION, '').trim();
    // Bound the header even for long custom names, without splitting a Unicode character.
    const stem = Array.from(base).slice(0, 200).join('') || 'image';
    return `${stem}.${extension}`.replace(/[\p{Cc}\p{Cs}\\/]/gu, '_');
}

export function inlineDispositionFor(image: ImageData): string {
    const name = downloadNameFor(image);
    // Raw Unicode (including the narrow space before AM/PM in iOS screenshot
    // names) can make Response construction throw. Keep both parameters ASCII.
    const fallback = name.replace(/\s/g, ' ').replace(/[^\x20-\x7e]|["%]/gu, '_');
    const disposition = `inline; filename="${fallback}"`;
    if (name === fallback) return disposition;

    const encoded = encodeURIComponent(name).replace(/['()*]/g, char =>
        '%' + char.charCodeAt(0).toString(16).toUpperCase()
    );
    return `${disposition}; filename*=UTF-8''${encoded}`;
}
