/** The engine and the speech model, kept in our own storage so nobody else sees who downloads them. A new version gets a new folder. */
export const CAPTION_FILES = import.meta.env.DEV ? 'http://localhost:8136/captions/v1/' : 'https://media.everspass.com/captions/v1/';
/** The model, kept in our own storage like the one for captions. A new version gets a new folder. */
export const FOLLOW_FILES = import.meta.env.DEV ? 'http://localhost:8136/follow/v1/' : 'https://media.everspass.com/follow/v1/';
