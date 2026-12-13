import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Each Node test worker has its own SQLite media directory. Some fixtures call
// wipe(), so a shared directory lets parallel workers delete each other's media.
const directory = mkdtempSync(join(realpathSync(tmpdir()), 'bharat-test-'));
process.env.DATA_DIR = directory;
process.env.TMPDIR = directory;
process.on('exit', () => rmSync(directory, { recursive: true, force: true }));
