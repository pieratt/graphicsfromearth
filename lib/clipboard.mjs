// Puts several image files on the macOS clipboard at once, the same way selecting them in
// Finder and pressing ⌘C does. A browser page can only ever copy one image, which is why the
// archive asks the local server to do it. One ⌘V in a post composer then attaches them all.
import { execFile } from 'node:child_process';

const SCRIPT = `
ObjC.import('AppKit');
function run(argv) {
  const pb = $.NSPasteboard.generalPasteboard;
  pb.clearContents;
  return pb.writeObjects($(argv.map((p) => $.NSURL.fileURLWithPath(p)))) ? 'ok' : 'fail';
}`;

export function copyFiles(paths) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'darwin') return reject(new Error('Copying several images at once only works on macOS.'));
    if (!paths.length) return reject(new Error('Nothing in the queue to copy.'));
    execFile('osascript', ['-l', 'JavaScript', '-e', SCRIPT, ...paths], { timeout: 10000 }, (err, stdout) => {
      if (err || stdout.trim() !== 'ok') return reject(new Error('macOS would not accept the images onto the clipboard.'));
      resolve(paths.length);
    });
  });
}
