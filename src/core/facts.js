// 把 repo 快照存成純資料，之後不用 git 也能重新判分。網頁的「試跑」就是用這個。
// 檢查器本來就只看快照，所以存下快照看得到的東西，換一份規準重判的結果會跟命令列一樣。

export function packFacts(student, repo) {
  const who = { id: student.id, name: student.name ?? '' };
  if (repo.error) return { ...who, error: repo.error };
  const patches = repo.patches();
  return {
    ...who, head: repo.head, ref: repo.ref, notes: repo.notes, commits: repo.commits, files: repo.files, branches: repo.branches, pulls: repo.pulls,
    pullsComplete: repo.pullsComplete, shallow: repo.shallow, truncated: repo.truncated, branchesPartial: repo.branchesPartial,
    texts: Object.fromEntries(repo.files.map((f) => [f.path, repo.readText(f.path)])),
    patches: { ...patches, main: [...patches.main] },
  };
}

/** parseWorkflow 由外面給，core 才不用依賴 YAML 套件 */
export function unpackFacts(facts, parseWorkflow) {
  if (facts.error) return { error: facts.error };
  const readText = (path) => facts.texts[path];
  return {
    ...facts, readText,
    readWorkflow(path) { const r = readText(path); return r.problem ? r : parseWorkflow(r.text); },
    patches: () => ({ ...facts.patches, main: new Map(facts.patches.main) }),
  };
}
