import { getBasePath } from '@/i18n';
import { signInAppearance } from '@/lib/signInAppearance';

declare global {
  interface Window {
    processURLDataAndSave?: () => boolean;
  }
}

const OPEN_PAGES = ['/', '/pricing', '/how-to-use', '/faq', '/privacy', '/terms', '/editor', '/video-editor', '/settings', '/albums/gone'];

/** Pages that work the same with or without an account, so logged-in visitors can stay on them. */
const isOpenPage = (): boolean => {
  const path = getBasePath(window.location.pathname).replace(/(.)\/+$/, '$1');
  return !window.location.hostname.startsWith('app.') && OPEN_PAGES.includes(path);
};

/** This is asked again on every page, and someone who is already with their albums has nowhere to go. */
const isAccountPage = (): boolean => /^\/app(\/|$)/.test(window.location.pathname);

function waitForClerkFullyLoaded(callback: () => void, maxWait: number = 10000): void {
  const startTime = Date.now();
  
  function check() {
    // Check multiple indicators that Clerk is truly ready
    const clerkLoaded = window.Clerk && window.Clerk.loaded;
    const clerkUser = window.Clerk?.user !== undefined; // undefined means not checked yet, null means checked and no user
    const clerkSession = window.Clerk?.session !== undefined;
    
    if (clerkLoaded && (clerkUser || clerkSession)) {
      console.log('Clerk fully loaded and user state determined');
      callback();
    } else if (Date.now() - startTime < maxWait) {
      setTimeout(check, 200); // Check less frequently to give Clerk more time
    } else {
      console.log('Clerk took too long to fully load, proceeding anyway');
      callback();
    }
  }
  
  check();
}

async function checkUserAndRedirect(): Promise<void> {
  try {
    if (!window.Clerk) {
      console.log('Clerk not available');
      return;
    }

    // Ensure Clerk is fully loaded before checking auth status
    await window.Clerk.load();
    
    // Wait a tiny bit more to ensure everything is settled
    await new Promise(resolve => setTimeout(resolve, 300));
    
    const user = window.Clerk.user;
    const session = window.Clerk.session;
    
    console.log('Clerk check - User:', user, 'Session:', session);

    if (user && session) {
      handleAuthenticatedUser();
    } else {
      console.log('User not authenticated, staying on current page');
      askToLogIn();
    }
  } catch (e) {
    console.error('Error loading Clerk user:', e);
  }
}

/** The album that someone opened a link to without being logged in, for example from an email. */
let askedAlbum: string | null = null;

/** Read right away, because the albums page clears its address. */
function takeAskedAlbum(): void {
  const { pathname, search } = window.location;
  const albumId = new URLSearchParams(search).get('album');
  askedAlbum = getBasePath(pathname) === '/albums' && albumId && /^[\w-]+$/.test(albumId) ? albumId : null;
}

function askToLogIn(): void {
  if (!askedAlbum) {
    return;
  }
  const albumPath = `/app/albums/photos/${askedAlbum}`;
  askedAlbum = null;
  window.Clerk?.openSignIn({ fallbackRedirectUrl: albumPath, signUpFallbackRedirectUrl: albumPath, appearance: signInAppearance });
}

function handleAuthenticatedUser(): void {
  const pathname: string = window.location.pathname;
  const urlParams = new URLSearchParams(window.location.search);
  
  // Check if this is a shareable photos link with data
  if (pathname.includes('/albums/photos') && urlParams.has('data')) {
    const encryptedValue = urlParams.get('data');
    
    // Handle potential null value
    if (!encryptedValue) {
      console.error('Data parameter is empty');
      return;
    }
    
    console.log('Detected shareable photos link - redirecting to app with data');
    
    // URL encode the encrypted value to prevent corruption
    const encodedValue = encodeURIComponent(encryptedValue);
    const redirectUrl = `/app/albums/invited?data=${encodedValue}`;
    
    console.log('Redirect URL:', redirectUrl);
    window.location.href = redirectUrl;
    return;
  }
  
  if (isOpenPage() || isAccountPage()) {
    return;
  }
  
  // For all other authenticated cases, redirect to /app
  console.log('Redirecting authenticated user to /app');
  window.location.href = '/app';
}

export function initClerkRedirect(): void {
  takeAskedAlbum();
  // Wait for Clerk to be truly ready (including the dev warning you see)
  waitForClerkFullyLoaded(checkUserAndRedirect);
  // Moving between pages doesn't run this script again
  document.addEventListener('astro:after-swap', checkUserAndRedirect);
}
