const { execFileSync, execSync } = require('child_process');

// Apply patches to node_modules
require('../patches/fix-pglite-prisma-bytes.cjs');
require('../patches/fix-livekit-room-reuse.cjs');
require('../patches/expose-pierre-diffs-style.cjs');
require('../patches/force-preact-cjs.cjs');
require('../patches/fix-pierre-trees-preact-hooks.cjs');
require('../patches/fix-react-native-audio-api-size-t.cjs');
require('../patches/fix-libsodium-cmake-windows-path.cjs');
require('../patches/fix-flash-list-web-inversion.cjs').patchFlashListWeb();

if (process.env.SKIP_HAPPY_WIRE_BUILD === '1') {
  console.log('[postinstall] SKIP_HAPPY_WIRE_BUILD=1, skipping @slopus/happy-wire build');
  process.exit(0);
}

// A global pnpm on PATH can be a different major than the one installing the workspace.
if (process.env.npm_execpath && /pnpm\.[cm]?js$/i.test(process.env.npm_execpath)) {
  execFileSync(process.execPath, [process.env.npm_execpath, '--filter', '@slopus/happy-wire', 'build'], { stdio: 'inherit' });
} else {
  execSync('pnpm --filter @slopus/happy-wire build', { stdio: 'inherit' });
}
