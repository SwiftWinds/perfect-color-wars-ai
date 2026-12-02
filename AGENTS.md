# Website maintenance

The website source is `web/`. Preserve the solver and its proof certificates when changing the UI

Deploy through the existing SwiftWinds GitHub repository and Cloudflare Worker, not a separate Sites repository. Production is `main`; check the matching Cloudflare build and the live custom domain after pushing

Use the original JindoBlu app as the visual and motion reference. Keep the board centered on the full-screen turn color, with edge score tabs. Preserve DOM nodes for unchanged pieces and animate only changed pieces; never rebuild all circles per frame

Keep existing gameplay controls directly accessible during visual redesigns. Check that the board, instructions, and controls do not overlap in narrow portrait and short landscape layouts, and play a turn with touch input

Run `npm test` and `npm run build` for website changes. Verify chain reactions, undo, reset during animation, reduced motion, and the mobile layout in the browser
