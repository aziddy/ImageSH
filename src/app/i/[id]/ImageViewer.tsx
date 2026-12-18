'use client';

import { useState } from 'react';
import { ImageOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import Logo from '@/components/Logo';

type ImageViewerProps =
    | { status: 'missing' | 'error' }
    | { status: 'found'; src: string };

function Unavailable({ kind }: { kind: 'missing' | 'error' }) {
    return (
        <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
            <ImageOff className="size-14 text-muted-foreground" strokeWidth={1.25} aria-hidden="true" />
            {kind === 'missing' ? (
                <>
                    <h1 className="text-xl leading-tight font-semibold">This image has expired</h1>
                    <p className="max-w-[36ch] text-muted-foreground">
                        Images on ImageSH are temporary. Ask the sender for a new link.
                    </p>
                </>
            ) : (
                <>
                    <h1 className="text-xl leading-tight font-semibold">This image couldn’t be loaded</h1>
                    <p className="max-w-[36ch] text-muted-foreground">
                        Check your connection and try again in a moment.
                    </p>
                    <Button variant="outline" onClick={() => window.location.reload()}>
                        Try again
                    </Button>
                </>
            )}
        </main>
    );
}

export default function ImageViewer(props: ImageViewerProps) {
    const [failed, setFailed] = useState(false);

    return (
        // The viewer is always a dark lightbox, whatever theme the admin uses.
        <div className="dark flex h-dvh flex-col bg-background text-foreground">
            <div className="flex items-center gap-2 px-4 pt-4 text-muted-foreground sm:px-6">
                <Logo className="size-[18px]" />
                <span className="text-sm font-medium">ImageSH</span>
            </div>

            {props.status !== 'found' || failed ? (
                <Unavailable kind={props.status === 'missing' ? 'missing' : 'error'} />
            ) : (
                <figure className="m-0 flex min-h-0 flex-1 items-center justify-center p-4 sm:px-6">
                    <img
                        src={props.src}
                        alt="Shared image"
                        ref={(image) => {
                            // A fast failure can precede hydration and the onError listener.
                            if (image?.complete && image.naturalWidth === 0) setFailed(true);
                        }}
                        onError={() => setFailed(true)}
                        className="size-full object-contain"
                    />
                </figure>
            )}
        </div>
    );
}
