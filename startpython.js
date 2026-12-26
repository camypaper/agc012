// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// Pyodide with the product's Python in it (py.zip) and the page's parts in their places (trial_glue.install): how every worker that needs Python begins
// (worker.js, collect/page/scan_worker.js). All of it is read from the folder this file is in.
// @ts-expect-error: pyodide/ is put beside this file by web/site/build.sh and is not in the repository
import {loadPyodide} from './pyodide/pyodide.mjs?v=3230a7bd51';

/** What is used of Pyodide here. */
                       
                                                 
                                                                                    
                                                         
                                                         
                                   
                                                 
                                                     
                                
                                
  

/** done(part): 'pyodide', 'packages', 'files' and 'import', each when it is over. say(text, err): what Python prints (not given: the console). */
export async function startPython({done = () => {}, say}                                                                              = {}) {
  const py          = await loadPyodide({indexURL: new URL('pyodide/', import.meta.url).href});
  done('pyodide');
  await py.loadPackage(['numpy', 'opencv-python']);
  done('packages');
  const got = await fetch(new URL('py.zip?v=8489b5a36d', import.meta.url)); if (!got.ok) throw new Error('py.zip: ' + got.status);
  py.unpackArchive(await got.arrayBuffer(), 'zip', {extractDir: '/app'});
  done('files');
  if (say) { py.setStdout({batched: s => say(s, false)}); py.setStderr({batched: s => say(s, true)}); }
  py.runPython(`
import os, sys
os.environ['SPLAT_WEAPON_REF'] = '/app/weapon_ref/weapons'
sys.path.insert(0, '/app/analyzer'); sys.path.insert(0, '/app')
import trial_glue
trial_glue.install()
`);
  done('import');
  return py;
}
