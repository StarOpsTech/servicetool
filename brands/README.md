# Brands (white label)

The app has no customer hard-coded. Without a brand it shows the default Asteria look (`brand/`, `manifest.json`).

To give one deployment another look, set `brand` in that deployment's `config.js`:

```js
window.APP_CONFIG = { url: "...", key: "...", brand: "acme" };
```

`brand.js` then loads `brands/<id>/brand.js`, which calls `setBrand({...})` with:

| Key | What |
|---|---|
| `name`, `short`, `org`, `team` | Page title / app name, short name (home screen, top bar), company name, sign-in footer |
| `theme` | Browser bar colour |
| `poweredBy` | `true` shows "Powered by" + the Asteria logo at the bottom of every screen |
| `manifest` | PWA manifest in the brand folder (paths in it are relative to that folder) |
| `icons` | `i32`, `i192`, `apple` |
| `logo` | `onLight` / `onDark` SVG and optional pixel heights (`bar`, `auth`, `print`, `live`) |
| `font` | `family` and a stylesheet `href` (optional) |
| `colors.light` / `colors.dark` | CSS variables from `index.html` (`g` accent, `dark` top bar, `bink`/`bmut`/`bline` text and lines on the bar, `hot` badges, `bg`, `ink` ...) |

New customer: add a folder `brands/<id>/` with `brand.js`, logos, icons and `manifest.json`, replace logos, icons and colours, set `brand` in their `config.js`.
A customer's logo is their trademark: only add it with the customer's written permission.
