import axios from 'axios';
import { getAlbumHeaders } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';

/** What the backend answers when an album's owner has no room left. */
const STORAGE_FULL_ERROR = 'Storage quota exceeded';
const UNSUPPORTED_ERROR = 'Unsupported file type';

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

/**
 * What happened to one photo. Only "unreachable" says nothing about the photo itself, so it is always worth another try.
 */
type SendResult =
  | { status: 'added' | 'exists'; recordId?: string }
  | { status: 'full' | 'refused' | 'gone' | 'broken' | 'unreachable' };

interface SendPhotoParams {
  sessionId: string;
  file: Blob;
  name: string;
  signal: AbortSignal;
  onSent: (bytes: number) => void;
}

const SERVER_AWAY = [408, 429, 502, 503, 504];

/** Sends one photo and says how it went instead of throwing, so an upload can decide what to do next. */
const sendPhoto = async ({ sessionId, file, name, signal, onSent }: SendPhotoParams): Promise<SendResult> => {
  const formData = new FormData();
  formData.append('image', file, name);
  try {
    // Every answer is read the same way, since a refused photo comes with an error code
    const { status, data } = await axios.post<Partial<UploadResponse>>(
      `${BACKEND_API}/upload-photos/${sessionId}`,
      formData,
      {
        headers: getAlbumHeaders(sessionId),
        signal,
        validateStatus: () => true,
        onUploadProgress: ({ loaded }) => onSent(loaded),
      },
    );
    const added = data?.successful_uploads?.[0];
    if (added) {
      return { status: 'added', recordId: added.record_id };
    }
    const skipped = data?.skipped_uploads?.[0];
    if (skipped) {
      return { status: 'exists', recordId: skipped.record_id };
    }
    const error = data?.failed_uploads?.[0]?.error;
    if (error === STORAGE_FULL_ERROR) {
      return { status: 'full' };
    }
    if (error === UNSUPPORTED_ERROR || status === 413) {
      return { status: 'refused' };
    }
    if (status === 403 || status === 404 || data?.message?.includes('session not found')) {
      return { status: 'gone' };
    }
    return { status: SERVER_AWAY.includes(status) ? 'unreachable' : 'broken' };
  } catch {
    return { status: 'unreachable' };
  }
};

export { sendPhoto };
export type { FileUploadResult, SendResult, UploadResponse };
