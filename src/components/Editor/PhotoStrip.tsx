import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { EditorProject } from '@/lib/editor/storage';
import { cn } from '@/lib/utils';

interface PhotoStripProps {
  projects: EditorProject[];
  openId: string | null;
  isDisabled: boolean;
  onOpen: (id: string) => void;
  onRemove: (project: EditorProject) => void;
}

const Thumbnail = ({ thumbnail, name }: { thumbnail: Blob; name: string }) => {
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    const objectUrl = URL.createObjectURL(thumbnail);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [thumbnail]);

  return <img src={url} alt={name} className="h-16 w-16 object-cover" />;
};

const PhotoStrip = ({ projects, openId, isDisabled, onOpen, onRemove }: PhotoStripProps) => (
  <section className="space-y-2">
    <h2 className="text-xs font-medium text-slate-500 dark:text-slate-400">Saved in this browser</h2>
    {projects.length === 0 ? (
      <p className="text-sm text-slate-500 dark:text-slate-400">No saved photos yet.</p>
    ) : (
      <ul className="flex gap-2 overflow-x-auto pb-1">
        {projects.map((project) => (
          <li key={project.id} className="relative shrink-0">
            <button
              type="button"
              onClick={() => onOpen(project.id)}
              disabled={isDisabled}
              aria-current={project.id === openId}
              title={project.name}
              className={cn(
                'block overflow-hidden rounded-md border-2',
                project.id === openId ? 'border-sky-500' : 'border-transparent',
              )}
            >
              <Thumbnail thumbnail={project.thumbnail} name={project.name} />
            </button>
            <button
              type="button"
              onClick={() => onRemove(project)}
              disabled={isDisabled}
              aria-label={`Remove ${project.name}`}
              title="Remove"
              className="absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white hover:bg-red-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
    )}
  </section>
);

export default PhotoStrip;
