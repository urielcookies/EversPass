import { ClerkProvider, useUser } from '@clerk/clerk-react'
import { createRoute, createRootRoute, createRouter, RouterProvider, Outlet, useLocation, lazyRouteComponent } from '@tanstack/react-router';
import LoadFailed from '@/components/LoadFailed';
import NotFoundPage from '@/components/NotFound';
import { useEffect, useState, type ComponentProps } from 'react';
import { usePageText } from '@/i18n/usePageText';
import { SITE_URL } from '@/lib/constants';
import { includes } from 'lodash-es';

// Import page components
import Home from '@/components/SPA/pages/Home';
import Photos from '@/components/SPA/pages/Photos';
import Dashboard from '@/components/SPA/pages/Dashboard';
import Settings from '@/components/SPA/pages/Settings';
import SignIn from '@/components/SPA/pages/SignIn';
import SignUp from '@/components/SPA/pages/SignUp';

const Root = () => {
  const { isSignedIn, isLoaded } = useUser();
  const { pathname } = useLocation();

  const isPublic = includes(['/signin', '/signup', '/editor', '/es/editor', '/video-editor', '/es/video-editor'], pathname);

  useEffect(() => {
    if (isLoaded && !isSignedIn && !isPublic) {
      window.location.href = SITE_URL;
    }
  }, [isLoaded]);

  // The page shows its ghost while there is nothing here
  if (!isLoaded && !isPublic) {
    return null;
  }

  return (
    <>
      <Outlet />
    </>
  )
};

const rootRoute = createRootRoute({ component: Root, notFoundComponent: NotFoundPage });

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: Home,
});

const photoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/albums/photos/$sessionId',
  component: Photos,
});

const dashboardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/dashboard',
  component: Dashboard,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: Settings,
});

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/signin',
  component: SignIn,
});

const signUpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/signup',
  component: SignUp,
});

const Editor = lazyRouteComponent(() => import('@/components/SPA/pages/Editor'));

const editorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/editor',
  component: Editor,
});

const spanishEditorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/es/editor',
  component: Editor,
});

const VideoEditor = lazyRouteComponent(() => import('@/components/SPA/pages/VideoEditor'));

const videoEditorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/video-editor',
  component: VideoEditor,
});

const spanishVideoEditorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/es/video-editor',
  component: VideoEditor,
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  photoRoute,
  dashboardRoute,
  settingsRoute,
  signInRoute,
  signUpRoute,
  editorRoute,
  spanishEditorRoute,
  videoEditorRoute,
  spanishVideoEditorRoute,
]);

const PageFailed = () => (
  <LoadFailed message="This page couldn't be loaded. Check your connection and try again." onRetry={() => window.location.reload()} />
);

const router = createRouter({ routeTree, defaultErrorComponent: PageFailed });
const PUBLISHABLE_KEY = import.meta.env.PUBLIC_CLERK_PUBLISHABLE_KEY

if (!PUBLISHABLE_KEY) {
  throw new Error("Missing Clerk publishable key");
}

const App = () => {
  const { lang } = usePageText();
  const [localization, setLocalization] = useState<ComponentProps<typeof ClerkProvider>['localization']>();

  useEffect(() => {
    if (lang === 'en') {
      setLocalization(undefined);
      return;
    }
    let isCurrent = true;
    void import('@clerk/localizations/es-MX').then(({ esMX }) => {
      if (isCurrent) {
        setLocalization(esMX);
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [lang]);

  return (
    <ClerkProvider publishableKey={PUBLISHABLE_KEY} localization={localization}>
      <RouterProvider router={router} />
    </ClerkProvider>
  );
}

export default App;