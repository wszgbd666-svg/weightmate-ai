const { getDefaultConfig } = require('expo/metro-config');

// Standalone app: no workspace root, so Metro's defaults apply unchanged.
module.exports = getDefaultConfig(__dirname);
