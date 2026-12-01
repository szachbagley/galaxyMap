# Navicomputer UI design mockup

Open [`index.html`](index.html) directly in a browser. No install, server, internet, or JavaScript is required. It opens 14 static UI states. Resize the browser for the narrow layout, and use its Back button to return to the index.

- Edit shared styling in `galaxy-map.css`, including the colors, map, panels, and responsive rules.
- Edit individual screens in `screens/`. Duplicate the closest page and add it to `index.html` to make a variant.
- Local map artwork lives in `assets/`. Grid lines, search fields, system rows, labels, and layouts are editable HTML and CSS.

The visual reference is the December 1, 2026 build served by [navicomputer.net](https://navicomputer.net/), not GitHub `main` at `1e4c85d`. The deployed build has the search sidebar to the left of the map on desktop and above it on narrow layouts. The download was captured against local sample data: names come from the public catalogue in the repo, and Lantern Relay is a fictional added system. No live backend data was used.

The index is for browsing. The map, search box and results, detail links, and edit/delete controls are inert; loading motion is frozen. The mockup is independent of the actual app and its build.
