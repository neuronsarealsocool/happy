const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");
const fs = require("fs");

const repoRoot = fs.realpathSync.native(path.resolve(__dirname, "../.."));

const config = getDefaultConfig(__dirname, {
  // Enable CSS support for web
  isCSSEnabled: true,
});

config.watchFolders = [repoRoot];

const enhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) =>
  require('./scripts/desktopPreview.cjs').previewMiddleware(
    enhance ? enhance(middleware, server) : middleware,
  );

// Add support for .wasm files (required by Skia for all platforms)
// Source: https://shopify.github.io/react-native-skia/docs/getting-started/installation/
config.resolver.assetExts.push('wasm');

// Exclude Tauri Rust build artifacts from Metro's file watcher.
// Cargo writes/deletes transient files in src-tauri/target/debug/deps during
// `tauri dev`, which crashes Metro's fallback watcher on Windows with ENOENT.
config.resolver.blockList = [
  /[/\\]Projects[/\\]\d{4}-\d{2}-\d{2}-[^/\\]+[/\\].*/,
  /[/\\]src-tauri[/\\]target[/\\].*/,
  /[/\\]node_modules[/\\].*[/\\]android[/\\]\.cxx[/\\].*/,
];

// Force every preact / preact/hooks import (ESM or CJS, from any package) to
// resolve to a SINGLE file. preact's package.json exports field maps "import"
// to preact.mjs and "require" to preact.js, which makes Metro register two
// separate module instances depending on the importer's module type. Two
// instances mean two `options` objects — preact/hooks patches one,
// @pierre/trees renders against the other, currentComponent stays undefined,
// `r.__H` crashes. Pin to the CJS bundles so everyone shares state.
const preactCjsPath = require.resolve('preact');
const preactHooksCjsPath = require.resolve('preact/hooks');
const baseResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith('@/')) {
    const sourcePath = path.join(__dirname, 'sources', moduleName.slice(2));
    const platformCandidates = platform
      ? [
          `${sourcePath}.${platform}.ts`,
          `${sourcePath}.${platform}.tsx`,
          `${sourcePath}.${platform}.js`,
          `${sourcePath}.${platform}.jsx`,
          path.join(sourcePath, `index.${platform}.ts`),
          path.join(sourcePath, `index.${platform}.tsx`),
          path.join(sourcePath, `index.${platform}.js`),
          path.join(sourcePath, `index.${platform}.jsx`),
        ]
      : [];
    const candidates = [
      ...platformCandidates,
      sourcePath,
      `${sourcePath}.ts`,
      `${sourcePath}.tsx`,
      `${sourcePath}.js`,
      `${sourcePath}.jsx`,
      path.join(sourcePath, 'index.ts'),
      path.join(sourcePath, 'index.tsx'),
      path.join(sourcePath, 'index.js'),
      path.join(sourcePath, 'index.jsx'),
    ];
    const filePath = candidates.find((candidate) => {
      try {
        return fs.statSync(candidate).isFile();
      } catch {
        return false;
      }
    });
    if (filePath) {
      return { filePath, type: 'sourceFile' };
    }
  }
  if (moduleName === 'preact') {
    return { filePath: preactCjsPath, type: 'sourceFile' };
  }
  if (moduleName === 'preact/hooks') {
    return { filePath: preactHooksCjsPath, type: 'sourceFile' };
  }
  if (baseResolveRequest) {
    return baseResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

// Enable inlineRequires for proper Skia and Reanimated loading
// Source: https://shopify.github.io/react-native-skia/docs/getting-started/web/
// Without this, Skia throws "react-native-reanimated is not installed" error
// This is cross-platform compatible (iOS, Android, web)
config.transformer.getTransformOptions = async () => ({
  transform: {
    experimentalImportSupport: false,
    inlineRequires: true, // Critical for @shopify/react-native-skia
  },
});

module.exports = config;
