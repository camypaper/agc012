// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// 映像（共有されたタブかカメラ）を受け取り、試合ごとに切り出す。カメラを選んで開くところと、担当のワーカー 2 つ（capture_worker.js、scan_worker.js）の起動と知らせの受け渡し。
// 使うのは、配信をためるページ（main.js）と、カメラで見返す画面（web/site/camera.js）。ここは、どちらの状態も画面も知らない
const Receive = {
  // 声のための加工は全部切る。ゲームの音を削るほか、通話中とみなされて、PC のほかの音が小さくなることがある
  RAW: {echoCancellation: false, noiseSuppression: false, autoGainControl: false},
  // カメラの名前は許可のあとでないと分からないので、許可を取ったらすぐ閉じて、一覧を返す
  async cameras() {
    const named = async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.label);
    let list = await named(); if (list.length) return list;
    let st = null;
    try { st = await navigator.mediaDevices.getUserMedia({video: true, audio: false}); list = await named(); }
    catch (e) { list = await named(); if (!list.length) throw e; }             // 最初のカメラが使用中でも、許可が取れていればほかを選べる
    finally { if (st) for (const t of st.getTracks()) t.stop(); }
    if (!list.length) throw new DOMException('', 'NotFoundError');
    return list;
  },
  // resizeMode none: カメラの出す大きさのまま受け取る（ブラウザに縮めさせると、16:9 でないカメラは端が切られる）
  // least: なるべく守ってほしい条件（守れる出し方があるときだけ効く）。大きいほど遅いカメラで、大きさより fps を選ばせるのに使う
  async open(id, {w, h, fps, least = null}) {
    const st = await navigator.mediaDevices.getUserMedia({video: {deviceId: {exact: id}, width: {ideal: w}, height: {ideal: h}, frameRate: {ideal: fps}, resizeMode: {exact: 'none'}, ...(least && {advanced: [least]})}, audio: false});
    const track = st.getVideoTracks()[0]; track.contentHint = 'motion'; return track;
  },
  // 音の入力（キャプチャーボード、マイクなど）の一覧。ask: まだなら許可を求める（名前は許可のあとでないと分からない）。false で、許可がまだなら空
  async sounds(ask) {
    const named = async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.label && d.deviceId !== 'default' && d.deviceId !== 'communications');      // その 2 つは、ほかのどれかの別名
    let list = await named(); if (list.length || !ask) return list;
    try { for (const t of (await navigator.mediaDevices.getUserMedia({audio: this.RAW})).getTracks()) t.stop(); list = await named(); }
    catch (e) { list = await named(); if (!list.length) throw e; }             // cameras() と同じ: 最初の入力が使用中でも、ほかを選べる
    return list;
  },
  async openSound(id) {
    return (await navigator.mediaDevices.getUserMedia({audio: {deviceId: {exact: id}, ...this.RAW, channelCount: {ideal: 2}}, video: false})).getAudioTracks()[0];
  },
  // カメラを開けなかった理由と、することを言う。button: 押してもらうボタンの名前
  cameraError(e, button) {
    if (e.name === 'NotAllowedError') return `カメラの使用が許可されませんでした。アドレス欄のアイコンからカメラを許可して、もう一度「${button}」を押してください。`;
    if (e.name === 'NotReadableError' || e.name === 'AbortError') return 'カメラを開けませんでした。このカメラを使っているほかのアプリを閉じてから、もう一度押してください。';
    if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return `カメラが見つかりません。OBS で「仮想カメラ開始」を押してから、もう一度「${button}」を押してください。`;
    return `カメラを開けませんでした（${e.message || e.name || e}）`;
  },
  // track の映像を受け取りはじめる。video: capture_worker.js に渡す設定 {mbps, maxMB, w, h, own, stills, camera, shared}。own: w と h は上限で、映像は届いた大きさになる（capture_worker.js sized）。shared: false なら、clip の映像に parts がなく、{copy: {id, a, b}} を送って写しをもらう（pool.js）。scan: 時計の担当に渡す {after, n, lost, early}。early: 試合が始まったこと（begin）も知らせる。
  // sound: 試合の映像に入れる音 {track, shift}。どこから来た音のトラックでもよい。shift: 音を遅らせる秒数。止めるのは呼ぶ側。なければ、音の処理は何も読み込まない
  // at: ワーカーのあるフォルダ、site: 解析のファイルのあるフォルダ（どちらもページから見た場所）。
  // on: stats（毎秒）、events(知らせの配列, 時計, 担当の速さ, 延長中か（時計は出ない）)、clip(試合, 映像)、copy(写し。頼んだ順に来る)、grown と early（切り出す前から読むとき。web/site/ahead.js）、piece、full、ended（映像の終わり）、last（切り出しも全部済んだ）、
  //     mute(理由)（音だけが終わった。映像は続く。映像の終わりに合わせて終わったときは呼ばない）、
  //     silent（毎秒の知らせが来ない間、代わりに毎秒）、fell(理由)（どちらかの担当が落ちた。両方終わらせてから呼ぶ。続けるなら、もう一度 start する）
  // 返すもの: postMessage（受け取りの担当へ）、terminate。terminate のあとは、何も呼ばない（tick も止まるので、担当がいない間は、呼ぶ側が毎秒 tick を呼ぶ）。始められなければ例外を出す
  start(track, {video, scan, sound = null, at = '', site = '/site/', on}) {
    const s = new Worker(`${at}scan_worker.js?v=4b33d828f4&site=${encodeURIComponent(site)}`, {type: 'module'}), w = new Worker(`${at}capture_worker.js?v=4b33d828f4`, {type: 'module'});
    let live = true, ended = false, beat = performance.now(), missed = 0;
    const terminate = () => { live = false; clearInterval(watch); s.terminate(); w.terminate(); }, broke = (who, why) => { if (live) { terminate(); on.fell(`${who}: ${why}`); } };
    // 裏のページのタイマーは遅れるので、時刻だけでなく回数も見る（スリープから起きた直後に、落ちたと誤解しない）
    const watch = setInterval(() => {
      if (performance.now() - beat < 5000) { missed = 0; return; }
      missed++; on.silent(); if (live && !ended && missed > 3 && performance.now() - beat > 60000) broke('受け取り', '60 秒返事がない');
    }, 1000);
    w.onerror = e => broke('受け取り', e.message || 'worker'); s.onerror = e => broke('時計の読み取り', e.message || 'worker');
    s.postMessage({begin: true, ...scan});
    s.onmessage = ({data: m}) => { if (!live) return; if (m.error) broke('時計の読み取り', m.error); else if (m.read) w.postMessage({read: true}); else if (m.events) on.events(m.events, m.clock, m.scan, !!m.over); else if (m.finished) w.postMessage({last: true}); };
    w.onmessage = ({data: m}) => {
      if (!live) return;
      if (m.error) broke('受け取り', m.error); else if (m.frame) s.postMessage(m, [m.frame.buf.buffer]); else if (m.gap || m.quiet != null) s.postMessage(m);
      else if (m.full) on.full(); else if (m.clip) on.clip(m.clip, m.mem); else if ('copy' in m) on.copy(m.copy); else if ('grown' in m) on.grown(m.grown); else if (m.early) on.early(m.early); else if (m.piece) on.piece(m.piece); else if (m.stats) { beat = performance.now(); on.stats(m.stats); }
      else if (m.ended != null) { ended = true; on.ended(); s.postMessage({finish: true}); } else if (m.last) on.last(); else if (m.mute) on.mute(m.mute);
    };
    try {
      const {readable} = new MediaStreamTrackProcessor({track, maxBufferSize: 30});
      let heard = null;
      if (sound) try { heard = {readable: new MediaStreamTrackProcessor({track: sound.track, maxBufferSize: 100}).readable, shift: sound.shift, code: `${site}sound.js?v=4b33d828f4`}; } catch (e) { setTimeout(() => { if (live) on.mute(String(e)); }); }
      w.postMessage({readable, ...video, ...(heard && {sound: heard})}, heard ? [readable, heard.readable] : [readable]);
    } catch (e) { terminate(); throw e; }                    // 始められなかった。担当を残さない
    return {postMessage: m => w.postMessage(m), terminate};
  },
};
