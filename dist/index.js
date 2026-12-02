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
let fsys = null, ai = null;

// 점검 문제를 새 AI 세션에 넘겨 고치게 해요. 응답은 기다리지 않아요.
function reportIssues(data) {
  const lines = data.issues.map((i) => `- [${ISSUE_TYPES[i.type]}] ${i.text} (${i.path})`).join("\n");
  const prompt = `Knowledge Map 점검에서 문제 ${data.issues.length}건이 나왔어요. 하나씩 확인하고 고쳐 주세요.\n` +
    "위키 상위 페이지(하위 폴더가 있는 페이지)의 \"가리키지 않는 문서\"는 잘못 잡힌 것이니 건너뛰세요. " +
    "파일을 지워야 하면 지우지 말고 먼저 물어보세요.\n\n" + lines;
  return ai.sendPrompt({ prompt, sessionName: "지식 점검 문제 수정" });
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

export function runScan() {
  if (!fsys) return Promise.resolve(lastResult());
  if (!running) {
    running = scanOnce()
      .then((r) => {
        last = r;
        try { localStorage.setItem(storeKey(LAST_KEY), JSON.stringify(r)); } catch {}
        notifyNew(r);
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
function useGraph(svgRef, tipRef, data, onOpen) {
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !data) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const W = svg.clientWidth || 800, H = svg.clientHeight || 600, NS = "http://www.w3.org/2000/svg";
    const bad = new Set(data.issues.filter((i) => i.type !== "count").map((i) => key(i.path)));
    const kinds = Object.keys(KINDS);
    const N = data.nodes.map((n) => {
      const a = (kinds.indexOf(n.kind) / kinds.length) * Math.PI * 2;
      return { ...n, x: W / 2 + Math.cos(a) * 220 + Math.random() * 60, y: H / 2 + Math.sin(a) * 220 + Math.random() * 60, vx: 0, vy: 0, r: 3 + Math.sqrt(n.deg) * 1.6 };
    });
    const byId = new Map(N.map((n) => [n.id, n]));
    const L = data.links.map((l) => ({ s: byId.get(l.source), t: byId.get(l.target) })).filter((l) => l.s && l.t);
    const g = document.createElementNS(NS, "g");
    svg.appendChild(g);
    const el = (t, p) => { const e = document.createElementNS(NS, t); for (const k in p) e.setAttribute(k, p[k]); g.appendChild(e); return e; };
    for (const l of L) l.e = el("line", { class: "km-link" });
    const tip = tipRef.current;
    for (const n of N) {
      n.c = el("circle", { r: n.r, fill: KINDS[n.kind].color, class: bad.has(n.id) ? "km-node km-bad" : "km-node" });
      n.l = el("text", { class: "km-label" });
      n.l.textContent = n.deg >= 20 ? n.title : "";
      n.c.addEventListener("mousemove", (e) => {
        tip.style.display = "block";
        tip.style.left = e.clientX + 14 + "px";
        tip.style.top = e.clientY + 14 + "px";
        tip.textContent = "";
        const b = document.createElement("b");
        b.textContent = n.title;
        tip.append(b, document.createElement("br"), `${KINDS[n.kind].label}, 연결 ${n.deg}`, document.createElement("br"), n.path);
        if (n.desc) tip.append(document.createElement("br"), n.desc);
      });
      n.c.addEventListener("mouseleave", () => { tip.style.display = "none"; });
      n.c.addEventListener("mousedown", (e) => {
        const sx = e.clientX, sy = e.clientY, ox = n.x, oy = n.y;
        let moved = false;
        const mv = (ev) => { moved ||= Math.hypot(ev.clientX - sx, ev.clientY - sy) > 3; n.x = ox + (ev.clientX - sx) * scale(); n.y = oy + (ev.clientY - sy) * scale(); n.fix = true; k = Math.max(k, 0.3); };
        const up = () => { n.fix = false; window.removeEventListener("mousemove", mv); if (!moved) onOpen(n.path); };
        window.addEventListener("mousemove", mv);
        window.addEventListener("mouseup", up, { once: true });
      });
    }
    let k = 1, raf = 0, zoomed = false;
    const vb = { x: 0, y: 0, w: W, h: H };
    const scale = () => vb.w / (svg.clientWidth || W);
    const setVB = () => svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    // 사용자가 휠로 확대하기 전까지는 그림 전체가 보이게 맞춰요.
    const fit = () => {
      if (zoomed || !N.length) return;
      const xs = N.map((n) => n.x), ys = N.map((n) => n.y);
      const x0 = Math.min(...xs) - 20, y0 = Math.min(...ys) - 20, w = Math.max(...xs) - x0 + 20, h = Math.max(...ys) - y0 + 20;
      const r = Math.max(w / W, h / H);
      Object.assign(vb, { w: W * r, h: H * r, x: x0 - (W * r - w) / 2, y: y0 - (H * r - h) / 2 });
      setVB();
    };
    const onWheel = (e) => {
      e.preventDefault();
      zoomed = true;
      const f = e.deltaY > 0 ? 1.15 : 1 / 1.15, rect = svg.getBoundingClientRect();
      const px = vb.x + ((e.clientX - rect.left) / rect.width) * vb.w, py = vb.y + ((e.clientY - rect.top) / rect.height) * vb.h;
      Object.assign(vb, { x: px - (px - vb.x) * f, y: py - (py - vb.y) * f, w: vb.w * f, h: vb.h * f });
      setVB();
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    svg.addEventListener("dblclick", () => { zoomed = false; fit(); });
    // 점이 아닌 곳을 끌면 화면을 옮겨요.
    const onPan = (e) => {
      if (e.button !== 0 || e.target.tagName === "circle") return;
      e.preventDefault();
      const sx = e.clientX, sy = e.clientY, ox = vb.x, oy = vb.y, s = scale();
      zoomed = true;
      svg.style.cursor = "grabbing";
      const mv = (ev) => { vb.x = ox - (ev.clientX - sx) * s; vb.y = oy - (ev.clientY - sy) * s; setVB(); };
      window.addEventListener("mousemove", mv);
      window.addEventListener("mouseup", () => { svg.style.cursor = ""; window.removeEventListener("mousemove", mv); }, { once: true });
    };
    svg.addEventListener("mousedown", onPan);
    const tick = () => {
      for (const a of N) for (const b of N) {
        if (a === b) continue;
        const dx = a.x - b.x, dy = a.y - b.y, d = dx * dx + dy * dy + 0.01;
        if (d < 30000) { a.vx += (dx / d) * 40 * k; a.vy += (dy / d) * 40 * k; }
      }
      for (const l of L) {
        const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y, d = Math.hypot(dx, dy) || 1, f = (d - 50) * 0.01 * k;
        l.s.vx += (dx / d) * f; l.s.vy += (dy / d) * f; l.t.vx -= (dx / d) * f; l.t.vy -= (dy / d) * f;
      }
      for (const n of N) {
        n.vx += (W / 2 - n.x) * 0.003 * k; n.vy += (H / 2 - n.y) * 0.003 * k;
        if (!n.fix) { n.x += n.vx; n.y += n.vy; }
        n.vx *= 0.6; n.vy *= 0.6;
        n.c.setAttribute("cx", n.x); n.c.setAttribute("cy", n.y);
        n.l.setAttribute("x", n.x + n.r + 2); n.l.setAttribute("y", n.y + 3);
      }
      for (const l of L) { l.e.setAttribute("x1", l.s.x); l.e.setAttribute("y1", l.s.y); l.e.setAttribute("x2", l.t.x); l.e.setAttribute("y2", l.t.y); }
      k *= 0.99;
      fit();
      // 식으면 멈춰서 CPU 를 쓰지 않아요. 끌면 다시 움직여요.
      raf = k > 0.02 ? requestAnimationFrame(tick) : 0;
    };
    raf = requestAnimationFrame(tick);
    const wake = () => { if (!raf) raf = requestAnimationFrame(tick); };
    svg.addEventListener("mousedown", wake);
    return () => { cancelAnimationFrame(raf); svg.removeEventListener("mousedown", wake); svg.removeEventListener("mousedown", onPan); svg.removeEventListener("wheel", onWheel); };
  }, [data]);
}

function MapPanel({ host }) {
  if (host?.workspacePath) panelWorkspace = host.workspacePath;
  const [data, setData] = useState(lastResult);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(new Set());
  const [sent, setSent] = useState(false);
  const svgRef = useRef(null), tipRef = useRef(null);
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
  useGraph(svgRef, tipRef, data, open);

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
    return h("details", { key: type, open: type !== "orphan" || list.length < 15 },
      h("summary", null, `${ISSUE_TYPES[type]} (${list.length})`),
      h("ul", null, list.length ? list.slice(0, 300).map((i) =>
        h("li", { key: i.key, title: i.path, onClick: () => open(i.path) }, fresh.has(i.key) ? h("span", { className: "km-new" }, "새") : null, i.text)
      ) : h("li", { className: "km-none" }, "없어요")));
  };
  return h("div", { className: "km-root" },
    h("aside", { className: "km-side" },
      h("h2", null, `지식 ${data.nodes.length}개, 연결 ${data.links.length}개`),
      h("div", { className: "km-meta" }, "점을 누르면 파일이 열려요. 빈 곳을 끌면 화면이 옮겨지고, 휠로 확대하고, 두 번 누르면 전체를 맞춰요."),
      h("div", { className: "km-meta" }, `${new Date(data.scannedAt).toLocaleString()} 점검 (${data.ms} ms). 님블을 열 때와 10분마다 자동으로 돌아요.`),
      h("button", { onClick: refresh, disabled: busy }, busy ? "점검하는 중..." : "지금 다시 점검"),
      ai && data.issues.length ? h("button", {
        disabled: sent,
        onClick: () => { setSent(true); reportIssues(data).catch((e) => { console.error("[Knowledge Map] 보고 실패", e); setSent(false); }); },
      }, sent ? "님블에 보냈어요" : `문제 ${data.issues.length}건 고쳐 달라고 보내기`) : null,
      h("ul", { className: "km-legend" }, Object.entries(KINDS).filter(([k]) => counts[k]).map(([k, v]) =>
        h("li", { key: k }, h("i", { style: { background: v.color } }), `${v.label} ${counts[k]}`))),
      Object.keys(ISSUE_TYPES).map(section)),
    h("svg", { ref: svgRef, className: "km-graph" }),
    h("div", { ref: tipRef, className: "km-tip" }));
}

export const panels = { map: { component: MapPanel } };
