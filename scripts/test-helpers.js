import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RepoBuilder } from './repo-builder.js';

export function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'youping-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
export function simpleRepo(dir, files = { 'README.md': '# hi\n' }) {
  return new RepoBuilder(dir, '甲').commit('開始', files);
}
