export interface ImageRenderOptions {
  src: string;
  isBlobUrl?: boolean;
  fit?: 'contain' | 'cover' | 'fill';
  alt?: string;
}

/**
 * Lightweight leak-free image zone renderer with blob URL tracking.
 */
export class ImageZoneRenderer {
  private readonly activeBlobUrls = new Map<string, string>();

  mount(container: HTMLElement | null, zoneId: string, opts: ImageRenderOptions): HTMLImageElement {
    this.release(zoneId);
    const img = document.createElement('img');
    img.src = opts.src;
    img.alt = opts.alt ?? '';
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = opts.fit ?? 'cover';
    img.style.display = 'block';

    if (opts.isBlobUrl) {
      this.activeBlobUrls.set(zoneId, opts.src);
    }

    if (container) {
      container.innerHTML = '';
      container.appendChild(img);
    }
    return img;
  }

  release(zoneId: string): void {
    const prev = this.activeBlobUrls.get(zoneId);
    if (prev && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(prev);
      } catch {
        // Ignore
      }
    }
    this.activeBlobUrls.delete(zoneId);
  }

  disposeAll(): void {
    for (const id of [...this.activeBlobUrls.keys()]) {
      this.release(id);
    }
  }
}
