// node test.mjs [워크스페이스 경로] : 링크 규칙 자체 점검 뒤, 그 워크스페이스(없으면 현재 폴더)를 실제로 한 번 점검해 숫자를 보여 줘요.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
const src = fs.readFileSync(new URL("./dist/index.js", import.meta.url), "utf8")
  .replace(/^import React.*$/m, "const React={createElement(){}};const useEffect=()=>{},useRef=()=>({}),useState=(v)=>[v,()=>{}];");
const m = await import("data:text/javascript," + encodeURIComponent(src));

// 이 PC 와 상관없는 가상 경로로 규칙을 시험해요.
const W = "D:\\work\\my.repo";
const where = m.configure(W + "\\", "E:/home/u/.claude");
assert.equal(where.memory, "E:\\home\\u\\.claude\\projects\\D--work-my-repo\\memory", "Claude Code 와 같은 폴더 이름");
const M = where.memory;
const r = m.analyze([
  { path: M + "\\MEMORY.md", text: "# x\n사실 기억 2건은 [INDEX-REFERENCE.md](INDEX-REFERENCE.md)에\n- [a](a.md) — a\n- [gone](gone.md)\n" },
  { path: M + "\\INDEX-REFERENCE.md", text: "# 색인 (2건)\n- [b](b.md)\n" },
  { path: M + "\\a.md", text: "---\nname: a\n---\n[[b]] [[nope]] `[[0|1]]`\n```\n[[fenced]]\n```\n" },
  { path: M + "\\b.md", text: "본문" },
  { path: M + "\\c.md", text: "색인에 없어요" },
  { path: W + "\\docs\\wiki\\Home.md", text: "---\nid: 11111111-2222-3333-4444-555555555555\n---\n[p](https://console.nimbalyst.com/app/page/aaaaaaaa-2222-3333-4444-555555555555) `toss-writing` 스킬" },
  { path: W + "\\docs\\wiki\\상위.md", text: "하위 폴더가 있는 상위 페이지" },
  { path: W + "\\docs\\wiki\\상위\\하위.md", text: "[[a]]" },
  { path: W + "\\.claude\\skills\\toss-writing\\SKILL.md", text: "[h](D:/work/my.repo/docs/wiki/Home.md:3) [x](D:/work/my.repo/docs/nope.md)" },
]);
const types = (t) => r.issues.filter((i) => i.type === t).map((i) => i.text);
assert.equal(types("broken").length, 2, "[[nope]] 과 없는 위키 id");
assert.ok(!types("broken").some((t) => /0\|1|fenced/.test(t)), "코드 안 [[ ]] 는 링크가 아니에요");
assert.deepEqual(r.outside.map((o) => o.target), [M + "\\gone.md", W + "\\docs\\nope.md"]);
assert.deepEqual(types("unindexed").length, 1);
assert.deepEqual(types("name"), [], "name 이 없거나 파일 이름과 같으면 문제가 아니에요");
const nm = m.analyze([{ path: M + "\\MEMORY.md", text: "- [d](d.md)\n" }, { path: M + "\\d.md", text: "---\nname: dd\n---\n" }]).issues;
assert.deepEqual(nm.filter((i) => i.type === "name").map((i) => i.text), ["d.md 의 name 은 dd 이에요"]);
assert.ok(types("count").some((t) => t.includes("제목은 2건인데 실제 항목은 1건")));
assert.ok(types("count").some((t) => t.includes("INDEX-REFERENCE.md 항목을 2건")));

// 이 저장소 방식(하위 색인, 건수 문구, research 표)이 없는 워크스페이스는 거짓 문제를 내지 않아요.
const plain = (files, res = []) => m.analyze(files, res).issues;
const R = W + "\\docs\\research";
const plainFiles = [
  { path: M + "\\MEMORY.md", text: "- [a](a.md) — a\n- [b](b.md) — b 3건\n" },
  { path: M + "\\a.md", text: "---\nname: a\n---\n[[b]]" },
  { path: M + "\\b.md", text: "---\nname: b\n---\n본문" },
  { path: R + "\\README.md", text: "# 조사\n- [x](x/notes.md)\n" },
  { path: R + "\\x\\notes.md", text: "메모" },
];
assert.deepEqual(plain(plainFiles, [R + "\\x\\notes.md", R + "\\y\\z.md"]), [], "표가 아닌 README 와 건수를 적은 메모리 줄은 문제가 아니에요");
assert.deepEqual(plain(plainFiles.slice(1)).map((i) => i.type), ["orphan"], "MEMORY.md 가 없으면 색인 점검은 하지 않고 고아 점검만 해요");
const named = plain([...plainFiles.slice(0, 3), { path: M + "\\c.md", text: "---\nname: c\n---\n" }]);
assert.deepEqual(named.map((i) => i.type).sort(), ["count", "orphan", "unindexed"], "공통 규칙(MEMORY.md 색인)은 그대로 점검해요");
assert.ok(named.find((i) => i.type === "unindexed").text.includes("색인(MEMORY.md)"));
assert.ok(r.links.some((l) => l.target.endsWith("toss-writing\\skill.md")), "스킬 이름 언급은 링크예요");
assert.ok(r.links.some((l) => l.source.endsWith("skill.md") && l.target.endsWith("home.md")), "줄 번호 붙은 절대 경로");
assert.deepEqual(types("orphan").sort(), ["메모리: 색인에 없음: c", "위키: 하위"], "하위 폴더가 있는 상위 페이지는 고아가 아니에요");

function findFiles(pattern, root) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!e.name.startsWith(".") && e.name !== "node_modules") walk(p); }
      else if (pattern === "*" || (pattern.startsWith("*/") ? path.relative(root, p) === path.join(path.basename(d), pattern.slice(2)) : e.name.endsWith(pattern.slice(1)))) out.push(p); // 앱의 find-files 처럼 마법 글자 없는 패턴은 쓰지 않아요
    }
  };
  try { walk(root); } catch {}
  return Promise.resolve(out);
}
// 님블 창이 주는 값을 흉내 내요. Claude 설정 폴더는 이 PC 의 홈에서 찾아요.
const claudeMd = path.join(os.homedir(), ".claude", "CLAUDE.md");
globalThis.window = { workspacePath: "", electronAPI: { invoke: async (ch, a) => (ch === "memory:get-path" && a.target === "user" ? { filePath: claudeMd } : null) } };
await m.activate({ services: { filesystem: { findFiles, readFile: (p) => fs.promises.readFile(p, "utf8"), fileExists: (p) => Promise.resolve(fs.existsSync(p)) } } });

// 지식 파일이 없는 워크스페이스는 오류 없이 빈 결과와 찾은 위치를 돌려줘요.
const empty = fs.mkdtempSync(path.join(os.tmpdir(), "km-"));
window.workspacePath = empty;
const e = await m.runScan();
assert.equal(e.nodes.length, 0);
assert.equal(e.issues.length, 0);
assert.ok(e.where.wiki.startsWith(empty));
fs.rmdirSync(empty);
window.workspacePath = "";
assert.equal((await m.runScan()).where, null, "워크스페이스가 없으면 찾을 곳도 없어요");
console.log("self-check ok");

window.workspacePath = path.resolve(process.argv[2] || process.cwd());
const res = await m.runScan();
await m.deactivate();
const by = {};
for (const i of res.issues) by[i.type] = (by[i.type] || 0) + 1;
console.log(JSON.stringify({ workspace: res.root, memory: res.where.memory, nodes: res.nodes.length, links: res.links.length, ms: res.ms, issues: by }));
const ok = {}; for (const i of res.issues.filter((i) => i.type === "orphan")) ok[i.text.split(":")[0]] = (ok[i.text.split(":")[0]] || 0) + 1; console.log(JSON.stringify(ok));
