import type { Photo } from './photos';

export function imageUrl(photo: Photo, variant: 'original' | 'thumbnail' | 'preview') {
  const format = photo[variant].format;
  const extension = format === 'jpeg' ? 'jpg' : format;
  return `https://images.keeler.dev/photos/${photo.id}/${variant}.${extension}`;
}

export function downloadName(url: string) {
  // The final two path segments are the content ID and the image variant.
  const parts = new URL(url).pathname.split('/');
  return parts.slice(-2).join('-');
}
