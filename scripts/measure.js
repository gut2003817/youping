// 量測：在假資料上，機器判定與預期答案有多一致，花多少時間。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeFixtures } from './fixtures.js';
import { EXPECTED, LETTER } from './expected.js';
import { grade } from '../src/node/commands.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'youping-measure-'));
try {
  let t = performance.now();
  const fx = makeFixtures(root);
  console.log(`產生假 repo：${((performance.now() - t) / 1000).toFixed(1)} 秒`);
  let same = 0;
  let total = 0;
  const table = {};
  for (const [id, roster] of [['a1', fx.one], ['a2', fx.two]]) {
    const times = [];
    let last;
    for (let i = 0; i < 5; i++) {
      t = performance.now();
      last = await grade({ rubricFile: `rubrics/${id}.yml`, roster, out: path.join(root, `out${i}`), allowFile: true });
      times.push(performance.now() - t);
    }
    for (const s of last.results.students) s.rules.forEach((r, k) => {
      const want = EXPECTED[id][s.id][k];
      const got = LETTER[r.status];
      total++;
      if (want === got) same++; else console.log(`不一致 ${id} ${s.id} ${r.id}：預期 ${want}，得到 ${got}（${r.summary}）`);
      table[`${want}→${got}`] = (table[`${want}→${got}`] ?? 0) + 1;
    });
    times.sort((a, b) => a - b);
    console.log(`${id}：12 個 repo，跑 5 次，中位數 ${(times[2] / 1000).toFixed(2)} 秒（最快 ${(times[0] / 1000).toFixed(2)}，最慢 ${(times[4] / 1000).toFixed(2)}）`);
  }
  console.log(`與預期一致：${same} / ${total}`);
  console.log('預期→判定：', table);
  // 同時開幾條，差多少。機器忙閒會變，所以三種輪流跑，不一次跑完一種
  const compare = async (label, roster, rounds) => {
    const times = { 1: [], 2: [], 4: [] };
    for (let i = 0; i < rounds; i++) for (const jobs of [1, 2, 4]) {
      t = performance.now();
      await grade({ rubricFile: 'rubrics/a2.yml', roster, out: path.join(root, `jobs-${label}-${jobs}-${i}`), allowFile: true, jobs });
      times[jobs].push(performance.now() - t);
    }
    const mid = (list) => (list.sort((a, b) => a - b)[Math.floor(list.length / 2)] / 1000).toFixed(1);
    console.log(`${label}，跑 ${rounds} 次取中位數：${[1, 2, 4].map((j) => `--jobs ${j} ${mid(times[j])} 秒`).join('，')}`);
  };
  await compare('12 個 repo 都在本機', fx.two, 5);
  // 模擬網路要跑兩分鐘，加上 --network 才做
  if (process.argv.includes('--network')) {
    // 模擬網路：在 git 前面墊一層，每次連遠端先等 1 秒。真的下載時間要看 repo 大小與網路
    const real = execFileSync('sh', ['-c', 'command -v git']).toString().trim();
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" ls-remote "*|*" fetch "*) sleep 1;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
    process.env.PATH = `${bin}:${process.env.PATH}`;
    await compare('同一份名單，每次連線多等 1 秒', fx.two, 3);
  }
  console.log(`陷阱有沒有被觸發：${fs.existsSync(fx.canary) ? '有，防護失敗' : '沒有'}`);
  if (same !== total || fs.existsSync(fx.canary)) process.exitCode = 1;
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
