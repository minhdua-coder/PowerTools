'use strict';
// Gom trang tĩnh vào dist/ và gắn phiên bản vào URL css/js để trình duyệt không dùng cache cũ.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');
const version = (process.env.GITHUB_SHA || String(Date.now())).slice(0, 12);

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist);
for (const dir of ['css', 'js']) fs.cpSync(path.join(root, dir), path.join(dist, dir), { recursive: true });

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/(src|href)="((?:js|css)\/[^"]+)"/g, (m, attr, file) => {
  if (!fs.existsSync(path.join(dist, file))) throw new Error('index.html trỏ tới file không tồn tại: ' + file);
  return `${attr}="${file}?v=${version}"`;
});
fs.writeFileSync(path.join(dist, 'index.html'), html);
console.log('Đã build dist/ phiên bản ' + version);
