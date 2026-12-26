/** What people choose on the settings page, kept on this device. A setting nobody touched has no entry. */
export const SETTING_KEYS = {
  theme: 'theme',
  text: 'everspass-text',
  motion: 'everspass-motion',
  contrast: 'everspass-contrast',
  zoom: 'everspass-zoom',
  vibration: 'everspass-vibration',
} as const;

export type Setting = keyof typeof SETTING_KEYS;

declare global {
  interface Window {
    applyPreferences?: () => void;
  }
}

/** Runs inside the page before anything is drawn, so it can't use anything from outside itself. */
const setUp = (keys: Record<Setting, string>): void => {
  if (window.applyPreferences) {
    return;
  }
  const root = document.documentElement;
  const darkDevice = window.matchMedia('(prefers-color-scheme: dark)');
  const stillDevice = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motionRules = new WeakMap<CSSMediaRule, string>();
  const NO_ZOOM = 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no';
  const ZOOM = 'width=device-width, initial-scale=1.0';
  let hasChangedMotion = false;

  const read = (setting: Setting): string | null => {
    try {
      return localStorage.getItem(keys[setting]);
    } catch {
      return null;
    }
  };

  const setMark = (name: string, value: string | null): void => {
    if (value !== null) {
      root.setAttribute(name, value);
    } else {
      root.removeAttribute(name);
    }
  };

  /** The styles already know what to do for devices that ask for less motion, so this answers that question for them. */
  const changeMotionRules = (rules: CSSRuleList, motion: string | null): void => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        const original = motionRules.get(rule) ?? rule.media.mediaText;
        if (original.includes('prefers-reduced-motion')) {
          motionRules.set(rule, original);
          const isLess = motion === 'less';
          rule.media.mediaText = motion
            ? original.replace(/\(prefers-reduced-motion(?::\s*([\w-]+))?\)/g, (_, wanted?: string) =>
                (wanted === 'no-preference') === isLess ? '(max-width: 0px)' : '(min-width: 0px)')
            : original;
        }
      }
      if ('cssRules' in rule) {
        changeMotionRules(rule.cssRules as CSSRuleList, motion);
      }
    }
  };

  const applyMotion = (): void => {
    const motion = read('motion');
    setMark('data-motion', motion);
    if (!motion && !hasChangedMotion) {
      return;
    }
    hasChangedMotion = true;
    for (const sheet of document.styleSheets) {
      try {
        changeMotionRules(sheet.cssRules, motion);
      } catch {
        // Styles from another site can't be read
      }
    }
  };

  const vibrate = typeof navigator.vibrate === 'function' ? navigator.vibrate.bind(navigator) : null;
  /** Everything that vibrates asks the browser, so turning it off here covers all of it. */
  const applyVibration = (): void => {
    // Computers have the function too, but nothing that shakes
    setMark('data-can-vibrate', vibrate && window.matchMedia('(pointer: coarse)').matches ? '' : null);
    if (vibrate) {
      const isOff = read('vibration') === 'off';
      Object.defineProperty(navigator, 'vibrate', { configurable: true, value: isOff ? () => false : vibrate });
    }
  };

  /** Fills in the settings page, if that's the one that is open. */
  const showChoices = (): void => {
    const motion = read('motion');
    const choices: Record<Setting, string> = {
      theme: read('theme') ?? 'dark',
      text: read('text') ?? 'normal',
      motion: motion ?? (stillDevice.matches ? 'less' : 'full'),
      contrast: read('contrast') ?? 'normal',
      zoom: read('zoom') ?? 'off',
      vibration: read('vibration') ?? 'on',
    };
    document.querySelectorAll<HTMLInputElement>('input[data-setting]').forEach((input) => {
      input.checked = choices[input.dataset.setting as Setting] === input.value;
    });
  };

  const apply = (): void => {
    const theme = read('theme');
    const isDark = theme === 'system' ? darkDevice.matches : theme !== 'light';
    root.classList.toggle('dark', isDark);
    root.classList.toggle('light', !isDark);
    setMark('data-text', read('text'));
    setMark('data-contrast', read('contrast'));
    applyMotion();
    applyVibration();
    // The editors zoom the photo with the same gesture
    const isEditor = /^(\/es)?\/(video-)?editor(\/|$)/.test(location.pathname);
    const content = read('zoom') === 'on' && !isEditor ? ZOOM : NO_ZOOM;
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (viewport && viewport.content !== content) {
      viewport.content = content;
    }
    showChoices();
  };

  window.applyPreferences = apply;
  // Moving to another page takes these marks off again
  document.addEventListener('astro:after-swap', apply);
  // Parts of the app bring their styles along when they open
  document.addEventListener('load', ({ target }) => {
    if (target instanceof HTMLLinkElement && target.rel === 'stylesheet') {
      applyMotion();
    }
  }, true);
  // Changed in another tab, or on the page before this one
  window.addEventListener('storage', apply);
  window.addEventListener('pageshow', ({ persisted }) => {
    if (persisted) {
      apply();
    }
  });
  darkDevice.addEventListener('change', apply);
  stillDevice.addEventListener('change', apply);
  apply();
};

/** For the top of every page. */
export const PREFERENCES_SCRIPT = `(${setUp.toString()})(${JSON.stringify(SETTING_KEYS)});`;

/** Follows the device until someone chooses for themselves. */
export const prefersLessMotion = (): boolean => {
  const { motion } = document.documentElement.dataset;
  return motion ? motion === 'less' : window.matchMedia('(prefers-reduced-motion: reduce)').matches;
};
