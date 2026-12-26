# App icons

Every version of the app's icon. The one in use is **c-dark**.

To switch, copy a folder over `public/`, for example:

```bash
cp -R app-icons/a-bright/ public/
```

Then change `?v=c` in `public/manifest.webmanifest` and `public/manifest.es.webmanifest` to another letter, so browsers notice the new icon.
