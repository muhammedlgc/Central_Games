// Copia a interface (HTML/CSS/JS) para dist/renderer. Funciona no Windows, Mac e Linux.
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'src', 'renderer');
const dest = path.join(__dirname, '..', 'dist', 'renderer');
fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(src, dest, { recursive: true });
console.log('Interface copiada para dist/renderer');
