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

// Gói service để tải từ tab Cấu hình. Liệt kê rõ từng file: không bao giờ gom .env/config.env thật trên máy.
const { createZip } = require('./zip');
const read = (...p) => fs.readFileSync(path.join(root, ...p));
const crlf = (buf) => Buffer.from(buf.toString('utf8').replace(/\r?\n/g, '\r\n'));
const files = [
  { name: 'HUONG-DAN.txt', data: crlf(read('service', 'HUONG-DAN.txt')) },
  { name: 'config.env', data: crlf(read('.env.example')) },
  { name: 'start.bat', data: crlf(read('service', 'start.bat')) },
  { name: 'serve.js', data: read('serve.js') },
  { name: 'index.html', data: Buffer.from(html) }
];
for (const dir of ['css', 'js']) {
  for (const e of fs.readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const file = path.join(e.parentPath || e.path, e.name);
    files.push({ name: path.relative(root, file).split(path.sep).join('/'), data: fs.readFileSync(file) });
  }
}
fs.mkdirSync(path.join(dist, 'downloads'));
fs.writeFileSync(path.join(dist, 'downloads', 'powertools-service.zip'),
  createZip(files.map((f) => ({ ...f, name: 'powertools-service/' + f.name }))));
console.log('Đã đóng gói powertools-service.zip (' + files.length + ' file)');
