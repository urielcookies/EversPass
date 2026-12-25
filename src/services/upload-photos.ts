import axios from 'axios';
import { last, sumBy } from 'lodash-es';
import { getAlbumHeaders } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';

/** What the backend answers when an album's owner has no room left. */
const STORAGE_FULL_ERROR = 'Storage quota exceeded';

interface FileUploadResult {
  filename: string;
  record_id?: string;
  record_data?: any;
  error?: string;
  details?: any;
  status_code?: number;
  reason?: string;
  quota_bytes?: number;
  used_bytes?: number;
  file_size_bytes?: number;
}

interface UploadResponse {
  message: string;
  total_files_processed: number;
  successful_uploads_count: number;
  successful_uploads: FileUploadResult[];
  failed_uploads_count: number;
  failed_uploads: FileUploadResult[];
  skipped_uploads_count: number;
  skipped_uploads: FileUploadResult[];
}

interface UploadPhotosParams {
  sessionId: string;
  files: File[];
  /** Told how much has been sent so far, from 0 to 100. */
  onProgress?: (percent: number) => void;
}

const uploadFile = async (
  sessionId: string,
  file: File,
  onSent: (bytes: number) => void,
): Promise<UploadResponse> => {
  const formData = new FormData();
  formData.append('image', file);

  try {
    const response = await axios.post<UploadResponse>(
      `${BACKEND_API}/upload-photos/${sessionId}`,
      formData,
      { headers: getAlbumHeaders(sessionId), onUploadProgress: ({ loaded }) => onSent(Math.min(loaded, file.size)) },
    );
    return response.data;
  } catch (error) {
    const data: Partial<UploadResponse> | undefined = axios.isAxiosError(error) ? error.response?.data : undefined;
    console.error('Failed to upload a photo:', data ?? error);
    // The backend refused this file, but the others can still go through
    if (data?.failed_uploads?.length) {
      return {
        message: data.message ?? '',
        total_files_processed: 1,
        successful_uploads_count: 0,
        successful_uploads: [],
        failed_uploads_count: data.failed_uploads.length,
        failed_uploads: data.failed_uploads,
        skipped_uploads_count: 0,
        skipped_uploads: [],
      };
    }
    throw new Error(data?.message || (error instanceof Error ? error.message : 'An unexpected network error occurred.'));
  }
};

/** Sends one file at a time, because the server cuts off a request that takes too long, like many videos at once. */
const uploadPhotosForSession = async ({ sessionId, files, onProgress }: UploadPhotosParams): Promise<UploadResponse> => {
  const totalBytes = sumBy(files, 'size') || 1;
  const responses: UploadResponse[] = [];
  let sentBytes = 0;

  for (const file of files) {
    const response = await uploadFile(sessionId, file, (bytes) =>
      // Still being saved after it's all sent, so it isn't done yet
      onProgress?.(Math.min(((sentBytes + bytes) / totalBytes) * 100, 99)),
    );
    responses.push(response);
    sentBytes += file.size;
    onProgress?.((sentBytes / totalBytes) * 100);
  }

  const successful = responses.flatMap((response) => response.successful_uploads);
  const failed = responses.flatMap((response) => response.failed_uploads);
  const skipped = responses.flatMap((response) => response.skipped_uploads);
  const message = last(responses)?.message ?? '';
  if (!successful.length && !skipped.length && failed.some(({ error }) => error !== STORAGE_FULL_ERROR)) {
    throw new Error(message || 'An error occurred during upload processing.');
  }
  return {
    message,
    total_files_processed: files.length,
    successful_uploads_count: successful.length,
    successful_uploads: successful,
    failed_uploads_count: failed.length,
    failed_uploads: failed,
    skipped_uploads_count: skipped.length,
    skipped_uploads: skipped,
  };
};

export { STORAGE_FULL_ERROR, uploadPhotosForSession };
export type { FileUploadResult, UploadResponse, UploadPhotosParams };