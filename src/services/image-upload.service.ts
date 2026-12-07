import { apiClient, ApiError, UPLOAD_REQUEST_TIMEOUT_MS } from './api-client';

const DIRECT_UPLOAD_TIMEOUT_MS = UPLOAD_REQUEST_TIMEOUT_MS || 60000;

async function putDirectUploadWithTimeout(
  uploadUrl: string,
  contentType: string,
  body: Blob | ArrayBuffer,
  timeoutMs: number = DIRECT_UPLOAD_TIMEOUT_MS,
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  if (controller && timeoutMs > 0 && Number.isFinite(timeoutMs)) {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  try {
    return await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
      },
      body,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (err) {
    if (timedOut) {
      if (typeof ApiError === 'function') {
        throw new ApiError(
          408,
          'REQUEST_TIMEOUT',
          'Image upload timed out. Please check your connection and try again.',
        );
      }
      const timeoutError = new Error(
        'Image upload timed out. Please check your connection and try again.',
        { cause: err },
      );
      throw timeoutError;
    }
    throw err;
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}

export interface SelectedMedicineImage {
  uri: string;
  base64?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  width?: number | null;
  height?: number | null;
}

export interface PresignedUploadResponse {
  uploadUrl: string;
  objectKey: string;
  publicUrl: string;
}

/**
 * Helper to convert local image asset (URI/base64) into an uploadable binary Body/Blob.
 * On React Native / Android, fetch(file:// or content://) may throw 'Failed to fetch'
 * or network request failed depending on engine configuration.
 * This helper tries fetch -> base64 decode -> XHR blob response.
 */
async function getImageUploadBody(
  image: SelectedMedicineImage,
  _contentType: string,
): Promise<Blob | ArrayBuffer> {
  // Attempt 1 (preferred, OPT-05): native fetch(image.uri).blob() avoids blocking the
  // JS thread with synchronous atob + byte-by-byte Uint8Array loops for large photos.
  if (image.uri) {
    try {
      const fileResponse = await fetch(image.uri);
      if (fileResponse.ok || fileResponse.status === 0) {
        const blob = await fileResponse.blob();
        if (blob && blob.size > 0) {
          return blob;
        }
      }
    } catch {
      // Fall back to base64 or XHR below
    }
  }

  // Attempt 2: Decode base64 fallback when file URI fetch is unavailable
  if (image.base64) {
    try {
      const binaryString = atob(image.base64);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      return bytes.buffer as ArrayBuffer;
    } catch {
      // Fall back to XHR blob loading
    }
  }

  // Attempt 3: XMLHttpRequest blob loading (standard React Native file URI reader)
  return new Promise<Blob>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.onload = () => {
      if (xhr.status === 200 || xhr.status === 0) {
        resolve(xhr.response);
      } else {
        reject(new Error(`Failed to read image via XHR with status ${xhr.status}`));
      }
    };
    xhr.onerror = () => {
      reject(new Error('Failed to read image file from local storage'));
    };
    xhr.responseType = 'blob';
    xhr.open('GET', image.uri, true);
    xhr.send(null);
  });
}

/**
 * Uploads a locally selected medicine packaging image directly to Cloudflare R2
 * via a backend-generated presigned upload URL.
 */
export const uploadMedicinePackagingImage = async (
  image: SelectedMedicineImage,
): Promise<{ publicUrl: string; objectKey: string }> => {
  const contentType = (image.mimeType || 'image/jpeg').toLowerCase().trim();

  // 1. Request presigned upload URL from backend
  const presignedData = await apiClient.post<PresignedUploadResponse>(
    '/uploads/medicine-image',
    {
      contentType,
      fileSize: image.fileSize || undefined,
      fileName: image.fileName || undefined,
    },
  );

  if (!presignedData || !presignedData.uploadUrl || !presignedData.publicUrl) {
    throw new Error('Invalid presigned upload response from server');
  }

  // 2. Read local binary body
  const body = await getImageUploadBody(image, contentType);

  // 3. Upload directly to Cloudflare R2 with upload timeout
  const uploadResponse = await putDirectUploadWithTimeout(
    presignedData.uploadUrl,
    contentType,
    body,
  );

  if (!uploadResponse.ok) {
    throw new Error(
      `Direct upload to storage failed with status ${uploadResponse.status}`,
    );
  }

  return {
    publicUrl: presignedData.publicUrl,
    objectKey: presignedData.objectKey,
  };
};

export const uploadProfileImage = async (
  image: SelectedMedicineImage,
): Promise<{ publicUrl: string; objectKey: string }> => {
  const contentType = (image.mimeType || 'image/jpeg').toLowerCase().trim();

  // 1. Request presigned upload URL for profile image from backend
  const presignedData = await apiClient.post<PresignedUploadResponse>(
    '/uploads/profile-image',
    {
      contentType,
      fileSize: image.fileSize || undefined,
      fileName: image.fileName || undefined,
    },
  );

  if (!presignedData || !presignedData.uploadUrl || !presignedData.publicUrl) {
    throw new Error('Invalid presigned upload response from server');
  }

  // 2. Read local binary body
  const body = await getImageUploadBody(image, contentType);

  // 3. Upload directly to Cloudflare R2 with upload timeout
  const uploadResponse = await putDirectUploadWithTimeout(
    presignedData.uploadUrl,
    contentType,
    body,
  );

  if (!uploadResponse.ok) {
    throw new Error(
      `Direct upload to storage failed with status ${uploadResponse.status}`,
    );
  }

  return {
    publicUrl: presignedData.publicUrl,
    objectKey: presignedData.objectKey,
  };
};

export const cleanupMedicinePackagingImage = async (options: {
  objectKey?: string;
  publicUrl?: string;
}): Promise<void> => {
  if (!options.objectKey && !options.publicUrl) return;

  try {
    await apiClient.post('/uploads/cleanup', {
      objectKey: options.objectKey,
      publicUrl: options.publicUrl,
    });
  } catch (err) {
    // Safe client cleanup failure suppression
    console.warn('Failed to clean up uploaded image:', err);
  }
};

