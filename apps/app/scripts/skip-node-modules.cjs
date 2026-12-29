/**
 * electron-builder `beforeBuild` hook. Vite and Bun already bundle every
 * dependency, so `false` tells it not to collect or rebuild node_modules.
 */
module.exports = () => false;
