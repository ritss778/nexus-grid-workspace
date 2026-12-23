// Adds every Lucide icon (the set the dashboard uses) to the shell's icon file; names already there stay as they are.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
const src = '/opt/nexus-grid/frontend/node_modules/lucide-react/dist/esm/icons/', out = '/opt/nexus-grid/winshell/godot/assets/icons/icons.json'
const map = JSON.parse(readFileSync(out, 'utf8')); let n = 0
for (const f of readdirSync(src)) {
  if (!f.endsWith('.js') && !f.endsWith('.mjs')) continue
  const code = readFileSync(src + f, 'utf8'); const m = code.match(/createLucideIcon\("[^"]+", (\[[\s\S]*?\])\);/); if (!m) continue
  const node = new Function('return ' + m[1])(), name = 'lucide:' + f.replace(/\.m?js$/, '').replace(/-(?=[0-9])/g, ''); if (map[name]) continue
  const at = o => Object.entries(o).filter(([k]) => k !== 'key').map(([k, v]) => ` ${k}="${String(v).replace(/"/g, '&quot;')}"`).join('')
  map[name] = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${node.map(([t, a]) => `<${t}${at(a)}/>`).join('')}</svg>`; n++
}
writeFileSync(out, JSON.stringify(map)); console.log(n, 'added,', Object.keys(map).length, 'icons,', JSON.stringify(map).length, 'bytes')
