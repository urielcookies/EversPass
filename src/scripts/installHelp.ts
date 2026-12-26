type InstallGuide = 'iphone' | 'iphone-26' | 'apple' | 'android';

const findInstallGuide = (): InstallGuide => {
  const { userAgent } = navigator;
  if (/Android/.test(userAgent)) {
    return 'android';
  }
  // Only Safari has a Version. Its iPhone menus moved in 26, and again in 27.
  const version = Number(/iPhone.*Version\/(\d+)/.exec(userAgent)?.[1] ?? 0);
  if (version >= 27) {
    return 'iphone';
  }
  return version === 26 ? 'iphone-26' : 'apple';
};

/** Shows how to install by hand, with only the steps for this browser. */
export const showInstallHelp = (): void => {
  const help = document.querySelector<HTMLDialogElement>('#install-help');
  const guide = findInstallGuide();
  help?.querySelectorAll<HTMLElement>('[data-guides]').forEach((step) => {
    step.hidden = !step.dataset.guides?.split(' ').includes(guide);
  });
  help?.showModal();
};
