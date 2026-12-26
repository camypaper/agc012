// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// 1 試合分の映像（pool.js の cut が返す、parts のあるもの。または File）を、ブラウザ版の解析（/site/analyzer.js、約束は web/site/analyzer.d.ts）に読ませる。
// marks: 相手のデスの印も読む。places: マップの位置と塗りも読む（デスした場所は時間がかかるので読まない）。tick: 毎秒、worker からの知らせで呼ばれる（裏のタブでも遅れない）。受け取りの worker がいない間は、ページのタイマーから呼ぶ。
// base: 解析のファイルのあるフォルダ。on: ビューアの材料も受け取るとき、その知らせ（frame、view）を渡す関数
const WAITS = new Set(), tick = () => { for (const f of [...WAITS]) f(); WAITS.clear(); };
let READING = null;                                          // 動いている解析。進み具合は READING.status
async function analyse(mem, limitSec, marks, places, {base = '/site/', on = null} = {}) {
  // File でなければ、毎回新しいオブジェクトで渡す（File は、呼ぶ人が毎回新しく作る）。解析は、前に失敗したことを映像ごとに覚えている
  const video = mem instanceof File ? mem : {name: mem.name, size: mem.size, parts: mem.parts}, options = {kill_marks: !!marks, maps: !!places, workers: 1, base}, t = performance.now(); let over = false;
  const read = async () => {
    Analysis.probeDecoder();                                 // 最初の 1 回だけ調べる。待たない
    while (!over) {                                          // 時間切れのあとは、読み直しを始めない
      const finder = READING = Analysis.findMatches(video, options), matches = await finder.matches, results = {};
      if (over) return null;                                 // ちょうど時間切れになった
      if (!matches.length) throw new Error(finder.status.partial ? '途中までしか解析できませんでした' : '試合が見つかりませんでした');
      const job = READING = Analysis.createAnalyzer(video, matches.slice(0, 1), options);
      const end = await new Promise(ok => { job.subscribe(['done'], m => { results[m.match] = m.result; }); if (on) job.subscribe(['frame', 'view'], m => { if (!over) on(m); }); job.subscribe(['end'], ok); job.start(); });
      if (end.how === 'restart') continue;
      if (end.how !== 'finished') throw end;
      const files = {}; for (const [k, v] of Object.entries(Analysis.resultFiles(matches, results))) if (/(^|\/)(matches\.json|summary\.json|[a-z_]+\.csv)$/.test(k)) files[k] = v;
      const T = /** @type {any} */ (job.measured().T);                            // 計測用（中身は約束していない）
      return {files, readSec: (performance.now() - t) / 1000, heapMB: T && T.workers.map(x => x.wasm_heap_mb || (x.T || {}).wasm_heap_mb)};
    }
    return null;      // out of time: the race has already ended with the error of late()
  };
  const late = async () => { while (!over) { await new Promise(ok => WAITS.add(ok)); if (!over && performance.now() - t > limitSec * 1000) throw new Error('解析が終わりません'); } };
  try { return await Promise.race([read(), /** @type {Promise<never>} */ (late())]); }
  catch (e) { throw e instanceof Error ? e : new Error(READING.measured().error || e.reason || e.kind || e.how); }      // Error でなければ、解析の終わり方（End）。記録には、短くする前の文を残す
  finally { over = true; if (READING) READING.stop(); READING = null; }   // ワーカーを残さない
}
