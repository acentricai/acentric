# Landing

The public landing site for Acentric: plain HTML and CSS in `site/`, no framework and no build. It
has two pages, Home (`/`) and About (`/about`). The header has the mark on the left, linking to Home,
and About on the right; on phones About moves into a menu.

The design, fonts and images come from `apps/landing` in
[acentricai/acentric-monorepo](https://github.com/acentricai/acentric-monorepo).

```sh
cd landing
node serve.mjs   # http://localhost:5180 (PORT= to change it)
node build.mjs   # site/ to dist/, ready for any static host
```

`site/` is the whole site, ready for any static host: `/about` is `site/about/index.html`.
`serve.mjs` serves it the same way locally, with no dependencies. `build.mjs` copies it to `dist/`
with `?v=<hash>` on every link to one of its own files, `/styles.css?v=f670f1b6`, so browsers
holding an older copy fetch the new one.

| Path                    | What                                                                |
| ----------------------- | ------------------------------------------------------------------- |
| `site/index.html`       | Home: the headline and the early-access link                        |
| `site/about/index.html` | About: the statement and the botanical spiral                       |
| `site/styles.css`       | The one stylesheet: Saans for the interface, Georgia for statements |
| `site/menu.js`          | The phone menu                                                      |
| `site/font/`            | Saans, five weights                                                 |
| `build.mjs`             | `site/` to `dist/` for deploying, with the file links versioned     |

A new page is a folder in `site/` with an `index.html`; copy the header and footer from an
existing page.
