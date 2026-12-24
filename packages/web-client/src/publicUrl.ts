/**
 * A file the client ships in `public/` (pictures, icons, the brand mark), addressed against the build's base. The site build's
 * base is "/", so nothing changes there; the editor's sandbox play build is made with `--base ./` and served under
 * `<mount>/play/`, where a root path (`/vellum/...`) reached the console's own root and was refused by the opaque-origin frame
 * (sandbox play live pass, U s808: broken book icons and no Place picture).
 */
export const publicUrl = (path: string): string => `${import.meta.env.BASE_URL}${path.replace(/^\/+/, "")}`;
