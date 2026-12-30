import { useState } from 'react';
import { RotateCw, X } from 'lucide-react';
import { ImageLightboxModal } from '@/components/shared/image-lightbox-modal';
import type { AttachedChatImage } from '@/lib/chat/chat.types';

interface ChatImagePreviewProps {
  image: AttachedChatImage;
  onRetakeChart?: () => void;
  onRemove: () => void;
}

export function ChatImagePreview({ image, onRetakeChart, onRemove }: ChatImagePreviewProps) {
  const [zoomOpen, setZoomOpen] = useState(false);

  return (
    <>
      <div className="mb-1.5 flex items-center justify-between gap-2 rounded-[4px] border border-line-focus bg-surface px-1.5 py-1">
        <button
          type="button"
          onClick={() => setZoomOpen(true)}
          title="Click to inspect full snapshot preview"
          className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
        >
          <img
            src={image.dataUrl}
            alt={image.name}
            className="h-10 w-[72px] shrink-0 rounded-[3px] border border-line bg-void object-cover transition-colors hover:border-white/60"
          />
          <div className="min-w-0">
            <div className="truncate font-num text-[9.5px] font-medium text-ink">{image.name}</div>
            <div className="font-num text-[8.5px] text-ink-muted">
              {image.width && image.height
                ? `${image.width}×${image.height} · Click to preview`
                : 'Click to preview'}
            </div>
          </div>
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          {image.source === 'chart' && onRetakeChart && (
            <button
              type="button"
              title="Retake chart snapshot from current view"
              onClick={onRetakeChart}
              className="flex h-5 w-5 items-center justify-center rounded-[3px] text-ink-muted hover:bg-hover hover:text-ink cursor-pointer"
            >
              <RotateCw className="h-2.5 w-2.5" />
            </button>
          )}
          <button
            type="button"
            title="Remove attached image"
            onClick={() => { setZoomOpen(false); onRemove(); }}
            className="flex h-5 w-5 items-center justify-center rounded-[3px] text-ink-muted hover:bg-bear/15 hover:text-bear-bright cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      <ImageLightboxModal
        image={zoomOpen ? {
          src: image.dataUrl,
          title: image.name,
          subtitle: image.width && image.height ? `${image.width}×${image.height}` : undefined,
        } : null}
        onClose={() => setZoomOpen(false)}
      />
    </>
  );
}
