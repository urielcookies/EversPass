import { useEffect, useState } from 'react';
import type { User } from '@/types/user';

/** Clerk leaves the time of the last login here, or 0 after logging out. */
const LOGIN_COOKIE = /(?:^|;\s*)__client_uat(?:_[^=;]+)?=[1-9]/;
const CHECK_MS = 100;
/** Without an answer by then, the page works as it does for a guest. */
const MAX_WAIT_MS = 10000;

/**
 * Guest pages send people with an account to their own page, but only once Clerk has loaded.
 * True until then, so they don't see the guest page for a moment first.
 */
const useIsFindingAccount = (user?: User | null): boolean => {
  const [isFinding, setIsFinding] = useState(() => !user && LOGIN_COOKIE.test(document.cookie));

  useEffect(() => {
    if (!isFinding) {
      return;
    }
    const startedAt = Date.now();
    const timer = setInterval(() => {
      // The login can be over even though the cookie is still there
      const isLoggedOut = window.Clerk?.loaded && !window.Clerk.user;
      if (isLoggedOut || Date.now() - startedAt > MAX_WAIT_MS) {
        setIsFinding(false);
      }
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, [isFinding]);

  return isFinding;
};

export default useIsFindingAccount;
