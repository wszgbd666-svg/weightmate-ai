const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Monorepo: keep Expo's defaults and add the workspace root, so edits to
// packages/shared hot-reload without dropping Metro's own watch entries.
config.watchFolders = [...(config.watchFolders ?? []), workspaceRoot];

// Bug 15: keep Metro's standard hierarchical resolution. The previous
// `disableHierarchicalLookup: true` broke nested dependencies (expo-router's
// `query-string`), and flattening the lookup is not what Expo's defaults expect.
// Hoisted packages are still found first because they live at the workspace root.
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

module.exports = config;
