import {
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  useEffect,
  type Dispatch,
} from 'react';
import { AlertTriangle, Loader2, Upload, XCircle } from 'lucide-react';
import { map, partition, sumBy } from 'lodash-es';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import StorageMeter from '@/components/SessionContent/StorageMeter';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { type SessionRecord } from '@/stores/sessionsStore';
import { STORAGE_FULL_ERROR, uploadPhotosForSession, type UploadResponse, type FileUploadResult } from '@/services/upload-photos';
import { usePageText } from '@/i18n/usePageText';
import { storageLimitGB } from '@/lib/constants';
import type { NewlyCreated } from '@/hooks/usePhotoSessionSubscription';

// This type should ideally be defined in a shared types file if used elsewhere
interface FileWithPreview extends File {
  preview: string;
}

interface UploadPhotosModalProps {
  isOpen: boolean;
  onClose: () => void;
  session: SessionRecord | null;
  deviceUsedBytes: number;
  createdRecordsState: {
    newlyCreated: NewlyCreated | null;
    setNewlyCreated: Dispatch<React.SetStateAction<NewlyCreated | null>>;
  }
}

const UploadPhotosModal = ({ isOpen, onClose, session, deviceUsedBytes, createdRecordsState }: UploadPhotosModalProps) => {
  const { t } = usePageText();
  const [selectedFiles, setSelectedFiles] = useState<FileWithPreview[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [quotaFailedFiles, setQuotaFailedFiles] = useState<string[]>([]);

  const FREE_TIER_QUOTA_BYTES = storageLimitGB * 1024 ** 3;
  const isStorageFull = deviceUsedBytes >= FREE_TIER_QUOTA_BYTES;
  const selectedBytes = sumBy(selectedFiles, 'size');
  const missingBytes = deviceUsedBytes + selectedBytes - FREE_TIER_QUOTA_BYTES;

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isUploading) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    let isReturning = false;
    // The back button would open the last page and stop the upload, so this goes forward again
    const handleBack = (event: Event) => {
      event.preventDefault();
      isReturning = !isReturning;
      if (isReturning) {
        window.history.forward();
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('everspass:back', handleBack);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('everspass:back', handleBack);
    };
  }, [isUploading]);

  // Clear selected files and quota errors when the modal opens or closes
  useEffect(() => {
    handleClearSelectedFiles();
    setQuotaFailedFiles([]);
  }, [isOpen]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      const files = Array.from(event.target.files);

      const filesWithPreviews: FileWithPreview[] = files.map(file =>
        Object.assign(file, {
          preview: URL.createObjectURL(file),
        })
      );

      setSelectedFiles(prevFiles => {
        const existingFileNames = new Set(prevFiles.map(file => file.name));
        const newUniqueFiles = filesWithPreviews.filter(
          file => !existingFileNames.has(file.name)
        );

        // Revoke URLs for files that are not new unique files (i.e., duplicates being replaced)
        filesWithPreviews.forEach(file => {
          if (!newUniqueFiles.includes(file)) {
            URL.revokeObjectURL(file.preview);
          }
        });

        return [...prevFiles, ...newUniqueFiles];
      });
    }
    event.target.value = ''; // Clear the input so the same file can be selected again
  };

  const handleRemoveFile = (fileName: string) => {
    setSelectedFiles(prevFiles => {
      const updatedFiles = prevFiles.filter(file => file.name !== fileName);
      const removedFile = prevFiles.find(file => file.name === fileName);
      if (removedFile) {
        URL.revokeObjectURL(removedFile.preview);
      }
      return updatedFiles;
    });
  };

  const handleClearSelectedFiles = () => {
    selectedFiles.forEach(file => URL.revokeObjectURL(file.preview));
    setIsUploading(false);
    setSelectedFiles([]);
    setUploadProgress(0);
    createdRecordsState.setNewlyCreated(null);
  };

  const handleUploadSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsUploading(true);
    setQuotaFailedFiles([]);

    if (!session?.id || selectedFiles.length === 0) {
      alert(t('Error: Album not found or no files selected.'));
      setIsUploading(false);
      return;
    }

    // Checked first, so nobody waits for a big video to upload only to have it refused
    let freeBytes = FREE_TIER_QUOTA_BYTES - deviceUsedBytes;
    const [fittingFiles, oversizedFiles] = partition(selectedFiles, ({ size }) => {
      const isFitting = size <= freeBytes;
      freeBytes -= isFitting ? size : 0;
      return isFitting;
    });

    try {
      const result: UploadResponse | undefined = await uploadPhotosForSession({
        sessionId: session.id,
        files: fittingFiles,
        onProgress: setUploadProgress,
      });

      if (result) {
        const quotaRejected = result.failed_uploads.filter(
          (f: FileUploadResult) => f.error === STORAGE_FULL_ERROR
        );
        const refusedNames = [...map(oversizedFiles, 'name'), ...map(quotaRejected, 'filename')];
        if (refusedNames.length > 0) {
          setQuotaFailedFiles(refusedNames);
        } else {
          onClose();
        }
      } else {
        alert(t('Upload failed: No response received from server.'));
      }
    } catch (error: any) {
      console.error('Error during photo upload:', error);
      alert(error.message || t('Failed to upload photos. Please try again.'));
    } finally {
      handleClearSelectedFiles();
    }
  };

  useEffect(() => {
    const newlyCreated = createdRecordsState.newlyCreated;
    if (!newlyCreated) return;

    setSelectedFiles((prevFiles) =>
      prevFiles.filter((file) => file.name !== newlyCreated.originalFilename)
    );
  }, [createdRecordsState.newlyCreated]);

  return (
    <Dialog open={isOpen}  onOpenChange={onClose}>
      <DialogContent
        hideClose={isUploading}
        className="sm:w-[calc(100%-3rem)] sm:max-w-[800px] flex flex-col max-h-[90vh]"
        onInteractOutside={e => {
          if (isUploading) e.preventDefault();
          else onClose();
        }}>
        <DialogHeader className="flex-shrink-0">
          <DialogTitle>{t('Upload to {name}', { name: session?.name || t('Album') })}</DialogTitle>
          <DialogDescription>
            {t('Select photos or videos from your device to upload to this album.')}
          </DialogDescription>
        </DialogHeader>

        {/* Pre-upload storage warning */}
        {isStorageFull ? (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-sm">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{t('Storage full. Upgrade your plan to upload more.')}</span>
          </div>
        ) : (
          <div>
            <StorageMeter usedBytes={deviceUsedBytes + selectedBytes} className="mt-0 w-full" />
            {missingBytes > 0 && (
              <p role="alert" className="mt-2 text-sm text-amber-800 dark:text-[#e3b04b]">
                {t("These need {size} MB more than you have. What doesn't fit won't be uploaded.", {
                  size: Math.ceil(missingBytes / 1024 ** 2),
                })}
              </p>
            )}
          </div>
        )}

        {/* Post-upload quota rejection errors */}
        {quotaFailedFiles.length > 0 && (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-sm">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">{t('Not enough storage space. Upgrade your plan to upload more.')}</p>
              <ul className="mt-1 list-disc list-inside space-y-0.5">
                {quotaFailedFiles.map(name => (
                  <li key={name} className="truncate">{name}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
        <form onSubmit={handleUploadSubmit} className="flex flex-col flex-grow min-h-0">
          <div className="grid gap-4 py-4 flex-shrink-0">
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              multiple
              accept="image/*,video/*"
              className="hidden"
            />
            <Button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              variant="primary-cta"
              disabled={isUploading}>
              <Upload className="mr-2 h-4 w-4" /> {t('Select Photos & Videos')}
            </Button>
          </div>

          {isUploading && (
            <div className="mb-2 flex items-center gap-2">
              <Progress value={uploadProgress} className="h-2 flex-grow" />
              <span className="text-sm text-slate-500 dark:text-slate-400 w-12 text-right">
                {Math.round(uploadProgress)}%
              </span>
            </div>
          )}

          {selectedFiles.length > 0 ? (
            <div className="flex-grow overflow-y-auto pr-2 custom-scrollbar">
              <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {selectedFiles.map(file => (
                  <div
                    key={file.name}
                    className="relative aspect-square rounded-lg overflow-hidden border border-slate-300 dark:border-slate-700">
                    {file.type.startsWith('video/') ? (
                      <div className="w-full h-full bg-slate-800 flex flex-col items-center justify-center gap-1">
                        <svg className="w-8 h-8 text-slate-400" fill="currentColor" viewBox="0 0 24 24">
                          <path d="M8 5v14l11-7z" />
                        </svg>
                        <span className="text-xs text-slate-400 px-1 truncate max-w-full">{file.name}</span>
                      </div>
                    ) : (
                      <img
                        src={file.preview}
                        alt={file.name}
                        className="w-full h-full object-cover"
                        onError={e => {
                          const target = e.target as HTMLImageElement;
                          target.onerror = null;
                          target.src = 'https://placehold.co/150x150/CCCCCC/000000?text=Error';
                          target.alt = t('Could not load {name}', { name: file.name });
                        }}
                      />
                    )}
                    <Button
                      type="button"
                      variant="destructive"
                      size="icon"
                      className="absolute top-1 right-1 h-6 w-6 rounded-full before:absolute before:-bottom-4 before:-left-4 before:-right-1 before:-top-1 before:content-['']"
                      onClick={() => handleRemoveFile(file.name)}
                      disabled={isUploading}>
                      <XCircle className="h-4 w-4" />
                      <span className="sr-only">{t('Remove photo')}</span>
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="text-center py-10 px-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 flex-grow flex items-center justify-center">
              {t('No photos selected yet.')}
            </div>
          )}

          <DialogFooter className="flex-shrink-0 pt-4 flex gap-2 justify-end">
            <DialogClose asChild>
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                disabled={isUploading}>
                {t('Cancel')}
              </Button>
            </DialogClose>

            <Button
              type="submit"
              disabled={selectedFiles.length === 0 || isUploading || isStorageFull}
              variant="primary-cta">
              {isUploading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t('Uploading...')}
                </>
              ) : (
                t(selectedFiles.length === 1 ? 'Confirm Upload ({count} file)' : 'Confirm Upload ({count} files)', {
                  count: selectedFiles.length,
                })
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default UploadPhotosModal;