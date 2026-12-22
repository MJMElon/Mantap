#!/bin/sh
# Builds the Tailwind CSS of the Stock page (public/stock/index.html). It used the
# Tailwind CDN, which compiled CSS in every phone's browser and again after every
# screen change. Run from the repo root after changing classes in that page, then
# commit public/stock/tw.css:
#   sh tailwind-legacy/build.sh
set -e
npx -y tailwindcss@3.4.17 -c tailwind-legacy/stock.config.cjs -i tailwind-legacy/input.css -o public/stock/tw.css --minify
