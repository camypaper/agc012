// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// The videos of the matches that came from a camera: one file each, on the disk of this browser (OPFS) and only for as long as the page is open.
// It knows of files alone: not of the camera, nor of what a match is, nor of the page. How the room is kept is known only in here.
//
// Only one tab has them (a Web Lock, which goes when the tab closes or dies). The tab that gets it first deletes all that was left there: what a
// closed page left cannot be shown any more, and what a killed one left may be written halfway.
//
// Room for one more match is kept: an empty file of ROOM bytes (`spare`), which the next match is written into and which is then cut to its length.
// Making it costs nothing (it is not written to). Whether the disk is really held by it depends on the file system: on Linux it is not, and only the
// limit of the browser is seen (12/25: a file of 400 MB could be made where 299 MB were free). So a match that finds no room when it is written is
// tried again, too, each time with the oldest one deleted that nobody plays.
//
//   const footage = await openFootage({ letGo });      null: another tab has them, and nothing of its was touched
//   letGo(id, when)                asked before a file is deleted: true once nobody plays it. when: 'left': it settles when the one who plays it has left
//                                  it; 'unused': false when somebody does; 'now': it is to be given up at once. When it fails, the file stays, and it is
//                                  asked for again after the next match. Not asked when the page is closed
//   footage.room                   there is room for the next match
//   await footage.add(id, clip)    writes a match -> its File. clip: { size, bytes(a, b) }, bytes: gives that part of the mp4 (a promise of an Uint8Array,
//                                  which is given away). null: it was cleared meanwhile. It fails when it cannot be written (QuotaExceededError: no
//                                  room) or bytes fails, and leaves nothing behind
//   footage.add(id, clip, true)   ..of a match whose whole video comes later: no other one is deleted for it, it is not counted (openFootage keep), and it is the first to go
//   footage.stay(id)               nothing else comes for that match: it is one like the others
//   footage.need(bytes)            so much is to be kept for the next match from now on (what is kept already stays as it is)
//   footage.has(id)                it is there, and was not cleared or dropped
//   await footage.drop(id)         deletes one, without asking
//   await footage.settled()        the ones over `keep` are gone, and the room for the next is made (add does not wait for it; the next add does)
//   await footage.clear()          deletes all of them, also the one being played
//   await footage.close()          the same, and leaves the place to another tab
const PLACE = 'camera', LOCK = 'agc012b-camera', ROOM = 1024 * 1048576, STEP = 4 * 1048576, LIMIT = 120000;

export async function openFootage({ letGo, keep = 5, room = ROOM }) {
  const free = await hold(LOCK);
  if (!free) return null;
  let dir;
  try { dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(PLACE, { create: true }); await empty(dir); }
  catch (e) { free(); throw e; }
  const own = Date.now().toString(36);      // a file that could not be deleted is not written over
  let n = 0, spare = null, open = true;     // spare: the name of the empty file
  let list = [];                            // { id, name, file: null while it is written, asked: letGo('left') has not answered yet, part: add(.., true) }, in the order they were added
  let turn = Promise.resolve();             // writing, deleting the old ones and making room: one after the other
  const inTurn = f => { const done = turn.then(f); turn = done.catch(() => {}); return done; };

  const remove = name => dir.removeEntry(name).catch(e => { if (e.name !== 'NotFoundError') console.log(`footage: ${name}: ${e}`); });
  const erase = async x => { list = list.filter(y => y !== x); if (x.name) await remove(x.name); };
  const noRoom = e => e.name === 'QuotaExceededError';
  // the oldest one that is not being played is deleted. false: there is none
  async function giveUpOldest() {
    for (const x of list.filter(x => x.file).sort((a, b) => +b.part - +a.part)) if (await letGo(x.id, 'unused').catch(() => false)) { await erase(x); return true; }
    return false;
  }
  // a file, made or written over; without room for it, once more for each old one that can go
  async function make(name, what, part = false) {
    while (true) {
      try { await put(dir, name, what); return; }
      catch (e) { if (part || !noRoom(e) || !await giveUpOldest()) { await remove(name); throw e; } }
    }
  }
  async function reserve(part = false) {
    if (spare || !open) return;
    const name = `${own}-${++n}.mp4`;
    try { await make(name, { size: room }, part); } catch (e) { console.log(`footage: no room: ${e}`); return; }
    if (open) spare = name; else await remove(name);
  }
  async function tidy() {
    for (const x of list.filter(x => x.file && !x.part).slice(0, -keep)) {
      if (x.asked) continue;
      try {
        if (await letGo(x.id, 'unused')) { await erase(x); continue; }
        x.asked = true;
        letGo(x.id, 'left').then(() => inTurn(async () => { await erase(x); await reserve(); }), () => { x.asked = false; });
      } catch (e) { console.log(`footage: ${x.name}: ${e}`); }
    }
    await reserve();
  }
  await inTurn(reserve);

  function add(id, clip, part = false) {
    const x = { id, name: '', file: null, asked: false, part };
    list.push(x);
    const done = inTurn(async () => {
      try {
        await reserve(part);
        if (!spare) throw new DOMException('no room for a match', 'QuotaExceededError');
        x.name = spare; spare = null;
        await make(x.name, clip, part);
        x.file = await (await dir.getFileHandle(x.name)).getFile();
      } catch (e) { await erase(x); throw e; }
      if (list.includes(x)) return x.file;
      await erase(x); return null;
    });
    inTurn(part ? () => reserve(true) : tidy);
    return done;
  }
  async function drop(id) {
    await Promise.all(list.filter(x => x.id === id && x.file).map(erase));
    inTurn(reserve);
  }
  async function clear(ask = true) {
    const was = list; list = [];            // one that is being written is deleted by add, when it has been
    await Promise.all(was.filter(x => x.file).map(async x => { if (ask) await letGo(x.id, 'now').catch(() => {}); await erase(x); }));
    inTurn(reserve);                        // there may be room now
  }
  async function wipe(ask) { open = false; const s = spare; spare = null; await Promise.all([clear(ask), s && remove(s)]); }
  addEventListener('pagehide', e => { if (!e.persisted) wipe(false); });      // the page is closed: mostly they are gone before it is; if not, the next one deletes them
  return { get room() { return !!spare; }, need(bytes) { room = bytes; }, add, drop, stay(id) { for (const x of list) if (x.id === id) x.part = false; inTurn(tidy); }, has: id => list.some(x => x.id === id), clear: () => clear(), settled: () => inTurn(() => {}), async close() { await wipe(true); await inTurn(() => {}); free(); } };
}

// the lock, held until the function it gives is called; null when another tab has it
function hold(name) {
  return new Promise((ok, no) => {
    navigator.locks.request(name, { ifAvailable: true }, lock => lock ? new Promise(free => ok(free)) : ok(null)).catch(no);
  });
}

async function empty(dir) {
  const names = []; for await (const name of dir.keys()) names.push(name);
  // one that is still held by a tab that is just closing stays until the next time
  for (const name of names) await dir.removeEntry(name).catch(e => console.log(`footage: ${name}: ${e}`));
}

// A file of `size` bytes, with what bytes(a, b) gives in it (without it: empty). A worker for each: only a worker can write without a copy of it all in
// memory, and one that dies or hangs takes nothing with it. A few MB at a time, and the next piece is asked for only when the one before is written
async function put(dir, name, { size, bytes }) {
  const w = new Worker(new URL('footage_worker.js?v=4b33d828f4', import.meta.url));
  const ask = (what, give = []) => {
    let late;
    return new Promise((/** @type {(v?: unknown) => void} */ ok, no) => {
      w.onmessage = ({ data }) => data.error ? no(new DOMException(data.error.message, data.error.name)) : ok();
      w.onerror = e => no(new Error(e.message || 'footage_worker.js?v=4b33d828f4'));
      late = setTimeout(() => no(new Error('the disk does not answer')), LIMIT);
      w.postMessage(what, give);
    }).finally(() => clearTimeout(late));
  };
  try {
    await ask({ step: 'open', dir, name, size });
    for (let at = 0; bytes && at < size; at += STEP) {
      let piece;
      try { piece = await bytes(at, Math.min(size, at + STEP)); } catch (e) { await ask({ step: 'close' }).catch(() => {}); throw e; }
      await ask({ step: 'write', at, bytes: piece }, [piece.buffer]);
    }
    await ask({ step: 'close' });
  } finally { w.terminate(); }
}
