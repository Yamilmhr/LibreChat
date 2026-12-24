import type { SerializableNode } from '../richtext';
import { imageUrl } from '../richtext';

export type Picture = {
  type: 'png' | 'jpg' | 'gif';
  data: ArrayBuffer;
  width: number;
  height: number;
};

const TIMEOUT_MS = 10_000;
const NATIVE: Record<string, Picture['type']> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
};

function collectUrls(nodes: readonly SerializableNode[], urls: Set<string>): Set<string> {
  for (const node of nodes) {
    if (node.type === 'image' || node.type === 'definition') {
      urls.add(node.url);
    } else if ('children' in node) {
      collectUrls(node.children, urls);
    }
  }
  return urls;
}

/** Word cannot draw WebP or AVIF in every version, so anything it may not know becomes PNG. */
async function toPng(bitmap: ImageBitmap): Promise<ArrayBuffer> {
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) {
    throw new Error('Image could not be converted');
  }
  return blob.arrayBuffer();
}

async function load(url: string): Promise<Picture> {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error('Image is unavailable');
  }
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  try {
    const { width, height } = bitmap;
    const type = NATIVE[blob.type];
    return type
      ? { type, data: await blob.arrayBuffer(), width, height }
      : { type: 'png', data: await toPng(bitmap), width, height };
  } finally {
    bitmap.close();
  }
}

/**
 * The pictures a document shows, by the URL it names them with. One that cannot be read, such as
 * a remote image its host does not share, is left out, and the document links to it instead.
 */
export async function loadPictures(
  nodes: readonly SerializableNode[],
): Promise<Map<string, Picture>> {
  const pictures = new Map<string, Picture>();
  await Promise.all(
    [...collectUrls(nodes, new Set())].map(async (url) => {
      if (!/\.(?:png|jpe?g|gif|webp|avif|bmp)(?:[?#]|$)|^data:image\/|\/images\//i.test(url)) {
        return;
      }
      try {
        pictures.set(url, await load(url.startsWith('data:') ? url : imageUrl(url)));
      } catch {
        /* The document falls back to a link. */
      }
    }),
  );
  return pictures;
}
