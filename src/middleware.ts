import { clerkMiddleware, createRouteMatcher } from '@clerk/astro/server'
import { getAccountLang, LANG_COOKIE, localizePath } from './i18n'
import { SITE_URL } from './lib/constants'

const isProtectedRoute = createRouteMatcher(['/app(.*)'])
/** One album of an account, like the emails link to. */
const ALBUM_PATH = /^\/app\/albums\/photos\/([\w-]+)\/?$/
const isPublicRoute = createRouteMatcher(['/', '/sessions(.*)', '/pricing(.*)']) // this wont work since theyre all static

export const onRequest = clerkMiddleware((auth, context) => {
  const { userId } = auth()
  
  // // If user is authenticated and on a public route, redirect to /app.       // this wont work since theyre all static
  // if (userId && isPublicRoute(context.request)) {
  //   console.log('Redirecting authenticated user to /app')
  //   return context.redirect('/app')
  // }
  
  // If user is not authenticated and on a protected route, redirect to sign in
  if (!userId && isProtectedRoute(context.request)) {
    const albumId = context.url.pathname.match(ALBUM_PATH)?.[1]
    if (albumId) {
      // That page opens the login, which then leads back to the album
      const lang = getAccountLang(context.cookies.get(LANG_COOKIE)?.value, context.request.headers.get('accept-language'))
      return context.redirect(`${localizePath('/albums', lang)}?album=${albumId}`)
    }
    return context.redirect(SITE_URL)
  }
})