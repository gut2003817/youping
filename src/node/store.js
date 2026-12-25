// 每次作業一個資料夾，彼此看不到對方。
//   results.json    機器結果，重跑會更新
//   overrides.json  人工決定，只往後加，grade 指令不會寫它
//   lock.json       定案紀錄，存在就拒絕任何修改
//   runs/           之前幾次的機器結果，給 diff 指令比較
//   history.json    定案與解鎖的歷程
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const readJson = (file, fallback) => {
  if (!fs.existsSync(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error(`${file} 不是正確的 JSON，請先修好或還原備份`); }
};

const KEEP_RUNS = 10;

/** 先寫暫存檔再改名，寫到一半斷電也不會留下半份成績 */
export function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export class Store {
  constructor(outDir, assignmentId) {
    if (!/^[a-z0-9][a-z0-9_-]{0,40}$/i.test(assignmentId)) throw new Error(`作業代號「${assignmentId}」不正確`);
    this.id = assignmentId;
    this.dir = path.join(outDir, assignmentId);
  }

  file(name) { return path.join(this.dir, name); }
  results() { return readJson(this.file('results.json'), null); }
  overrides() { return readJson(this.file('overrides.json'), []); }
  lock() { return readJson(this.file('lock.json'), null); }

  digest() {
    const h = createHash('sha256');
    for (const n of ['results.json', 'overrides.json']) h.update(fs.existsSync(this.file(n)) ? fs.readFileSync(this.file(n)) : '-').update('\0');
    return h.digest('hex');
  }

  assertOpen() {
    const lock = this.lock();
    if (lock) throw new Error(`${this.id} 已在 ${lock.at} 定案，拒絕修改。真的要改請先執行 unlock 並寫明原因`);
  }

  saveResults(data) {
    this.assertOpen();
    const old = this.results();
    // 複製 a1.yml 改成 a2.yml 卻忘了改 id，是最容易毀掉舊成績的失誤
    if (old && old.assignment.id !== data.assignment.id) throw new Error(`${this.dir} 已經放了 ${old.assignment.id} 的成績，代號只差大小寫會互相覆蓋`);
    if (old && old.rubricFile !== data.rubricFile) {
      throw new Error(`${this.id} 的成績原本來自 ${old.rubricFile}，這次卻是 ${data.rubricFile}。是不是忘了改規準裡的 id？`);
    }
    fs.mkdirSync(this.dir, { recursive: true });
    if (old) this.keepRun(old);
    writeAtomic(this.file('results.json'), `${JSON.stringify(data, null, 2)}\n`);
  }

  /** 蓋掉之前先留一份，只留最近 10 次。檔名用批改時間，排序就是先後 */
  keepRun(old) {
    const dir = this.file('runs');
    fs.mkdirSync(dir, { recursive: true });
    writeAtomic(path.join(dir, `${String(old.generatedAt).replace(/[^0-9TZ]/g, '')}.json`), `${JSON.stringify(old, null, 2)}\n`);
    for (const name of this.runs().slice(0, -KEEP_RUNS)) fs.unlinkSync(path.join(dir, name));
  }

  runs() { return fs.existsSync(this.file('runs')) ? fs.readdirSync(this.file('runs')).filter((n) => /^[0-9TZ]+\.json$/.test(n)).sort() : []; }
  lastRun() { const last = this.runs().at(-1); return last ? path.join(this.file('runs'), last) : null; }

  addOverrides(list) {
    this.assertOpen();
    writeAtomic(this.file('overrides.json'), `${JSON.stringify([...this.overrides(), ...list], null, 2)}\n`);
  }

  note(entry) {
    writeAtomic(this.file('history.json'), `${JSON.stringify([...readJson(this.file('history.json'), []), entry], null, 2)}\n`);
  }

  finalize(by, now) {
    this.assertOpen();
    if (!this.results()) throw new Error(`${this.id} 還沒有成績可以定案`);
    const lock = { at: now, by, digest: this.digest() };
    writeAtomic(this.file('lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
    this.note({ action: 'finalize', ...lock });
    return lock;
  }

  unlock(by, reason, now) {
    if (!this.lock()) throw new Error(`${this.id} 沒有定案，不需要解鎖`);
    if (!reason?.trim()) throw new Error('解鎖一定要寫原因');
    this.note({ action: 'unlock', at: now, by, reason: reason.trim() });
    fs.unlinkSync(this.file('lock.json'));
  }

  /** 定案後檔案有沒有被人手動改過 */
  intact() { const lock = this.lock(); return !lock || lock.digest === this.digest(); }
}
