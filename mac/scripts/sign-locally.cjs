// Signs the app without naming anyone. scripts/release.sh replaces this signature with a real one.
// electron-builder changes Electron's files, which breaks the signature they came with. With no certificate it leaves them like
// that, and macOS then calls a downloaded copy "damaged", with no way to open it.
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');

exports.default = ({ appOutDir, electronPlatformName, packager }) => {
  if (electronPlatformName !== 'darwin' || process.platform !== 'darwin') return;
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', join(appOutDir, `${packager.appInfo.productFilename}.app`)], { stdio: 'inherit' });
};
