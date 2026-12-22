import type { Photo } from './photos';
import { imageUrl } from './photoUrls.ts';

export const LICENSE_URL = 'https://creativecommons.org/licenses/by-nc/4.0/';

// Google matches a license to an exact image URL, so describe both the displayed thumbnail and the linked preview.
export function photoLicenseData(photos: Photo[]) {
  return photos.flatMap((photo) =>
    (['thumbnail', 'preview'] as const).map((variant) => ({
      '@context': 'https://schema.org',
      '@type': 'ImageObject',
      contentUrl: imageUrl(photo, variant),
      creator: { '@type': 'Person', name: 'Jeremy Keeler' },
      creditText: 'Jeremy Keeler',
      copyrightNotice: 'Copyright Jeremy Keeler',
      license: LICENSE_URL,
      acquireLicensePage: 'https://keeler.dev/photos/license',
    }))
  );
}
