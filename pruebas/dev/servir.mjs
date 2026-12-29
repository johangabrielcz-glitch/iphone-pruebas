#!/usr/bin/env node
// Servidor estático con Range (WebKit lo exige para video): node servir.mjs <carpeta> <puerto>
import http from 'node:http'
import { createReadStream, statSync, existsSync } from 'node:fs'
import { join, extname, resolve } from 'node:path'
const raiz = resolve(process.argv[2] || '.'), puerto = Number(process.argv[3] || 8099)
const tipos = { '.html': 'text/html; charset=utf-8', '.mp4': 'video/mp4', '.js': 'text/javascript', '.json': 'application/json' }
http.createServer((req, resp) => {
  const u = new URL(req.url, 'http://x').pathname
  const f = join(raiz, u === '/' ? 'index.html' : u)
  if (!f.startsWith(raiz) || !existsSync(f) || !statSync(f).isFile()) { resp.writeHead(404); return resp.end('no') }
  const { size } = statSync(f), tipo = tipos[extname(f)] || 'application/octet-stream'
  const r = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '')
  if (r) {
    const a = r[1] ? +r[1] : 0, z = r[2] ? Math.min(+r[2], size - 1) : size - 1
    resp.writeHead(206, { 'content-type': tipo, 'accept-ranges': 'bytes', 'content-range': `bytes ${a}-${z}/${size}`, 'content-length': z - a + 1 })
    return createReadStream(f, { start: a, end: z }).pipe(resp)
  }
  resp.writeHead(200, { 'content-type': tipo, 'accept-ranges': 'bytes', 'content-length': size }); createReadStream(f).pipe(resp)
}).listen(puerto, '127.0.0.1')
