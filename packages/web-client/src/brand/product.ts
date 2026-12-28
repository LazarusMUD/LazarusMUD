/**
 * The product's identity, in one place (SYS-platform-beta/sysop-banner, platform-audit.md "Sysop branding"): the powered-by
 * lines and the page title read it, so a rename is a one-line change plus new art. `url` is the public release
 * repo (never the dev repo); null shows the name as plain text.
 */
export const PRODUCT = { name: "LazarusMUD", url: "https://github.com/LazarusMUD/LazarusMUD" as string | null } as const;
