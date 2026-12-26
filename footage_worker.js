// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// Makes one file for footage.js, step by step; each step is answered with { error }, null when it went well.
//   { step: 'open', dir, name, size }     the file, made or taken over, of `size` bytes
//   { step: 'write', at, bytes }          a piece of it
//   { step: 'close' }                     it is on the disk. After an error it is closed already
                                                                                                                                                                       
let file                                    = null;
const STEPS = {
  async open({ dir, name, size }                                                                ) { file = await (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle(); file.truncate(size); },
  write({ at, bytes }                                   ) { if (file .write(bytes, { at }) !== bytes.length) throw new DOMException('not all of it was written', 'QuotaExceededError'); },      // the disk is full
  close() { file .flush(); shut(); },
};
const shut = () => { if (file) file.close(); file = null; };      // before the answer: until then it cannot be deleted
onmessage = async ({ data }                           ) => {
  let error                                           = null;
  try { await (STEPS[data.step]                                  )(data); } catch (e) { error = { name: (e         ).name, message: (e         ).message }; shut(); }
  postMessage({ error });
};
