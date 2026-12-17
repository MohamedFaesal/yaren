# Product update – 18 December 2026

Sources of the staff note on alerts, hand-overs and billing:

- `en.html`: English
- `ar.html`: Arabic (right to left; screen labels stay in English)
- `style.css`: shared by both

The PDFs are `docs/Yaren-Product-Update-18-Dec-2026.pdf` and `docs/Yaren-Product-Update-18-Dec-2026-AR.pdf`.

## Rebuild the PDFs

After editing, run this from the repository root on a Mac with Google Chrome:

```bash
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
DIR="$PWD/docs/product-updates/2026-12-18"
"$CHROME" --headless=new --no-pdf-header-footer --print-to-pdf="$PWD/docs/Yaren-Product-Update-18-Dec-2026.pdf" "file://$DIR/en.html"
"$CHROME" --headless=new --no-pdf-header-footer --print-to-pdf="$PWD/docs/Yaren-Product-Update-18-Dec-2026-AR.pdf" "file://$DIR/ar.html"
```

The logo comes from `apps/web/public/yaren-logo.svg`, so keep this folder where it is.
