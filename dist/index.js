// Knowledge Map: 에이전트 지식 파일의 연결 그림과 자동 점검. 빌드 없는 손 작성 ES 모듈이에요.
import React, { useEffect, useRef, useState } from "react";

const h = React.createElement;
// 찾는 곳은 열린 워크스페이스와 Claude 설정 폴더(보통 <홈>\.claude)로 정해요. configure() 가 채워요.
let ROOT = "", MEM = "", WIKI = "", RES = "", SKILLS = "", AGENTS = "";
const trimDir = (p) => p.replace(/\//g, "\\").replace(/\\+$/, "");
// Claude Code 는 프로젝트 경로에서 영문자와 숫자가 아닌 글자를 '-' 로 바꾼 폴더에 메모리를 둬요.
// shortcut: 200자가 넘는 경로는 Claude Code 가 이름 끝에 해시를 붙이는데 그 규칙은 따르지 않아요. 그런 경로를 쓰는 사람이 생기면 고쳐요.
export function configure(root, claudeDir) {
  ROOT = trimDir(root);
  WIKI = ROOT + "\\docs\\wiki";
  RES = ROOT + "\\docs\\research";
  SKILLS = ROOT + "\\.claude\\skills";
  AGENTS = ROOT + "\\AGENTS.md";
  MEM = claudeDir ? trimDir(claudeDir) + "\\projects\\" + ROOT.replace(/[^a-zA-Z0-9]/g, "-") + "\\memory" : "";
  return { memory: MEM, wiki: WIKI, research: RES, skills: SKILLS, agents: AGENTS };
}
const PAGE_URL = /^https:\/\/console\.nimbalyst\.com\/app\/page\/([0-9a-f-]{36})/i;
const INTERVAL_MS = 10 * 60 * 1000;
const NOTIFIED_KEY = "knowledge-map:notified";
const ACK_KEY = "knowledge-map:acknowledged";
const LAST_KEY = "knowledge-map:last";

export const KINDS = {
  "memory-rule": { label: "메모리: MEMORY.md 색인", color: "#e15759" },
  "memory-fact": { label: "메모리: 하위 색인", color: "#f28e2b" },
  memory: { label: "메모리: 색인에 없음", color: "#ff9da7" },
  "memory-index": { label: "메모리 색인", color: "#9c755f" },
  wiki: { label: "위키", color: "#4e79a7" },
  research: { label: "조사 자료", color: "#76b7b2" },
  skill: { label: "스킬", color: "#59a14f" },
  agents: { label: "AGENTS.md", color: "#b07aa1" },
};
const ISSUE_TYPES = {
  broken: "끊어진 링크",
  unindexed: "메모리 색인에 빠진 메모리",
  count: "색인 건수와 실제 수가 다른 곳",
  name: "frontmatter name 과 파일 이름이 다른 메모리",
  orphan: "아무 데서도 가리키지 않는 문서",
};

const key = (p) => p.replace(/\//g, "\\").toLowerCase();
const dirOf = (p) => p.slice(0, p.lastIndexOf("\\"));
const baseOf = (p) => p.slice(p.lastIndexOf("\\") + 1);
const stemOf = (p) => baseOf(p).replace(/\.md$/i, "");
function joinPath(dir, rel) {
  const parts = dir.split("\\");
  for (const s of rel.replace(/\//g, "\\").split("\\")) {
    if (s === "..") parts.pop();
    else if (s && s !== ".") parts.push(s);
  }
  return parts.join("\\");
}
const under = (p, root) => key(p).startsWith(key(root) + "\\");

function kindOf(p) {
  if (key(p) === key(AGENTS)) return "agents";
  if (MEM && key(dirOf(p)) === key(MEM)) return /^MEMORY\.md$/i.test(baseOf(p)) ? "memory-index" : "memory";
  if (under(p, WIKI)) return "wiki";
  if (under(p, RES)) return "research";
  if (under(p, SKILLS)) return "skill";
  return null;
}

// 링크 대상 경로를 돌려줘요. md 파일이 아니거나 밖으로 가는 URL 이면 null 이에요.
function resolveHref(from, raw) {
  const page = raw.match(PAGE_URL);
  if (page) return { pageId: page[1].toLowerCase() };
  if (/^[a-z][a-z0-9+.-]+:/i.test(raw) && !/^[a-z]:[\\/]/i.test(raw)) return null;
  let href = raw;
  try { href = decodeURIComponent(raw); } catch {}
  href = href.replace(/#.*$/, "").replace(/:\d+(-\d+)?$/, "");
  if (!/\.md$/i.test(href)) return null;
  if (/^[a-z]:[\\/]/i.test(href)) return { path: joinPath("", href).replace(/^\\/, "") };
  if (href.startsWith("/")) return { path: joinPath(ROOT, href) };
  return { path: joinPath(dirOf(from), href) };
}

function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  const fm = {};
  if (m) for (const line of m[1].split("\n")) {
    const kv = line.match(/^(\w+):\s*(.+)$/);
    if (kv) fm[kv[1]] = kv[2].replace(/^"|"$/g, "").trim();
  }
  return fm;
}

// files: [{ path, text }], researchFiles: docs\research 아래 모든 파일 경로.
// 돌려주는 것: 노드, 링크, 점검 결과, 그리고 밖으로 가는 대상(존재 확인이 필요한 것).
export function analyze(files, researchFiles = []) {
  const nodes = new Map();
  for (const f of files) {
    const kind = kindOf(f.path);
    if (!kind) continue;
    const text = f.text.replace(/\r\n/g, "\n");
    const fm = frontmatter(text);
    const title = kind === "skill" ? baseOf(dirOf(f.path)) : kind.startsWith("memory") ? fm.name || stemOf(f.path) : stemOf(f.path);
    nodes.set(key(f.path), { id: key(f.path), path: f.path, kind, title, desc: (fm.description || fm.summary || "").slice(0, 160), pageId: (fm.id || "").toLowerCase(), text, named: !!fm.name });
  }
  const byPage = new Map([...nodes.values()].filter((n) => n.pageId).map((n) => [n.pageId, n]));
  const byMemStem = new Map([...nodes.values()].filter((n) => n.kind.startsWith("memory")).map((n) => [stemOf(n.path).toLowerCase(), n]));
  const skillNames = [...nodes.values()].filter((n) => n.kind === "skill").map((n) => n.title);

  const edgeSet = new Set();
  const links = [];
  const broken = [];
  const outside = [];
  const addEdge = (a, b) => {
    if (a === b) return;
    const k = a.id + ">" + b.id;
    if (!edgeSet.has(k)) { edgeSet.add(k); links.push({ source: a.id, target: b.id }); }
  };
  const toPath = (n, target, label) => {
    const t = nodes.get(key(target));
    if (t) addEdge(n, t);
    else outside.push({ from: n.path, target, label });
  };

  for (const n of nodes.values()) {
    const body = n.text.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "");
    const codes = [...body.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim());
    const prose = body.replace(/`[^`\n]+`/g, "");
    for (const m of prose.matchAll(/\]\(<([^>]+)>\)|\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const raw = m[1] || m[2];
      const r = resolveHref(n.path, raw);
      if (!r) continue;
      if (r.pageId) {
        const t = byPage.get(r.pageId);
        if (t) addEdge(n, t);
        else broken.push({ from: n.path, label: raw, why: "위키 페이지 id 가 없어요" });
      } else toPath(n, r.path, raw);
    }
    for (const c of codes) if (/^[a-z]:[\\/][^<>*?|"]*\.md$/i.test(c)) toPath(n, c.replace(/\//g, "\\"), c);
    for (const m of prose.matchAll(/\[\[([^\]|#\n]+)/g)) {
      const t = byMemStem.get(m[1].trim().toLowerCase());
      if (t) addEdge(n, t);
      else broken.push({ from: n.path, label: `[[${m[1].trim()}]]`, why: "그 이름의 메모리가 없어요" });
    }
    const codeSet = new Set(codes);
    for (const s of skillNames) {
      if (codeSet.has(s) || prose.includes(s + " 스킬")) addEdge(n, nodes.get(key(SKILLS + "\\" + s + "\\SKILL.md")));
    }
  }

  // 메모리 색인: MEMORY.md 와, MEMORY.md 가 가리키는 frontmatter name 없는 메모리 폴더 파일(하위 색인)이에요.
  const top = nodes.get(key(MEM + "\\MEMORY.md"));
  const targetsOf = (src) => links.filter((l) => l.source === src.id).map((l) => nodes.get(l.target));
  const subs = top ? targetsOf(top).filter((t) => t.kind === "memory" && !t.named) : [];
  for (const s of subs) s.kind = "memory-index";
  const indexed = new Map();
  const perIndex = new Map();
  for (const [src, kind] of [[top, "memory-rule"], ...subs.map((s) => [s, "memory-fact"])]) {
    if (!src) continue;
    const mine = targetsOf(src).filter((t) => t.kind === "memory");
    perIndex.set(src.id, mine.length);
    for (const t of mine) if (!indexed.has(t.id)) indexed.set(t.id, kind);
  }
  for (const [id, kind] of indexed) nodes.get(id).kind = kind;
  const indexNames = [top, ...subs].filter(Boolean).map((n) => baseOf(n.path)).join(", ");

  const issues = [];
  const add = (type, text, path, k = text) => { if (!issues.some((i) => i.key === type + "|" + k)) issues.push({ type, key: type + "|" + k, text, path }); };
  for (const b of broken) add("broken", `${baseOf(b.from)} → ${b.label} (${b.why})`, b.from);
  // [[이름]] 링크는 파일 이름으로 찾아요. name 이 다르면 그 name 으로 건 링크가 끊어져요.
  for (const n of nodes.values()) if (n.kind.startsWith("memory") && n.named && n.title !== stemOf(n.path)) add("name", `${baseOf(n.path)} 의 name 은 ${n.title} 이에요`, n.path);
  // MEMORY.md 가 없으면 색인을 쓰지 않는 워크스페이스라 색인 점검을 건너뛰어요.
  if (top) {
    for (const n of nodes.values()) if (n.kind === "memory") add("unindexed", `${n.title} 이 색인(${indexNames}) 어디에도 없어요`, n.path);
    const memCount = [...nodes.values()].filter((n) => n.kind.startsWith("memory") && n.kind !== "memory-index").length;
    if (memCount !== indexed.size) add("count", `메모리 파일은 ${memCount}개인데 색인에 걸린 메모리는 ${indexed.size}개예요`, top.path, "memory-total");
    // 하위 색인 제목의 "(N건)" 과, MEMORY.md 에서 그 하위 색인을 가리키는 줄의 "N건" 을 실제 항목 수와 견줘요. 그런 표기가 없으면 건너뛰어요.
    for (const s of subs) {
      const real = perIndex.get(s.id), name = baseOf(s.path);
      const title = s.text.match(/^#.*\((\d+)건\)/m);
      if (title && +title[1] !== real) add("count", `${name} 제목은 ${title[1]}건인데 실제 항목은 ${real}건이에요`, s.path, "sub-title|" + s.id);
      const line = top.text.split("\n").find((l) => l.toLowerCase().includes("](" + name.toLowerCase()))?.match(/(\d+)건/);
      if (line && +line[1] !== real) add("count", `MEMORY.md 는 ${name} 항목을 ${line[1]}건이라고 적었는데 실제 항목은 ${real}건이에요`, top.path, "sub-line|" + s.id);
    }
  }

  const readme = nodes.get(key(RES + "\\README.md"));
  // README 가 `폴더` 로 시작하는 표를 쓸 때만 폴더와 견줘요. 다른 형식의 README 는 건너뛰어요.
  if (readme && /^\|\s*`[^`]+`\s*\|/m.test(readme.text)) {
    const rels = researchFiles.map((p) => key(p).slice(key(RES).length + 1)).filter((r) => r.includes("\\"));
    const rows = [...readme.text.matchAll(/^\|\s*`([^`]+)`\s*\|(.*)$/gm)].map((m) => ({ dir: key(m[1]), linked: /\]\(/.test(m[2]) }));
    const dirs = new Set(rels.map((r) => r.split("\\")[0]));
    const noRow = [...dirs].filter((d) => !rows.some((r) => r.dir === d || r.dir.startsWith(d + "\\"))).sort();
    // 다른 곳(archive 등)으로 링크를 건 줄은 그 링크를 끊어진 링크 검사에서 봐요.
    const noDir = rows.filter((r) => !r.linked && !rels.some((p) => p.startsWith(r.dir + "\\"))).map((r) => r.dir).sort();
    if (noRow.length || noDir.length)
      add("count", `research 색인은 ${rows.length}줄, 폴더는 ${dirs.size}개예요. 색인에 없는 폴더: ${noRow.join(", ") || "없음"}. 폴더가 없는 줄: ${noDir.join(", ") || "없음"}`, readme.path, `research|${noRow}|${noDir}`);
  }

  const indeg = new Map();
  for (const l of links) indeg.set(l.target, (indeg.get(l.target) || 0) + 1);
  const roots = new Set([key(AGENTS), key(MEM + "\\MEMORY.md"), key(WIKI + "\\Home.md"), key(RES + "\\README.md")]);
  // 하위 폴더를 가진 위키 상위 페이지는 님블 위키 트리가 자식 페이지와 묶어 보여 줘요. 링크가 없어도 고아가 아니에요.
  const wikiParents = new Set([...nodes.values()].filter((n) => n.kind === "wiki").map((n) => dirOf(n.id) + ".md"));
  for (const n of nodes.values()) if (!indeg.get(n.id) && !roots.has(n.id) && !wikiParents.has(n.id)) add("orphan", `${KINDS[n.kind].label}: ${n.title}`, n.path, n.id);

  const deg = new Map();
  for (const l of links) for (const id of [l.source, l.target]) deg.set(id, (deg.get(id) || 0) + 1);
  const nodeList = [...nodes.values()].map(({ text, pageId, named, ...n }) => ({ ...n, deg: deg.get(n.id) || 0 }));
  return { nodes: nodeList, links, issues, outside };
}

// ---------- 스캔, 예약, 알림 ----------
const EXT_ID = "com.syacucloud.knowledge-map";
let fsys = null, ai = null;

// 점검 문제를 새 AI 세션에 넘겨 고치게 해요. 응답은 기다리지 않아요.
function reportIssues(data) {
  const lines = data.issues.map((i) => `- [${ISSUE_TYPES[i.type]}] ${i.text} (${i.path})`).join("\n");
  const prompt = `Knowledge Map 점검에서 문제 ${data.issues.length}건이 나왔어요. 하나씩 확인하고 고쳐 주세요.\n` +
    "위키 상위 페이지(하위 폴더가 있는 페이지)의 \"가리키지 않는 문서\"는 잘못 잡힌 것이니 건너뛰세요. " +
    "파일을 지워야 하면 지우지 말고 먼저 물어보세요.\n\n" + lines;
  // 님블 호스트가 workspacePath 없이는 세션을 만들지 않아요(SDK 타입에는 아직 없는 인자).
  return ai.sendPrompt({ prompt, sessionName: "지식 점검 문제 수정", workspacePath: workspace() });
}
let timer = null;
let running = null;
const listeners = new Set();
let last = null;
let panelWorkspace = "";
let claudeDir = null;

// 패널 host 가 주는 경로가 먼저예요. 패널을 열기 전 자동 점검은 창의 워크스페이스 경로를 써요.
const workspace = () => panelWorkspace || globalThis.window?.workspacePath || "";
// 워크스페이스마다 따로 저장해요. 창 여러 개가 서로의 알림 기록을 덮지 않게 해요.
const storeKey = (k) => k + "|" + key(workspace());
function lastResult() {
  if (last && key(last.root || "") === key(workspace())) return last;
  try { last = JSON.parse(localStorage.getItem(storeKey(LAST_KEY)) || "null"); } catch { last = null; }
  return last;
}

// 확장 SDK 에는 홈 폴더를 주는 API 가 없어요. 님블이 사용자 CLAUDE.md 경로를 알려 주는 채널에서 Claude 설정 폴더를 얻어요.
async function findClaudeDir() {
  if (claudeDir !== null) return claudeDir;
  try {
    const r = await globalThis.window?.electronAPI?.invoke?.("memory:get-path", { target: "user" });
    claudeDir = r?.filePath ? dirOf(r.filePath.replace(/\//g, "\\")) : "";
  } catch { claudeDir = ""; }
  return claudeDir;
}

async function readAll(paths) {
  const out = [];
  for (let i = 0; i < paths.length; i += 40) {
    const chunk = paths.slice(i, i + 40);
    const texts = await Promise.all(chunk.map((p) => fsys.readFile(p).catch(() => "")));
    chunk.forEach((p, j) => out.push({ path: p, text: texts[j] }));
  }
  return out;
}

// 폴더가 없으면 빈 목록이에요. 앱이 다른 곳의 파일을 돌려줘도 그 폴더 아래 것만 써요.
const findUnder = (pattern, dir) => dir
  ? Promise.resolve().then(() => fsys.findFiles(pattern, dir)).then((ps) => (ps || []).filter((p) => under(p, dir)), () => [])
  : Promise.resolve([]);

async function scanOnce() {
  const t0 = performance.now();
  const ws = workspace();
  if (!ws) return { root: "", nodes: [], links: [], issues: [], where: null, scannedAt: Date.now(), ms: 0 };
  const where = configure(ws, await findClaudeDir());
  const [mem, wiki, res, skills, resAll, hasAgents] = await Promise.all([
    findUnder("*.md", MEM), findUnder("*.md", WIKI), findUnder("*.md", RES),
    findUnder("*/SKILL.md", SKILLS), findUnder("*", RES), Promise.resolve().then(() => fsys.fileExists(AGENTS)).catch(() => false),
  ]);
  const paths = [
    ...mem.filter((p) => key(dirOf(p)) === key(MEM)), ...wiki, ...res,
    ...skills.filter((p) => key(dirOf(dirOf(p))) === key(SKILLS)), ...(hasAgents ? [AGENTS] : []),
  ];
  const result = analyze(await readAll(paths), resAll);
  const seen = new Map();
  for (const o of result.outside) if (!seen.has(key(o.target))) seen.set(key(o.target), fsys.fileExists(o.target).catch(() => false));
  for (const o of result.outside) {
    if ((await seen.get(key(o.target))) || result.issues.some((i) => i.key === "broken|" + o.from + o.label)) continue;
    let shown = o.label;
    try { shown = decodeURIComponent(o.label); } catch {}
    const text = `${baseOf(o.from)} → ${shown} (파일이 없어요)`;
    result.issues.unshift({ type: "broken", key: "broken|" + o.from + o.label, text, path: o.from });
  }
  delete result.outside;
  result.root = ws;
  result.where = where;
  result.scannedAt = Date.now();
  result.ms = Math.round(performance.now() - t0);
  return result;
}

function loadSet(k) { try { return new Set(JSON.parse(localStorage.getItem(storeKey(k)) || "[]")); } catch { return new Set(); } }
const saveSet = (k, issues) => localStorage.setItem(storeKey(k), JSON.stringify(issues.map((i) => i.key)));

function notifyNew(result) {
  const notified = loadSet(NOTIFIED_KEY);
  const fresh = result.issues.filter((i) => !notified.has(i.key));
  saveSet(NOTIFIED_KEY, result.issues);
  if (!fresh.length) return;
  console.warn(`[Knowledge Map] 새 문제 ${fresh.length}건`, fresh.map((i) => i.text));
  if (typeof Notification === "function") {
    new Notification(`지식 점검: 새 문제 ${fresh.length}건`, {
      body: fresh.slice(0, 3).map((i) => `${ISSUE_TYPES[i.type]}: ${i.text}`).join("\n") + "\nKnowledge Map 패널에서 확인하세요.",
    });
  }
}

// 패널 아이콘 배지에 미연결(아무 데서도 가리키지 않는) 문서 수를 보여 줘요. 0이면 배지를 지워요.
// 렌더러는 열린 패널에만 배지를 달 수 있어서, 백엔드 모듈(dist/badge.js)에 맡겨요.
function setBadge(r) {
  const value = r.issues.filter((i) => i.type === "orphan").length;
  Promise.resolve()
    .then(() => globalThis.window.electronAPI.invoke("extensions:ai-call-backend-tool", {
      toolName: "knowledge-map.set_badge", args: { value }, workspacePath: workspace(), callerExtensionId: EXT_ID,
    }))
    .catch((e) => console.warn("[Knowledge Map] 배지 실패", e?.message));
}

export function runScan() {
  if (!fsys) return Promise.resolve(lastResult());
  if (!running) {
    running = scanOnce()
      .then((r) => {
        last = r;
        try { localStorage.setItem(storeKey(LAST_KEY), JSON.stringify(r)); } catch {}
        notifyNew(r);
        setBadge(r);
        for (const l of listeners) l(r);
        return r;
      })
      .catch((e) => { console.error("[Knowledge Map] 점검 실패", e); return lastResult(); })
      .finally(() => { running = null; });
  }
  return running;
}

export async function activate(ctx) {
  fsys = ctx?.services?.filesystem ?? null;
  ai = ctx?.services?.ai ?? null;
  if (!fsys) return;
  // 님블을 열 때 한 번 돌고, 그 뒤 10분마다 돌아요.
  setTimeout(runScan, 5000);
  timer = setInterval(runScan, INTERVAL_MS);
}
export async function deactivate() { clearInterval(timer); timer = null; listeners.clear(); }

// ---------- 화면 ----------
function useGraph(canvasRef, tipRef, data, onOpen, onPinChange, unpinRef) {
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let W = canvas.clientWidth || 800, H = canvas.clientHeight || 600;
    let dpr = window.devicePixelRatio || 1;
    const resize = () => {
      W = canvas.clientWidth || 800;
      H = canvas.clientHeight || 600;
      dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    };
    resize();

    const bad = new Set(data.issues.filter((i) => i.type !== "count").map((i) => key(i.path)));
    const kinds = Object.keys(KINDS);
    const N = data.nodes.map((n, idx) => {
      const a = (kinds.indexOf(n.kind) / kinds.length) * Math.PI * 2 + (idx % 17) * 0.03;
      const rad = 180 + (idx % 7) * 18;
      return {
        ...n,
        x: W / 2 + Math.cos(a) * rad,
        y: H / 2 + Math.sin(a) * rad,
        vx: 0, vy: 0,
        r: 3 + Math.sqrt(n.deg) * 1.6,
        color: KINDS[n.kind].color,
        bad: bad.has(n.id),
        fix: false,
      };
    });
    const byId = new Map(N.map((n) => [n.id, n]));
    const L = data.links.map((l) => ({ s: byId.get(l.source), t: byId.get(l.target) })).filter((l) => l.s && l.t);
    const adjNodes = new Map(N.map((n) => [n.id, [n]]));
    const adjLinks = new Map(N.map((n) => [n.id, []]));
    for (const l of L) {
      adjNodes.get(l.s.id).push(l.t);
      adjNodes.get(l.t.id).push(l.s);
      adjLinks.get(l.s.id).push(l);
      adjLinks.get(l.t.id).push(l);
    }
    // 연결이 많은 노드부터 넓게 퍼지며, 이미 놓인 이웃들의 가운데 근처에 놓아요. 처음부터 도착 자리 가까이에서 시작해 멀리 끌려가지 않아요.
    {
      const placed = new Set();
      for (const root of [...N].sort((a, b) => b.deg - a.deg)) {
        if (placed.has(root)) continue;
        placed.add(root); // 무리의 첫 노드는 종류별 원 위 자리를 그대로 써요
        const q = [root];
        for (let qi = 0; qi < q.length; qi++) {
          for (const nb of adjNodes.get(q[qi].id)) {
            if (placed.has(nb)) continue;
            let sx = 0, sy = 0, c = 0;
            for (const m of adjNodes.get(nb.id)) if (m !== nb && placed.has(m)) { sx += m.x; sy += m.y; c++; }
            const a = placed.size * 2.399, rr = 30 + (placed.size % 3) * 12; // 황금각으로 돌려 겹치지 않게 놓아요
            nb.x = sx / c + Math.cos(a) * rr;
            nb.y = sy / c + Math.sin(a) * rr;
            placed.add(nb);
            q.push(nb);
          }
        }
      }
    }

    const cs = getComputedStyle(canvas);
    const colFg = cs.color || "#222";
    const colMuted = cs.getPropertyValue("--nim-text-muted").trim() || "#777";
    const tip = tipRef.current;

    const cam = { x: 0, y: 0, s: 1 };
    let k = 0, raf = 0, drawRaf = 0, zoomed = false, fixSeq = 0;
    let dragging = null, dragStart = 0, dragSet = null, hovered = null, focused = null;
    const pinnedSet = new Set();
    const ownerFix = new Map();
    const rebuildPinned = () => {
      pinnedSet.clear();
      ownerFix.clear();
      for (const n of N) {
        if (!n.fix) continue;
        for (const nb of adjNodes.get(n.id) || []) {
          pinnedSet.add(nb);
          const prev = ownerFix.get(nb);
          if (!prev || (n.fixOrder || 0) > (prev.fixOrder || 0)) ownerFix.set(nb, n);
        }
      }
    };

    const syncPins = () => { rebuildPinned(); onPinChange?.(N.filter((n) => n.fix).length); };
    const toWorld = (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      return { mx, my, wx: (mx - cam.x) / cam.s, wy: (my - cam.y) / cam.s };
    };
    const hitTest = (wx, wy) => {
      const pad = 4 / cam.s;
      for (let i = N.length - 1; i >= 0; i--) {
        const n = N[i], dx = wx - n.x, dy = wy - n.y, rr = n.r + pad;
        if (dx * dx + dy * dy <= rr * rr) return n;
      }
      return null;
    };
    const fillTip = (n) => {
      if (!tip) return;
      if (!n) { tip.style.display = "none"; return; }
      tip.textContent = "";
      const b = document.createElement("b");
      b.textContent = n.title;
      tip.append(b, document.createElement("br"), `${KINDS[n.kind].label}, 연결 ${n.deg}${n.fix ? " (고정됨 · 우클릭으로 해제)" : ""}`, document.createElement("br"), n.path);
      if (n.desc) tip.append(document.createElement("br"), n.desc);
      tip.style.display = "block";
    };

    const step = (alpha) => {
      const len = N.length;
      for (let i = 0; i < len; i++) {
        const a = N[i];
        for (let j = i + 1; j < len; j++) {
          const b = N[j];
          const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy + 0.01;
          if (d2 < 30000) {
            const f = (40 * alpha) / d2;
            a.vx += dx * f; a.vy += dy * f;
            b.vx -= dx * f; b.vy -= dy * f;
          }
        }
      }
      for (let i = 0; i < L.length; i++) {
        const l = L[i];
        const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        // 여러 고정 주제와 겹쳐 연결된 노드는 가장 최근에 끈(고정한) 주제 쪽으로 따라가요.
        const isDragLink = dragging && (l.s === dragging || l.t === dragging);
        const isOwnerLink = (l.s.fix && ownerFix.get(l.t) === l.s) || (l.t.fix && ownerFix.get(l.s) === l.t);
        const inDrag = dragSet && (dragSet.has(l.s) || dragSet.has(l.t));
        let kLink = 0.01, rest = 50;
        if (inDrag) { kLink = isDragLink ? 0.12 : 0.002; rest = isDragLink ? 45 : 50; }
        else if (isOwnerLink) { kLink = 0.12; rest = 45; }
        else if (pinnedSet.has(l.s) || pinnedSet.has(l.t)) { kLink = 0.002; }
        const f = ((d - rest) * kLink * alpha) / d;
        const fx = dx * f, fy = dy * f;
        l.s.vx += fx; l.s.vy += fy;
        l.t.vx -= fx; l.t.vy -= fy;
      }
      // 노드를 계속 끌고 있으면 시간이 지날수록 연결된 항목들이 주제 중심으로 모여들어요.
      if (dragging && dragStart) {
        const t = Math.min(1, (performance.now() - dragStart) / 2000);
        const pull = (0.04 + 0.16 * t) * alpha;
        const nbs = adjNodes.get(dragging.id) || [];
        for (let i = 0; i < nbs.length; i++) {
          const nb = nbs[i];
          if (nb === dragging || nb.fix) continue;
          const dx = dragging.x - nb.x, dy = dragging.y - nb.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 1;
          const minGap = dragging.r + nb.r + 18;
          if (d > minGap) {
            const f = ((d - minGap) * pull) / d;
            nb.vx += dx * f;
            nb.vy += dy * f;
          }
        }
      }
      const cx = W / 2, cy = H / 2;
      for (let i = 0; i < len; i++) {
        const n = N[i];
        if (n.fix) { n.vx = 0; n.vy = 0; continue; }
        if (!pinnedSet.has(n) && !(dragSet && dragSet.has(n))) {
          n.vx += (cx - n.x) * 0.003 * alpha;
          n.vy += (cy - n.y) * 0.003 * alpha;
        }
        n.x += n.vx; n.y += n.vy;
        n.vx *= 0.6; n.vy *= 0.6;
      }
    };

    const fit = () => {
      if (!N.length) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of N) {
        if (n.x < x0) x0 = n.x; if (n.x > x1) x1 = n.x;
        if (n.y < y0) y0 = n.y; if (n.y > y1) y1 = n.y;
      }
      const bw = Math.max(x1 - x0 + 60, 100), bh = Math.max(y1 - y0 + 60, 100);
      const s = Math.min(W / bw, H / bh);
      cam.s = s;
      cam.x = (W - bw * s) / 2 - (x0 - 30) * s;
      cam.y = (H - bh * s) / 2 - (y0 - 30) * s;
    };

    // 색마다 빛무리와 광택이 든 구슬 그림을 한 번만 만들어 두고 찍어요. 노드마다 그라데이션이나 shadowBlur 를 그리는 것보다 훨씬 싸요.
    const sprites = new Map();
    const SPR = 64, CORE = 15; // 그림 한 변, 구슬 반지름
    const sprite = (color) => {
      let c = sprites.get(color);
      if (c) return c;
      c = document.createElement("canvas");
      c.width = c.height = SPR;
      const g = c.getContext("2d"), m = SPR / 2;
      const glow = g.createRadialGradient(m, m, CORE * 0.6, m, m, m);
      glow.addColorStop(0, color + "88");
      glow.addColorStop(1, color + "00");
      g.fillStyle = glow;
      g.fillRect(0, 0, SPR, SPR);
      const core = g.createRadialGradient(m - 5, m - 5, 1, m, m, CORE);
      core.addColorStop(0, "#ffffffdd");
      core.addColorStop(0.45, color);
      core.addColorStop(1, color);
      g.beginPath();
      g.arc(m, m, CORE, 0, Math.PI * 2);
      g.fillStyle = core;
      g.fill();
      sprites.set(color, c);
      return c;
    };
    const drawNode = (n, hi) => {
      const r = n.r * (n.sc || 1), R = (r * SPR) / 2 / CORE;
      ctx.drawImage(sprite(n.color), n.x - R, n.y - R, R * 2, R * 2);
      if (!n.fix && !n.bad) return;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      ctx.save();
      if (n.fix) ctx.setLineDash([3, 2]);
      ctx.strokeStyle = n.bad ? "#d00" : colFg;
      ctx.lineWidth = n.fix ? 2.5 : hi ? 2.5 : 2;
      ctx.stroke();
      ctx.restore();
    };
    // 선은 가리키는 쪽 노드의 색으로, 색마다 한 번에 그려요.
    const linksByColor = new Map();
    for (const l of L) {
      if (!linksByColor.has(l.s.color)) linksByColor.set(l.s.color, []);
      linksByColor.get(l.s.color).push(l);
    }
    let lastFocused = null, focusAt = 0;

    const draw = () => {
      // 노드 크기를 목표 쪽으로 조금씩 옮겨요. 올린 노드는 크게, 이웃은 조금 크게, 나머지는 천천히 숨쉬어요.
      if (!calm) {
        const now = performance.now() / 1000;
        const nbs = focused ? new Set(adjNodes.get(focused.id)) : null;
        for (let i = 0; i < N.length; i++) {
          const n = N[i];
          const goal = n === focused ? 1.6 : nbs?.has(n) ? 1.25 : 1 + Math.sin(now * 1.3 + i * 2.399) * 0.08;
          n.sc = (n.sc || 1) + (goal - (n.sc || 1)) * 0.18;
        }
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.translate(cam.x, cam.y);
      ctx.scale(cam.s, cam.s);

      // 기본 선
      ctx.lineWidth = 0.8;
      ctx.globalAlpha = focused ? 0.06 : 0.3;
      for (const [color, ls] of linksByColor) {
        ctx.beginPath();
        for (let i = 0; i < ls.length; i++) {
          ctx.moveTo(ls[i].s.x, ls[i].s.y);
          ctx.lineTo(ls[i].t.x, ls[i].t.y);
        }
        ctx.strokeStyle = color;
        ctx.stroke();
      }

      // 기본 노드와 라벨
      ctx.globalAlpha = focused ? 0.14 : 1;
      for (let i = 0; i < N.length; i++) drawNode(N[i], false);
      ctx.font = "10px system-ui, sans-serif";
      ctx.fillStyle = colMuted;
      for (let i = 0; i < N.length; i++) {
        const n = N[i];
        if (n.deg >= 20 || n.fix) ctx.fillText(n.title, n.x + n.r + 2, n.y + 3);
      }

      // 강조된 선, 이웃 노드, 라벨을 맨 위에 선명하게 그리기
      if (focused) {
        ctx.globalAlpha = 1;
        const hLinks = adjLinks.get(focused.id) || [];
        ctx.beginPath();
        for (let i = 0; i < hLinks.length; i++) {
          const l = hLinks[i];
          ctx.moveTo(l.s.x, l.s.y);
          ctx.lineTo(l.t.x, l.t.y);
        }
        ctx.strokeStyle = focused.color;
        ctx.globalAlpha = 0.75;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.globalAlpha = 1;

        if (!calm) {
          const now = performance.now();
          if (focused !== lastFocused) { lastFocused = focused; focusAt = now; }
          // 올린 노드에서 물결 고리가 퍼져요.
          const rr = focused.r * (focused.sc || 1);
          for (const off of [0, 0.5]) {
            const p = ((now - focusAt) / 1600 + off) % 1;
            ctx.beginPath();
            ctx.arc(focused.x, focused.y, rr + p * 36, 0, Math.PI * 2);
            ctx.strokeStyle = focused.color;
            ctx.globalAlpha = (1 - p) * 0.55;
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
          // 링크 방향(가리키는 쪽 → 가리켜지는 쪽)으로 빛나는 점이 흘러가요.
          const spr = sprite(focused.color);
          for (let i = 0; i < hLinks.length; i++) {
            const l = hLinks[i], p = (now / 1400 + i * 0.17) % 1;
            const x = l.s.x + (l.t.x - l.s.x) * p, y = l.s.y + (l.t.y - l.s.y) * p;
            ctx.drawImage(spr, x - 6, y - 6, 12, 12);
          }
        }

        const hNodes = adjNodes.get(focused.id) || [];
        for (let i = 0; i < hNodes.length; i++) drawNode(hNodes[i], true);
        ctx.font = "600 10px system-ui, sans-serif";
        ctx.fillStyle = colFg;
        for (let i = 0; i < hNodes.length; i++) {
          const n = hNodes[i];
          ctx.fillText(n.title, n.x + n.r + 2, n.y + 3);
        }
      }
      ctx.globalAlpha = 1;
    };

    const scheduleDraw = () => {
      if (raf || drawRaf) return;
      drawRaf = requestAnimationFrame(() => { drawRaf = 0; draw(); });
    };
    // 자리를 잡은 뒤에도 노드가 제자리 둘레를 천천히 떠다녀요. 물리 계산 없이 위치만 흔들어서 CPU 를 거의 안 써요.
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let idleRaf = 0, idleStart = 0, idleLast = 0;
    const idle = (now) => {
      idleRaf = requestAnimationFrame(idle);
      if (!canvas.offsetParent || document.hidden) return; // 패널이 숨으면 쉬어요
      // 천천히 떠다니는 움직임은 초당 24번만 그려도 부드러워요. 마우스를 올렸을 때만 초당 60번 그려요.
      if (!focused && now - idleLast < 41) return;
      idleLast = now;
      if (!idleStart) idleStart = now;
      const t = now / 1000;
      const amp = 6 * Math.min(1, (now - idleStart) / 1000); // 처음 1초는 흔들림을 서서히 키워 툭 튀지 않아요
      for (let i = 0; i < N.length; i++) {
        const n = N[i];
        if (n.fix || n === dragging) continue;
        if (n.bx === undefined) { n.bx = n.x; n.by = n.y; n.ph = i * 2.399; n.sp = 0.35 + (i % 5) * 0.07; }
        n.x = n.bx + Math.sin(t * n.sp + n.ph) * amp;
        n.y = n.by + Math.cos(t * n.sp * 0.8 + n.ph * 1.3) * amp;
      }
      draw();
    };
    const tick = () => {
      step(k);
      if (dragging && dragStart) k = Math.max(k, 0.38);
      else k *= 0.96;
      draw();
      raf = k > 0.02 ? requestAnimationFrame(tick) : 0;
      if (!raf && !calm && !idleRaf) idleRaf = requestAnimationFrame(idle);
    };
    const wake = () => {
      if (idleRaf) {
        cancelAnimationFrame(idleRaf);
        idleRaf = 0;
        idleStart = 0;
        for (const n of N) n.bx = undefined; // 물리 계산이 다시 위치를 맡고, 멈추면 새 자리를 기준으로 떠다녀요
      }
      if (!raf) raf = requestAnimationFrame(tick);
    };

    // 초반에 심하게 엉키는 구간만 메모리에서 먼저 풀고, 나머지는 화면에서 부드럽게 출렁이며 자리 잡아요.
    let pre = 1;
    for (let i = 0; i < 80; i++) { step(pre); pre *= 0.99; }
    fit();
    k = 0.55;
    wake();

    const onMove = (e) => {
      if (dragging) return;
      const { wx, wy } = toWorld(e);
      const hit = hitTest(wx, wy);
      if (hit !== hovered) {
        hovered = hit;
        focused = hit;
        canvas.style.cursor = hit ? "pointer" : "";
        fillTip(hit);
        scheduleDraw();
      }
      if (hit && tip) {
        tip.style.left = e.clientX + 14 + "px";
        tip.style.top = e.clientY + 14 + "px";
      }
    };
    const onLeave = () => {
      if (dragging) return;
      if (hovered || focused) { hovered = null; focused = null; fillTip(null); scheduleDraw(); }
      canvas.style.cursor = "";
    };
    const onContext = (e) => {
      const { wx, wy } = toWorld(e);
      const hit = hitTest(wx, wy);
      if (!hit || !hit.fix) return;
      e.preventDefault();
      hit.fix = false;
      hit.vx = 0; hit.vy = 0;
      syncPins();
      if (hovered === hit) fillTip(hit);
      k = Math.max(k, 0.35);
      wake();
    };
    const onDown = (e) => {
      if (e.button !== 0) return;
      const { wx, wy } = toWorld(e);
      const hit = hitTest(wx, wy);
      if (hit) {
        const sx = e.clientX, sy = e.clientY, ox = hit.x, oy = hit.y;
        let moved = false;
        dragging = hit;
        focused = hit;
        scheduleDraw();
        const mv = (ev) => {
          if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) <= 3) return;
          if (!moved) {
            dragStart = performance.now();
            dragSet = new Set(adjNodes.get(hit.id) || []);
            hit.fix = true;
            hit.fixOrder = ++fixSeq;
            syncPins();
            fillTip(hit);
          }
          moved = true;
          zoomed = true;
          const nx = ox + (ev.clientX - sx) / cam.s;
          const ny = oy + (ev.clientY - sy) / cam.s;
          const ddx = nx - hit.x, ddy = ny - hit.y;
          hit.x = nx; hit.y = ny;
          // 연결된 이웃도 함께 딸려와요. 연결이 많은 허브 노드는 덜 끌려와서 전체 배치가 무너지지 않아요.
          for (const nb of adjNodes.get(hit.id) || []) {
            if (nb === hit || nb.fix) continue;
            const w = 0.45 / (1 + nb.deg * 0.04);
            nb.x += ddx * w; nb.y += ddy * w;
          }
          hit.vx = 0; hit.vy = 0;
          k = Math.max(k, 0.45);
          wake();
        };
        const up = (ev) => {
          window.removeEventListener("mousemove", mv);
          dragging = null;
          dragStart = 0;
          dragSet = null;
          const p = toWorld(ev);
          const nowHit = hitTest(p.wx, p.wy);
          hovered = nowHit;
          focused = nowHit;
          fillTip(nowHit);
          scheduleDraw();
          if (!moved) onOpen(hit.path);
        };
        window.addEventListener("mousemove", mv);
        window.addEventListener("mouseup", up, { once: true });
      } else {
        e.preventDefault();
        const sx = e.clientX, sy = e.clientY, ox = cam.x, oy = cam.y;
        zoomed = true;
        canvas.style.cursor = "grabbing";
        const mv = (ev) => { cam.x = ox + (ev.clientX - sx); cam.y = oy + (ev.clientY - sy); scheduleDraw(); };
        window.addEventListener("mousemove", mv);
        window.addEventListener("mouseup", () => { canvas.style.cursor = ""; window.removeEventListener("mousemove", mv); }, { once: true });
      }
    };
    const onWheel = (e) => {
      e.preventDefault();
      zoomed = true;
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const f = e.deltaY > 0 ? 1 / 1.15 : 1.15;
      cam.x = mx - (mx - cam.x) * f;
      cam.y = my - (my - cam.y) * f;
      cam.s *= f;
      scheduleDraw();
    };
    const onDblClick = () => { zoomed = false; fit(); scheduleDraw(); };

    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("mouseleave", onLeave);
    canvas.addEventListener("contextmenu", onContext);
    canvas.addEventListener("mousedown", onDown);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("dblclick", onDblClick);

    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { resize(); if (!zoomed) fit(); scheduleDraw(); }) : null;
    ro?.observe(canvas);

    if (unpinRef) {
      unpinRef.current = () => {
        for (const n of N) if (n.fix) { n.fix = false; n.vx = 0; n.vy = 0; }
        syncPins();
        k = Math.max(k, 0.4);
        wake();
      };
    }
    syncPins();
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(drawRaf);
      cancelAnimationFrame(idleRaf);
      ro?.disconnect();
      if (unpinRef) unpinRef.current = null;
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("mouseleave", onLeave);
      canvas.removeEventListener("contextmenu", onContext);
      canvas.removeEventListener("mousedown", onDown);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDblClick);
    };
  }, [data]);
}

function MapPanel({ host }) {
  if (host?.workspacePath) panelWorkspace = host.workspacePath;
  const [data, setData] = useState(lastResult);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(new Set());
  const [sent, setSent] = useState(false);
  const [pinnedCount, setPinnedCount] = useState(0);
  const svgRef = useRef(null), tipRef = useRef(null), unpinRef = useRef(null);
  const open = (p) => (host?.openFile ? host.openFile(p) : console.warn("[Knowledge Map] openFile 없음", p));

  const refresh = () => { setBusy(true); runScan().finally(() => setBusy(false)); };
  useEffect(() => {
    listeners.add(setData);
    const prev = lastResult();
    if (!prev || Date.now() - prev.scannedAt > 60000) refresh();
    return () => listeners.delete(setData);
  }, []);
  useEffect(() => {
    if (!data) return;
    const ack = loadSet(ACK_KEY);
    setFresh((prev) => new Set([...prev, ...data.issues.filter((i) => !ack.has(i.key)).map((i) => i.key)]));
    saveSet(ACK_KEY, data.issues);
  }, [data]);
  useGraph(svgRef, tipRef, data, open, setPinnedCount, unpinRef);

  if (!data) return h("div", { className: "km-root km-empty" }, fsys ? "점검하는 중이에요..." : "확장이 아직 켜지지 않았어요.");
  if (!data.nodes.length) {
    const w = data.where;
    return h("div", { className: "km-root km-empty" },
      h("div", null,
        h("p", null, w ? "이 워크스페이스에서 찾을 지식 파일이 없어요. 아래 위치에 md 파일을 두면 다음 점검부터 보여요." : "열린 워크스페이스가 없어요. 워크스페이스를 열고 다시 점검하세요."),
        w ? h("ul", null, [
          ["Claude 메모리", w.memory || "Claude 설정 폴더를 찾지 못했어요"], ["위키", w.wiki], ["조사 자료", w.research],
          ["스킬", w.skills + "\\*\\SKILL.md"], ["AGENTS.md", w.agents],
        ].map(([k, v]) => h("li", { key: k }, `${k}: ${v}`))) : null,
        h("button", { onClick: refresh, disabled: busy }, busy ? "점검하는 중..." : "지금 다시 점검")));
  }
  const counts = {};
  for (const n of data.nodes) counts[n.kind] = (counts[n.kind] || 0) + 1;
  const section = (type) => {
    const list = data.issues.filter((i) => i.type === type);
    return h("details", { key: type, className: "km-issue", open: list.length > 0 && (type !== "orphan" || list.length < 15) },
      h("summary", null, ISSUE_TYPES[type], h("span", { className: "km-count" + (list.length ? " bad" : "") }, list.length || "✓")),
      h("ul", null, list.length ? list.slice(0, 300).map((i) =>
        h("li", { key: i.key, title: i.path, onClick: () => open(i.path) }, fresh.has(i.key) ? h("span", { className: "km-new" }, "새") : null, i.text)
      ) : h("li", { className: "km-none" }, "없어요")));
  };
  const maxCount = Math.max(...Object.values(counts));
  const stat = (label, value, tone) => h("div", { className: "km-stat" + (tone ? " " + tone : "") }, h("b", null, value), h("span", null, label));
  return h("div", { className: "km-root" },
    h("aside", { className: "km-side" },
      h("header", { className: "km-head" },
        h("h2", null, "Knowledge Map"),
        h("div", { className: "km-meta" }, `${new Date(data.scannedAt).toLocaleString()} 점검 · ${data.ms} ms`)),
      h("div", { className: "km-stats" },
        stat("지식", data.nodes.length),
        stat("연결", data.links.length),
        stat("문제", data.issues.length, data.issues.length ? "bad" : "ok")),
      h("div", { className: "km-actions" },
        h("button", { className: "km-btn", onClick: refresh, disabled: busy }, busy ? h("span", { className: "km-spin" }) : "↻", busy ? " 점검하는 중" : " 다시 점검"),
        pinnedCount ? h("button", { className: "km-btn", onClick: () => unpinRef.current?.() }, `📌 고정 풀기 ${pinnedCount}`) : null,
        ai && data.issues.length ? h("button", {
          className: "km-btn primary",
          disabled: sent,
          onClick: () => { setSent(true); reportIssues(data).catch((e) => { console.error("[Knowledge Map] 보고 실패", e); setSent(false); }); },
        }, sent ? "✓ 님블에 보냈어요" : `✦ 문제 ${data.issues.length}건 고쳐 달라고 보내기`) : null),
      h("h3", null, "종류"),
      h("ul", { className: "km-legend" }, Object.entries(KINDS).filter(([k]) => counts[k]).map(([k, v]) =>
        h("li", { key: k, style: { "--c": v.color } },
          h("i"), h("span", null, v.label), h("b", null, counts[k]),
          h("em", { style: { width: (counts[k] / maxCount) * 100 + "%" } })))),
      h("h3", null, "점검"),
      Object.keys(ISSUE_TYPES).map(section),
      h("details", { className: "km-help" },
        h("summary", null, "다루는 법"),
        h("p", null, "점을 누르면 파일이 열려요. 점을 끌면 그 자리에 고정되고, 우클릭하면 고정이 풀려요. 빈 곳을 끌면 화면이 옮겨지고, 휠로 확대하고, 두 번 누르면 전체를 맞춰요."),
        h("p", null, "님블을 열 때와 10분마다 자동으로 점검해요."))),
    h("canvas", { ref: svgRef, className: "km-graph" }),
    h("div", { ref: tipRef, className: "km-tip" }));
}

export const panels = { map: { component: MapPanel } };
