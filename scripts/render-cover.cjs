// Run with npx electron scripts/render-cover.cjs on Windows with Microsoft YaHei.
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

app.commandLine.appendSwitch('force-device-scale-factor', '1')
const docs = path.resolve(__dirname, '../docs')

async function render() {
  const page = fs.readFileSync(path.join(docs, 'index.html'), 'utf8')
  const art = page.match(/<svg class="landscape"[^>]*>([\s\S]*?)<\/svg>/)[1]
    .replace(/<path fill="#fae2bf".*\/>/, '')
    .replace('cx="360" cy="59" r="34"', 'cx="392" cy="41" r="49"')
    .replace('M225 31', 'M281 16')
    .replace('opacity=".19" d="M0 0h540v168H0z"', 'opacity=".058" d="M0 -102h540v270H0z"')
  const icon = fs.readFileSync(path.join(docs, 'favicon.svg'), 'utf8')
    .replace(/<rect x="8"[^>]*\/>/, '').replaceAll('#000000', '#1b312d')
  const html = `<!doctype html><meta charset="utf-8"><style>
    html, body { height:100% }
    body { margin:0; color:#1b312d; background:linear-gradient(#fff9ed,#faeace 46%,#f8d6a8 73%); font-family:"Segoe UI",sans-serif }
    .art { position:absolute; inset:0; width:100% }
    header { position:absolute; left:72px; top:65px; display:flex; align-items:center; gap:14px }
    header svg { width:133px; margin-right:-12px }
    strong { font-size:96px; letter-spacing:-5px; font-weight:700; line-height:1; margin-top:-11px }
    b { font:700 55px "Microsoft YaHei"; border-left:2px solid #c7bca5; padding:0 0 4px 28px; margin-left:20px; line-height:1 }
    section { position:absolute; top:209px; left:103px; font:600 43px "Microsoft YaHei"; letter-spacing:-1.5px; color:#ae4325 }
    i { display:block; font:italic 31px Georgia; color:#45544a; margin-top:12px; letter-spacing:-.4px }
  </style>
  <svg class="art" viewBox="0 -102 540 270">${art}</svg>
  <header>${icon}<strong>BeiyeMD</strong><b>北页</b></header>
  <section>Markdown，打开就能写。<i>Open Markdown. Start writing.</i></section>`
  const win = new BrowserWindow({ width: 1280, height: 640, show: false, useContentSize: true, frame: false })
  const painted = new Promise(resolve => win.once('ready-to-show', resolve))
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
  await painted
  const png = (await win.webContents.capturePage()).toPNG()
  fs.writeFileSync(path.join(docs, 'social', 'beiyemd-cover.png'), png)
  console.log('Cover rendered:', png.length)
}

app.whenReady().then(render).then(() => app.exit(0)).catch(error => {
  console.error(error)
  app.exit(1)
})
