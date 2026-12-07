#!/usr/bin/env node
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, relative, resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const distDir = join(root, 'dist');
const webDir = join(distDir, 'web');
const target = process.argv[2] || 'web';

function ensureWebBuilt() {
  if (!existsSync(join(webDir, 'index.html'))) {
    throw new Error('dist/web/index.html missing; run `vite build` first');
  }
}

function finalizeWeb() {
  ensureWebBuilt();
  cpSync(join(root, 'platforms/pwa/manifest.webmanifest'), join(webDir, 'manifest.webmanifest'));
  cpSync(join(root, 'platforms/pwa/sw.js'), join(webDir, 'sw.js'));
  const iconSrc = join(root, 'brand/whysignage-icon-dark.svg');
  if (existsSync(iconSrc)) {
    cpSync(iconSrc, join(webDir, 'icon.svg'));
  }
  console.log('[build:web] Finalized PWA assets in dist/web');
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function collectFiles(dir, base = dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectFiles(full, base));
    } else if (st.isFile()) {
      out.push({ full, rel: relative(base, full).replace(/\\/g, '/') });
    }
  }
  return out;
}

function writeZipArchive(sourceDir, outZipPath) {
  const files = collectFiles(sourceDir);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const data = readFileSync(file.full);
    const compressed = deflateRawSync(data);
    const crc = crc32(data);
    const nameBuf = Buffer.from(file.rel, 'utf8');

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    localParts.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  writeFileSync(outZipPath, Buffer.concat([...localParts, centralBuf, eocd]));
}

function buildTizen() {
  finalizeWeb();
  const tizenStage = join(distDir, 'tizen');
  rmSync(tizenStage, { recursive: true, force: true });
  mkdirSync(tizenStage, { recursive: true });
  cpSync(webDir, tizenStage, { recursive: true });
  cpSync(join(root, 'platforms/tizen/config.xml'), join(tizenStage, 'config.xml'));
  cpSync(join(root, 'platforms/tizen/sssp_config.xml'), join(tizenStage, 'sssp_config.xml'));

  const wgtPath = join(distDir, 'whysignage-tizen.wgt');
  writeZipArchive(tizenStage, wgtPath);
  console.log(`[build:tizen] Packaged ${wgtPath}`);
}

function buildWebOS() {
  finalizeWeb();
  const webosStage = join(distDir, 'webos');
  rmSync(webosStage, { recursive: true, force: true });
  mkdirSync(webosStage, { recursive: true });
  cpSync(webDir, webosStage, { recursive: true });
  cpSync(join(root, 'platforms/webos/appinfo.json'), join(webosStage, 'appinfo.json'));
  const iconSrc = join(root, 'brand/whysignage-icon-dark.svg');
  if (existsSync(iconSrc)) {
    cpSync(iconSrc, join(webosStage, 'icon.svg'));
  }
  console.log(`[build:webos] Staged LG webOS package directory at ${webosStage}`);

  try {
    execFileSync('ares-package', ['-o', distDir, webosStage], { stdio: 'inherit' });
    console.log('[build:webos] Built .ipk via ares-package');
  } catch {
    console.log('[build:webos] ares-package CLI not installed; dist/webos staging ready');
  }
}

if (target === 'web') finalizeWeb();
else if (target === 'tizen') buildTizen();
else if (target === 'webos') buildWebOS();
else {
  console.error(`Unknown target: ${target}`);
  process.exit(1);
}
