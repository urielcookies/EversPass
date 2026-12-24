export const downloadBlob = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Safari starts the download after the click returns, so the URL has to outlive it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

export const getEditedName = (name: string): string => `${name.replace(/\.[^.]+$/, '')}-edited.jpg`;
