/* ==========================================================================
   Readwright Offline EPUB2 / EPUB3 Inspector (epub-inspector-engine.mjs)
   Isomorphic ES Module (Browser + Node 20+) · Zero External Dependencies
   - Parses binary .epub ZIP archives (Stored method 0 + Deflate method 8)
   - Extracts container.xml, OPF 2.0/3.0 Dublin Core metadata & cover dimensions
   - Audits Manifest vs ZIP orphans/missing files, Spine, NCX + NAV TOC targets,
     inline <script> & remote http(s) resource leaks, and CJK + Latin reading time
   - Includes buildSampleEpubBytes(presetName) for instant 1-click browser testing
   ========================================================================== */

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8');

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32EpubBytes(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

// Wraps raw payload in RFC 1951 (DEFLATE) BTYPE=00 blocks so synthetic .epub
// chapters genuinely use ZIP compression method 8 synchronously in browser + Node
function encodeDeflateRawStoredBlocks(rawBytes) {
  const maxBlock = 32768;
  const blockCount = Math.max(1, Math.ceil(rawBytes.length / maxBlock));
  const out = new Uint8Array(rawBytes.length + blockCount * 5);
  let inOff = 0;
  let outOff = 0;

  for (let b = 0; b < blockCount; b++) {
    const isFinal = b === blockCount - 1;
    const chunkLen = Math.min(maxBlock, rawBytes.length - inOff);
    const nlen = (~chunkLen) & 0xFFFF;
    out[outOff] = isFinal ? 0x01 : 0x00;
    out[outOff + 1] = chunkLen & 0xFF;
    out[outOff + 2] = (chunkLen >>> 8) & 0xFF;
    out[outOff + 3] = nlen & 0xFF;
    out[outOff + 4] = (nlen >>> 8) & 0xFF;
    out.set(rawBytes.subarray(inOff, inOff + chunkLen), outOff + 5);
    inOff += chunkLen;
    outOff += 5 + chunkLen;
  }
  return out;
}

async function inflateDeflateRaw(compressedBytes, maxOutputBytes = 25 * 1024 * 1024) {
  if (typeof globalThis.DecompressionStream !== 'function') {
    throw new Error('DecompressionStream("deflate-raw") is required (Node 20+ or modern browser)');
  }
  const ds = new globalThis.DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  const writePromise = writer.write(compressedBytes)
    .then(() => writer.close())
    .catch(() => {});

  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxOutputBytes) {
        await reader.cancel();
        throw new Error(`Decompressed entry exceeds safety cap (${maxOutputBytes} bytes)`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  await writePromise;

  const merged = new Uint8Array(total);
  let pos = 0;
  for (const ch of chunks) {
    merged.set(ch, pos);
    pos += ch.byteLength;
  }
  return merged;
}

export function buildEpubZipArchive(entries) {
  const dosTime = (10 << 11) | (30 << 5) | 0;
  const dosDate = ((2026 - 1980) << 9) | (12 << 5) | 29;

  const prepared = entries.map((e) => {
    const nameBytes = TEXT_ENCODER.encode(e.name);
    const uncompBytes = e.data instanceof Uint8Array
      ? e.data
      : TEXT_ENCODER.encode(String(e.data));
    const method = e.method === 8 ? 8 : 0;
    const compBytes = method === 8
      ? (e.preCompressedBytes || encodeDeflateRawStoredBlocks(uncompBytes))
      : uncompBytes;
    const crc = crc32EpubBytes(uncompBytes);
    return {
      name: e.name,
      nameBytes,
      method,
      uncompBytes,
      compBytes,
      crc,
    };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const p of prepared) {
    localSize += 30 + p.nameBytes.length + p.compBytes.length;
    centralSize += 46 + p.nameBytes.length;
  }

  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  let offset = 0;
  const localOffsets = [];

  for (const p of prepared) {
    localOffsets.push(offset);
    // Per EPUB OCF spec, mimetype entry should carry flags=0 (pure ASCII) and method=0
    const flags = p.name === 'mimetype' ? 0x0000 : 0x0800;
    view.setUint32(offset, 0x04034B50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, flags, true);
    view.setUint16(offset + 8, p.method, true);
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, p.crc, true);
    view.setUint32(offset + 18, p.compBytes.length, true);
    view.setUint32(offset + 22, p.uncompBytes.length, true);
    view.setUint16(offset + 26, p.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true);
    out.set(p.nameBytes, offset + 30);
    out.set(p.compBytes, offset + 30 + p.nameBytes.length);
    offset += 30 + p.nameBytes.length + p.compBytes.length;
  }

  const centralStart = offset;
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    const flags = p.name === 'mimetype' ? 0x0000 : 0x0800;
    view.setUint32(offset, 0x02014B50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    view.setUint16(offset + 8, flags, true);
    view.setUint16(offset + 10, p.method, true);
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, p.crc, true);
    view.setUint32(offset + 20, p.compBytes.length, true);
    view.setUint32(offset + 24, p.uncompBytes.length, true);
    view.setUint16(offset + 28, p.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    view.setUint32(offset + 42, localOffsets[i], true);
    out.set(p.nameBytes, offset + 46);
    offset += 46 + p.nameBytes.length;
  }

  view.setUint32(offset, 0x06054B50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, offset - centralStart, true);
  view.setUint32(offset + 16, centralStart, true);
  view.setUint16(offset + 20, 0, true);

  return out;
}

function decodeXmlEntities(str) {
  if (!str || str.indexOf('&') === -1) return str || '';
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, d) => {
      const code = parseInt(d, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    });
}

function parseXmlAttrs(attrStr) {
  const attrs = {};
  if (!attrStr) return attrs;
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] !== undefined ? m[2] : m[3] || '');
  }
  return attrs;
}

function resolveZipPath(baseDir, relativeHref) {
  const cleanHref = decodeURIComponent(String(relativeHref || '').split('#')[0].split('?')[0]).trim();
  if (!cleanHref) return '';
  const combined = baseDir ? `${baseDir}/${cleanHref}` : cleanHref;
  const segments = combined.replace(/\\/g, '/').split('/');
  const out = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      out.pop();
    } else {
      out.push(seg);
    }
  }
  return out.join('/');
}

function getDirName(filePath) {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? '' : filePath.slice(0, idx);
}

export function detectImageDimensions(bytes) {
  if (!bytes || bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR width/height at offsets 16..23
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47 &&
    bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A
  ) {
    return {
      format: 'PNG',
      width: view.getUint32(16, false),
      height: view.getUint32(20, false),
    };
  }

  // GIF87a / GIF89a
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return {
      format: 'GIF',
      width: view.getUint16(6, true),
      height: view.getUint16(8, true),
    };
  }

  // JPEG: FF D8 ... SOF0/SOF1/SOF2 markers
  if (bytes[0] === 0xFF && bytes[1] === 0xD8) {
    let pos = 2;
    while (pos + 9 < bytes.length) {
      if (bytes[pos] !== 0xFF) {
        pos++;
        continue;
      }
      const marker = bytes[pos + 1];
      if (marker === 0xFF) {
        pos++;
        continue;
      }
      if (marker === 0xD8 || marker === 0xD9 || (marker >= 0xD0 && marker <= 0xD7)) {
        pos += 2;
        continue;
      }
      const segLen = view.getUint16(pos + 2, false);
      if (segLen < 2) break;
      if (
        (marker >= 0xC0 && marker <= 0xC3) ||
        (marker >= 0xC5 && marker <= 0xC7) ||
        (marker >= 0xC9 && marker <= 0xCB) ||
        (marker >= 0xCD && marker <= 0xCF)
      ) {
        return {
          format: 'JPEG',
          height: view.getUint16(pos + 5, false),
          width: view.getUint16(pos + 7, false),
        };
      }
      pos += 2 + segLen;
    }
  }

  return null;
}

const CJK_CHAR_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]/g;
const LATIN_WORD_RE = /[A-Za-z0-9\u00C0-\u024F\u0400-\u04FF]+(?:['’-][A-Za-z0-9\u00C0-\u024F\u0400-\u04FF]+)*/g;

export function countChapterWordsAndCjk(xhtmlText, options = {}) {
  const latinWpm = Number(options.latinWpm) > 0 ? Number(options.latinWpm) : 230;
  const cjkCpm = Number(options.cjkCpm) > 0 ? Number(options.cjkCpm) : 420;

  const bodyOnly = String(xhtmlText || '')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');

  const plain = decodeXmlEntities(bodyOnly);
  const cjkMatches = plain.match(CJK_CHAR_RE);
  const cjkChars = cjkMatches ? cjkMatches.length : 0;

  const withoutCjk = plain.replace(CJK_CHAR_RE, ' ');
  const latinMatches = withoutCjk.match(LATIN_WORD_RE);
  const latinWords = latinMatches ? latinMatches.length : 0;

  const readingMinutes = (latinWords / latinWpm) + (cjkChars / cjkCpm);
  return {
    latinWords,
    cjkChars,
    readingMinutes,
  };
}

function extractFirstHeading(xhtmlText) {
  const m = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(xhtmlText || '');
  if (m) {
    const clean = decodeXmlEntities(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (clean) return clean;
  }
  const tm = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(xhtmlText || '');
  if (tm) {
    const clean = decodeXmlEntities(tm[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (clean) return clean;
  }
  return '';
}

function extractIdsFromXhtml(xhtmlText) {
  const ids = new Set();
  const re = /\b(?:id|name)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
  let m;
  while ((m = re.exec(xhtmlText || '')) !== null) {
    const val = (m[1] || m[2] || '').trim();
    if (val) ids.add(val);
  }
  return ids;
}

function parseOpfDocument(opfXml, opfDir) {
  const pkgMatch = /<package\b([^>]*)>/i.exec(opfXml);
  const pkgAttrs = pkgMatch ? parseXmlAttrs(pkgMatch[1]) : {};
  const epubVersion = pkgAttrs.version || 'Unknown';

  const extractDcValues = (tagLocal) => {
    const re = new RegExp(`<(?:dc:)?${tagLocal}\\b[^>]*>([\\s\\S]*?)<\\/(?:dc:)?${tagLocal}>`, 'gi');
    const out = [];
    let m;
    while ((m = re.exec(opfXml)) !== null) {
      const val = decodeXmlEntities(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
      if (val) out.push(val);
    }
    return out;
  };

  let modified = null;
  const modMatch = /<meta\b[^>]*property\s*=\s*["']dcterms:modified["'][^>]*>([\s\S]*?)<\/meta>/i.exec(opfXml);
  if (modMatch) {
    modified = decodeXmlEntities(modMatch[1]).trim() || null;
  }

  let epub2CoverId = null;
  const metaRe = /<meta\b([^>]*)\/?>/gi;
  let mm;
  while ((mm = metaRe.exec(opfXml)) !== null) {
    const attrs = parseXmlAttrs(mm[1]);
    if ((attrs.name || '').toLowerCase() === 'cover' && attrs.content) {
      epub2CoverId = attrs.content;
    }
  }

  const manifest = [];
  const manifestById = new Map();
  const manifestBlockMatch = /<manifest\b[^>]*>([\s\S]*?)<\/manifest>/i.exec(opfXml);
  const manifestXml = manifestBlockMatch ? manifestBlockMatch[1] : opfXml;
  const itemRe = /<item\b([^>]*)\/?>/gi;
  let im;
  while ((im = itemRe.exec(manifestXml)) !== null) {
    const attrs = parseXmlAttrs(im[1]);
    if (!attrs.href) continue;
    const properties = (attrs.properties || '').split(/\s+/).filter(Boolean);
    const zipPath = resolveZipPath(opfDir, attrs.href);
    const item = {
      id: attrs.id || '',
      href: attrs.href,
      zipPath,
      mediaType: attrs['media-type'] || '',
      properties,
    };
    manifest.push(item);
    if (item.id) manifestById.set(item.id, item);
  }

  const spineBlockMatch = /<spine\b([^>]*)>([\s\S]*?)<\/spine>/i.exec(opfXml);
  const spineAttrs = spineBlockMatch ? parseXmlAttrs(spineBlockMatch[1]) : {};
  const spineXml = spineBlockMatch ? spineBlockMatch[2] : '';
  const spine = [];
  const itemrefRe = /<itemref\b([^>]*)\/?>/gi;
  let sm;
  while ((sm = itemrefRe.exec(spineXml)) !== null) {
    const attrs = parseXmlAttrs(sm[1]);
    if (attrs.idref) {
      spine.push({
        idref: attrs.idref,
        linear: (attrs.linear || 'yes').toLowerCase() !== 'no',
      });
    }
  }

  // Locate cover item
  let coverItem = manifest.find((it) => it.properties.includes('cover-image')) || null;
  if (!coverItem && epub2CoverId && manifestById.has(epub2CoverId)) {
    coverItem = manifestById.get(epub2CoverId);
  }
  if (!coverItem) {
    coverItem = manifest.find(
      (it) => it.mediaType.startsWith('image/') && /(?:^|\/)cover\.(?:png|jpe?g|webp|gif|svg)$/i.test(it.href)
    ) || null;
  }

  const titles = extractDcValues('title');
  const creators = extractDcValues('creator');
  const languages = extractDcValues('language');
  const identifiers = extractDcValues('identifier');
  const publishers = extractDcValues('publisher');
  const dates = extractDcValues('date');

  return {
    epubVersion,
    metadata: {
      title: titles[0] || '',
      allTitles: titles,
      creators,
      language: languages[0] || '',
      allLanguages: languages,
      identifier: identifiers[0] || '',
      publisher: publishers[0] || '',
      date: dates[0] || '',
      modified,
    },
    manifest,
    manifestById,
    spine,
    spineTocNcxId: spineAttrs.toc || null,
    coverItem,
  };
}

function parseNcxToc(ncxXml, ncxDir) {
  const entries = [];
  const navPointRe = /<navPoint\b([^>]*)>([\s\S]*?)(?=<navPoint\b|<\/navPoint>)/gi;
  // Sequential tag scan preserves exact reading order & depth even across nested navPoints
  let depth = 0;
  let currentLabel = '';
  const tagRe = /<(\/?)(navPoint|text|content)\b([^>]*?)(\/?)>/gi;
  let m;

  while ((m = tagRe.exec(ncxXml)) !== null) {
    const isClose = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrStr = m[3] || '';
    const isSelfClose = m[4] === '/';

    if (tag === 'navpoint' && !isClose) {
      depth++;
      currentLabel = '';
    } else if (tag === 'navpoint' && isClose) {
      depth = Math.max(0, depth - 1);
    } else if (tag === 'text' && !isClose && depth > 0) {
      const endText = ncxXml.indexOf('</', tagRe.lastIndex);
      if (endText !== -1) {
        currentLabel = decodeXmlEntities(ncxXml.slice(tagRe.lastIndex, endText).replace(/<[^>]+>/g, '')).trim();
      }
    } else if (tag === 'content' && !isClose && depth > 0) {
      const attrs = parseXmlAttrs(attrStr);
      if (attrs.src) {
        const [rawFile, fragment] = attrs.src.split('#');
        entries.push({
          source: 'NCX',
          depth,
          label: currentLabel || attrs.src,
          rawHref: attrs.src,
          targetZipPath: resolveZipPath(ncxDir, rawFile),
          fragment: fragment || null,
        });
      }
      if (isSelfClose) {
        // no-op
      }
    }
  }
  void navPointRe;
  return entries;
}

function parseEpub3NavToc(navXhtml, navDir) {
  // Isolate <nav epub:type="toc"> or role="doc-toc" (fallback to first <nav>)
  let navBlock = '';
  const tocNavRe = /<nav\b([^>]*)>([\s\S]*?)<\/nav>/gi;
  let nm;
  let firstNav = '';
  while ((nm = tocNavRe.exec(navXhtml)) !== null) {
    if (!firstNav) firstNav = nm[2];
    if (/(?:epub:type|role)\s*=\s*["'][^"']*(?:toc|doc-toc)\b/i.test(nm[1])) {
      navBlock = nm[2];
      break;
    }
  }
  const targetXml = navBlock || firstNav;
  if (!targetXml) return [];

  const entries = [];
  let olDepth = 0;
  const tokenRe = /<(\/?)(ol|a)\b([^>]*)>/gi;
  let m;

  while ((m = tokenRe.exec(targetXml)) !== null) {
    const isClose = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrStr = m[3] || '';

    if (tag === 'ol' && !isClose) {
      olDepth++;
    } else if (tag === 'ol' && isClose) {
      olDepth = Math.max(0, olDepth - 1);
    } else if (tag === 'a' && !isClose) {
      const attrs = parseXmlAttrs(attrStr);
      const closeA = /<\/a\s*>/gi;
      closeA.lastIndex = tokenRe.lastIndex;
      const cm = closeA.exec(targetXml);
      const rawLabel = cm ? targetXml.slice(tokenRe.lastIndex, cm.index) : '';
      if (cm) tokenRe.lastIndex = closeA.lastIndex;

      const label = decodeXmlEntities(rawLabel.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
      const href = (attrs.href || '').trim();
      if (!href) continue;
      const isExternal = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href);
      const [rawFile, fragment] = href.split('#');
      entries.push({
        source: 'EPUB3_NAV',
        depth: Math.max(1, olDepth),
        label: label || href,
        rawHref: href,
        isExternal,
        targetZipPath: isExternal ? null : resolveZipPath(navDir, rawFile),
        fragment: fragment || null,
      });
    }
  }

  return entries;
}

function formatDurationMinutes(totalMinutes) {
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return '0 min';
  const rounded = Math.max(1, Math.round(totalMinutes));
  if (rounded < 60) return `${rounded} min`;
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins === 0 ? `${hrs}h` : `${hrs}h ${mins}m`;
}

export async function inspectEpubBytes(inputBytes, options = {}) {
  const bytes = inputBytes instanceof Uint8Array
    ? inputBytes
    : new Uint8Array(inputBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latinWpm = Number(options.latinWpm) > 0 ? Number(options.latinWpm) : 230;
  const cjkCpm = Number(options.cjkCpm) > 0 ? Number(options.cjkCpm) : 420;
  const oversizedAssetThreshold = Number(options.oversizedAssetBytes) || 2 * 1024 * 1024;

  const issues = [];
  const addIssue = (severity, code, message, location = null) => {
    issues.push({ severity, code, message, location });
  };

  if (bytes.length < 22) {
    throw new Error('File is too small to be a valid ZIP/EPUB archive');
  }

  let eocdOffset = -1;
  const minSearch = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minSearch; i--) {
    if (view.getUint32(i, true) === 0x06054B50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid EPUB archive: ZIP End of Central Directory signature not found');
  }

  const totalZipEntries = view.getUint16(eocdOffset + 10, true);
  const centralStart = view.getUint32(eocdOffset + 16, true);

  const zipEntries = new Map();
  const orderedEntryNames = [];
  let ptr = centralStart;

  for (let i = 0; i < totalZipEntries; i++) {
    if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014B50) {
      throw new Error(`Corrupt ZIP Central Directory header at entry ${i}`);
    }
    const method = view.getUint16(ptr + 10, true);
    const crc = view.getUint32(ptr + 16, true);
    const compSize = view.getUint32(ptr + 20, true);
    const uncompSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);

    const rawName = TEXT_DECODER.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith('/')) continue; // directory entry

    if (rawName.includes('..') || rawName.startsWith('/') || rawName.includes('\\')) {
      addIssue('error', 'ZIP_PATH_TRAVERSAL', `Suspicious archive path "${rawName}" contains path traversal or non-POSIX separators.`, rawName);
    }

    if (uncompSize > oversizedAssetThreshold) {
      addIssue('warning', 'OVERSIZED_ASSET', `Uncompressed entry "${rawName}" is ${(uncompSize / (1024 * 1024)).toFixed(2)} MB.`, rawName);
    }

    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compSlice = bytes.subarray(dataStart, dataStart + compSize);

    orderedEntryNames.push(rawName);
    zipEntries.set(rawName, {
      index: i,
      name: rawName,
      method,
      crc,
      compSize,
      uncompSize,
      localExtraLen,
      compSlice,
      cachedBytes: null,
    });
  }

  const readEntryBytes = async (entryName) => {
    const entry = zipEntries.get(entryName);
    if (!entry) return null;
    if (entry.cachedBytes) return entry.cachedBytes;

    let outBytes;
    if (entry.method === 0) {
      outBytes = entry.compSlice;
    } else if (entry.method === 8) {
      outBytes = await inflateDeflateRaw(entry.compSlice);
    } else {
      addIssue('error', 'UNSUPPORTED_ZIP_METHOD', `Entry "${entryName}" uses unsupported ZIP compression method ${entry.method}.`, entryName);
      return null;
    }
    entry.cachedBytes = outBytes;
    return outBytes;
  };

  const readEntryText = async (entryName) => {
    const b = await readEntryBytes(entryName);
    return b ? TEXT_DECODER.decode(b) : null;
  };

  // OCF mimetype check
  const mimetypeEntry = zipEntries.get('mimetype');
  if (!mimetypeEntry) {
    addIssue('error', 'MISSING_MIMETYPE', 'Required OCF "mimetype" file is missing from the EPUB root.', 'mimetype');
  } else {
    if (orderedEntryNames[0] !== 'mimetype') {
      addIssue('warning', 'MIMETYPE_NOT_FIRST', 'OCF "mimetype" should be the very first entry in the ZIP archive.', 'mimetype');
    }
    if (mimetypeEntry.method !== 0) {
      addIssue('error', 'MIMETYPE_COMPRESSED', 'OCF "mimetype" entry must be stored uncompressed (ZIP method 0).', 'mimetype');
    }
    const mtText = (await readEntryText('mimetype') || '').trim();
    if (mtText !== 'application/epub+zip') {
      addIssue('error', 'INVALID_MIMETYPE_VALUE', `Expected "application/epub+zip" in mimetype, found "${mtText}".`, 'mimetype');
    }
  }

  // Locate OPF via META-INF/container.xml
  const containerXml = await readEntryText('META-INF/container.xml');
  if (!containerXml) {
    addIssue('error', 'MISSING_CONTAINER_XML', 'META-INF/container.xml is missing from the archive.', 'META-INF/container.xml');
    return {
      valid: false,
      archiveBytes: bytes.length,
      zipEntryCount: zipEntries.size,
      epubVersion: 'Unknown',
      opfPath: null,
      metadata: {},
      cover: { present: false },
      toc: { format: 'NONE', totalLinks: 0, brokenLinks: 0, entries: [] },
      manifestAudit: { declaredCount: 0, missingFiles: [], orphanZipFiles: [] },
      readingStats: { totalChapters: 0, totalLatinWords: 0, totalCjkChars: 0, estimatedMinutes: 0, formattedReadingTime: '0 min', chapters: [] },
      issues,
    };
  }

  const rootfileMatch = /<rootfile\b([^>]*)\/?>/i.exec(containerXml);
  const rootfileAttrs = rootfileMatch ? parseXmlAttrs(rootfileMatch[1]) : {};
  const opfPath = resolveZipPath('', rootfileAttrs['full-path'] || '');
  const opfXml = opfPath ? await readEntryText(opfPath) : null;

  if (!opfXml) {
    addIssue('error', 'MISSING_OPF_PACKAGE', `OPF package "${opfPath || '(empty)'}" referenced by container.xml does not exist in ZIP.`, opfPath);
    return {
      valid: false,
      archiveBytes: bytes.length,
      zipEntryCount: zipEntries.size,
      epubVersion: 'Unknown',
      opfPath,
      metadata: {},
      cover: { present: false },
      toc: { format: 'NONE', totalLinks: 0, brokenLinks: 0, entries: [] },
      manifestAudit: { declaredCount: 0, missingFiles: [], orphanZipFiles: [] },
      readingStats: { totalChapters: 0, totalLatinWords: 0, totalCjkChars: 0, estimatedMinutes: 0, formattedReadingTime: '0 min', chapters: [] },
      issues,
    };
  }

  const opfDir = getDirName(opfPath);
  const opf = parseOpfDocument(opfXml, opfDir);

  // Metadata completeness checks
  if (!opf.metadata.title) {
    addIssue('error', 'MISSING_DC_TITLE', 'OPF metadata is missing required <dc:title>.', opfPath);
  }
  if (!opf.metadata.language) {
    addIssue('error', 'MISSING_DC_LANGUAGE', 'OPF metadata is missing required <dc:language>.', opfPath);
  }
  if (!opf.metadata.identifier) {
    addIssue('warning', 'MISSING_DC_IDENTIFIER', 'OPF metadata is missing <dc:identifier> (UUID/ISBN).', opfPath);
  }
  if (String(opf.epubVersion).startsWith('3') && !opf.metadata.modified) {
    addIssue('warning', 'MISSING_DCTERMS_MODIFIED', 'EPUB 3 package is missing <meta property="dcterms:modified"> timestamp.', opfPath);
  }

  // Manifest vs ZIP integrity
  const manifestPaths = new Set();
  const missingManifestFiles = [];
  for (const item of opf.manifest) {
    manifestPaths.add(item.zipPath);
    if (!zipEntries.has(item.zipPath)) {
      missingManifestFiles.push({
        id: item.id,
        href: item.href,
        resolvedZipPath: item.zipPath,
        mediaType: item.mediaType,
      });
      addIssue('error', 'MISSING_MANIFEST_FILE', `Manifest item "${item.id}" references missing ZIP file "${item.zipPath}".`, item.zipPath);
    }
  }

  const systemAllowed = new Set([
    'mimetype',
    opfPath,
  ]);
  const orphanZipFiles = [];
  for (const zipName of zipEntries.keys()) {
    if (systemAllowed.has(zipName) || zipName.startsWith('META-INF/')) continue;
    if (!manifestPaths.has(zipName)) {
      orphanZipFiles.push(zipName);
      addIssue('warning', 'ORPHAN_ZIP_FILE', `Archive file "${zipName}" is not declared in OPF <manifest>.`, zipName);
    }
  }

  // Cover inspection
  let cover = { present: false, zipPath: null, mediaType: null, byteLength: 0, width: null, height: null, format: null };
  if (opf.coverItem && zipEntries.has(opf.coverItem.zipPath)) {
    const coverBytes = await readEntryBytes(opf.coverItem.zipPath);
    const dims = detectImageDimensions(coverBytes);
    cover = {
      present: true,
      zipPath: opf.coverItem.zipPath,
      mediaType: opf.coverItem.mediaType,
      byteLength: coverBytes ? coverBytes.length : 0,
      width: dims ? dims.width : null,
      height: dims ? dims.height : null,
      format: dims ? dims.format : null,
    };
  } else if (opf.coverItem) {
    addIssue('error', 'MISSING_COVER_FILE', `Declared cover image "${opf.coverItem.zipPath}" is missing from the archive.`, opf.coverItem.zipPath);
  } else {
    addIssue('warning', 'NO_COVER_DECLARED', 'No cover image item declared in OPF metadata or manifest properties.', opfPath);
  }

  // Cache chapter texts & HTML ID anchors for TOC fragment verification and reading stats
  const xhtmlTextCache = new Map();
  const xhtmlIdCache = new Map();
  const getChapterIds = async (zipPath) => {
    if (xhtmlIdCache.has(zipPath)) return xhtmlIdCache.get(zipPath);
    const txt = xhtmlTextCache.has(zipPath) ? xhtmlTextCache.get(zipPath) : await readEntryText(zipPath);
    if (txt !== null) xhtmlTextCache.set(zipPath, txt);
    const ids = extractIdsFromXhtml(txt || '');
    xhtmlIdCache.set(zipPath, ids);
    return ids;
  };

  // TOC inspection (EPUB3 nav.xhtml + EPUB2 toc.ncx)
  const navItem = opf.manifest.find((it) => it.properties.includes('nav')) || null;
  let ncxItem = (opf.spineTocNcxId && opf.manifestById.get(opf.spineTocNcxId)) || null;
  if (!ncxItem) {
    ncxItem = opf.manifest.find((it) => it.mediaType === 'application/x-dtbncx+xml' || /\.ncx$/i.test(it.href)) || null;
  }

  let tocEntries = [];
  let tocFormat = 'NONE';
  if (navItem && zipEntries.has(navItem.zipPath)) {
    const navText = await readEntryText(navItem.zipPath);
    tocEntries = parseEpub3NavToc(navText || '', getDirName(navItem.zipPath));
    tocFormat = ncxItem && zipEntries.has(ncxItem.zipPath) ? 'EPUB3_NAV+NCX' : 'EPUB3_NAV';
  } else if (ncxItem && zipEntries.has(ncxItem.zipPath)) {
    const ncxText = await readEntryText(ncxItem.zipPath);
    tocEntries = parseNcxToc(ncxText || '', getDirName(ncxItem.zipPath));
    tocFormat = 'EPUB2_NCX';
  } else {
    addIssue('error', 'MISSING_TOC_DOCUMENT', 'No readable EPUB3 navigation document or EPUB2 NCX table of contents found.', opfPath);
  }

  let brokenTocLinks = 0;
  const auditedTocEntries = [];
  const titleByZipPath = new Map();

  for (const t of tocEntries) {
    let status = 'OK';
    if (t.isExternal) {
      status = 'EXTERNAL_TOC_LINK';
      brokenTocLinks++;
      addIssue('warning', 'EXTERNAL_TOC_LINK', `TOC entry "${t.label}" points to external URL "${t.rawHref}".`, t.rawHref);
    } else if (!t.targetZipPath || !zipEntries.has(t.targetZipPath)) {
      status = 'BROKEN_FILE';
      brokenTocLinks++;
      addIssue('error', 'BROKEN_TOC_LINK', `TOC entry "${t.label}" points to missing file "${t.targetZipPath || t.rawHref}".`, t.rawHref);
    } else {
      if (!titleByZipPath.has(t.targetZipPath) && t.label) {
        titleByZipPath.set(t.targetZipPath, t.label);
      }
      if (t.fragment) {
        const ids = await getChapterIds(t.targetZipPath);
        if (!ids.has(t.fragment)) {
          status = 'BROKEN_FRAGMENT';
          brokenTocLinks++;
          addIssue('warning', 'BROKEN_TOC_ANCHOR', `TOC entry "${t.label}" references missing #${t.fragment} anchor in "${t.targetZipPath}".`, t.rawHref);
        }
      }
    }
    auditedTocEntries.push({ ...t, status });
  }

  // Spine audit, security/privacy leak scan & per-chapter reading time
  const chapters = [];
  let totalLatinWords = 0;
  let totalCjkChars = 0;
  let totalMinutes = 0;

  for (let sIdx = 0; sIdx < opf.spine.length; sIdx++) {
    const ref = opf.spine[sIdx];
    const item = opf.manifestById.get(ref.idref);
    if (!item) {
      addIssue('error', 'MISSING_SPINE_IDREF', `Spine itemref "${ref.idref}" does not match any manifest item ID.`, opfPath);
      continue;
    }
    if (!zipEntries.has(item.zipPath)) {
      addIssue('error', 'MISSING_SPINE_FILE', `Spine chapter "${item.zipPath}" is missing from the archive.`, item.zipPath);
      continue;
    }

    const chapterText = xhtmlTextCache.has(item.zipPath)
      ? xhtmlTextCache.get(item.zipPath)
      : await readEntryText(item.zipPath);
    if (chapterText !== null) xhtmlTextCache.set(item.zipPath, chapterText);

    const chDir = getDirName(item.zipPath);
    let chapterIssues = 0;

    // 1. Check inline or external <script>
    if (/<script\b/i.test(chapterText || '')) {
      chapterIssues++;
      addIssue('warning', 'INLINE_SCRIPT_DETECTED', `Chapter "${item.zipPath}" contains <script> execution markup.`, item.zipPath);
    }

    // 2. Check remote resource leaks (img/iframe/audio/video/script src or stylesheet link href using http/https)
    const resourceRe = /<(img|script|iframe|audio|video|source|link)\b([^>]*)>/gi;
    let rm;
    while ((rm = resourceRe.exec(chapterText || '')) !== null) {
      const tag = rm[1].toLowerCase();
      const attrs = parseXmlAttrs(rm[2]);
      const targetUrl = tag === 'link' ? attrs.href : attrs.src;
      if (!targetUrl) continue;

      if (/^https?:\/\//i.test(targetUrl) || /^\/\//.test(targetUrl)) {
        chapterIssues++;
        addIssue(
          'error',
          'REMOTE_RESOURCE_LEAK',
          `Chapter "${item.zipPath}" loads remote <${tag}> resource "${targetUrl}" (privacy/tracking pixel leak).`,
          item.zipPath
        );
      } else if (!/^(?:data:|mailto:|#)/i.test(targetUrl)) {
        const assetZipPath = resolveZipPath(chDir, targetUrl);
        if (assetZipPath && !zipEntries.has(assetZipPath)) {
          chapterIssues++;
          addIssue(
            'error',
            'BROKEN_CHAPTER_ASSET',
            `Chapter "${item.zipPath}" references missing local <${tag}> asset "${assetZipPath}".`,
            item.zipPath
          );
        }
      }
    }

    const wc = countChapterWordsAndCjk(chapterText || '', { latinWpm, cjkCpm });
    totalLatinWords += wc.latinWords;
    totalCjkChars += wc.cjkChars;
    totalMinutes += wc.readingMinutes;

    const heading = titleByZipPath.get(item.zipPath) || extractFirstHeading(chapterText || '') || item.href;
    chapters.push({
      index: sIdx + 1,
      idref: ref.idref,
      linear: ref.linear,
      zipPath: item.zipPath,
      title: heading,
      latinWords: wc.latinWords,
      cjkChars: wc.cjkChars,
      readingMinutes: Number(wc.readingMinutes.toFixed(2)),
      formattedTime: formatDurationMinutes(wc.readingMinutes),
      issueCount: chapterIssues,
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  return {
    valid: errorCount === 0,
    archiveBytes: bytes.length,
    zipEntryCount: zipEntries.size,
    epubVersion: opf.epubVersion,
    opfPath,
    metadata: opf.metadata,
    cover,
    toc: {
      format: tocFormat,
      totalLinks: auditedTocEntries.length,
      brokenLinks: brokenTocLinks,
      entries: auditedTocEntries,
    },
    manifestAudit: {
      declaredCount: opf.manifest.length,
      missingFiles: missingManifestFiles,
      orphanZipFiles,
    },
    readingStats: {
      latinWpm,
      cjkCpm,
      totalChapters: chapters.length,
      totalLatinWords,
      totalCjkChars,
      estimatedMinutes: Number(totalMinutes.toFixed(1)),
      formattedReadingTime: formatDurationMinutes(totalMinutes),
      chapters,
    },
    summary: {
      errorCount,
      warningCount,
      status: errorCount > 0 ? 'ERRORS_FOUND' : warningCount > 0 ? 'WARNINGS_ONLY' : 'CLEAN',
    },
    issues,
  };
}

function buildMinimalPngBytes(width, height) {
  // Valid PNG signature + IHDR + minimal IDAT + IEND so dimension parser reads real width x height
  const ihdrData = new Uint8Array(13);
  const dv = new DataView(ihdrData.buffer);
  dv.setUint32(0, width, false);
  dv.setUint32(4, height, false);
  ihdrData[8] = 8;  // bit depth
  ihdrData[9] = 2;  // truecolor RGB
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const makeChunk = (typeAscii, dataBytes) => {
    const chunk = new Uint8Array(12 + dataBytes.length);
    const cv = new DataView(chunk.buffer);
    cv.setUint32(0, dataBytes.length, false);
    for (let i = 0; i < 4; i++) chunk[4 + i] = typeAscii.charCodeAt(i);
    chunk.set(dataBytes, 8);
    const crc = crc32EpubBytes(chunk.subarray(4, 8 + dataBytes.length));
    cv.setUint32(8 + dataBytes.length, crc, false);
    return chunk;
  };

  const sig = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  const ihdr = makeChunk('IHDR', ihdrData);
  const iend = makeChunk('IEND', new Uint8Array(0));
  const out = new Uint8Array(sig.length + ihdr.length + iend.length);
  out.set(sig, 0);
  out.set(ihdr, sig.length);
  out.set(iend, sig.length + ihdr.length);
  return out;
}

export function buildSampleEpubBytes(presetName = 'CLEAN_BILINGUAL') {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  if (presetName === 'FLAWED_INDIE_EPUB3') {
    const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">urn:uuid:99182736-flawed-epub3-sample</dc:identifier>
    <dc:title>Indie Self-Publishing Draft (With Structural Traps)</dc:title>
    <dc:creator>Alex Rivera</dc:creator>
    <dc:publisher>DraftPress Local</dc:publisher>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch01" href="chapters/ch01.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch02" href="chapters/ch02.xhtml" media-type="application/xhtml+xml"/>
    <item id="missing-img" href="images/author-chart.png" media-type="image/png"/>
  </manifest>
  <spine>
    <itemref idref="ch01"/>
    <itemref idref="ch02"/>
  </spine>
</package>`;

    const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><title>Table of Contents</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Contents</h1>
    <ol>
      <li><a href="chapters/ch01.xhtml">Chapter 1: Launch Checklist &amp; Telemetry Leak</a></li>
      <li><a href="chapters/ch02.xhtml#missing-footnote">Chapter 2: Broken Anchor &amp; Missing Figure</a></li>
      <li><a href="chapters/ch04-appendix.xhtml">Appendix A: Deleted Ghost Chapter</a></li>
    </ol>
  </nav>
</body>
</html>`;

    const ch01 = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head><title>Chapter 1</title></head>
<body>
  <h1 id="intro">Chapter 1: Launch Checklist</h1>
  <p>Exporting an unverified EPUB straight from a word processor often leaves broken navigation targets, missing cover declarations, and accidental remote tracking pixels embedded from pasted newsletter snippets.</p>
  <img src="http://analytics-tracker.example.net/open.gif?book=indie99" alt=""/>
  <script>window.pingReaderOpen && window.pingReaderOpen();</script>
</body>
</html>`;

    const ch02 = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head><title>Chapter 2</title></head>
<body>
  <h1 id="sec-figures">Chapter 2: Missing Manifest Asset</h1>
  <p>Below is a figure referenced both in the OPF manifest and chapter markup, but omitted when packaging the ZIP container:</p>
  <p><img src="../images/author-chart.png" alt="Revenue Architecture Chart"/></p>
</body>
</html>`;

    const orphanDraft = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Unreferenced scratch notes left in ZIP.</p></body></html>`;

    return buildEpubZipArchive([
      { name: 'mimetype', data: 'application/epub+zip', method: 0 },
      { name: 'META-INF/container.xml', data: containerXml, method: 8 },
      { name: 'OEBPS/content.opf', data: opfXml, method: 8 },
      { name: 'OEBPS/nav.xhtml', data: navXhtml, method: 8 },
      { name: 'OEBPS/chapters/ch01.xhtml', data: ch01, method: 8 },
      { name: 'OEBPS/chapters/ch02.xhtml', data: ch02, method: 8 },
      { name: 'OEBPS/drafts/old-notes.bak.xhtml', data: orphanDraft, method: 8 },
    ]);
  }

  // Default: CLEAN_BILINGUAL (EPUB 3.0 + backward-compatible NCX + 600x900 PNG cover + EN/ZH chapters)
  const coverPng = buildMinimalPngBytes(600, 900);
  const opfClean = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">urn:uuid:20261229-clean-bilingual-architecture</dc:identifier>
    <dc:title>Local-First Browser Architecture · 本地优先软件架构指南</dc:title>
    <dc:creator>Tabwright Labs Editorial</dc:creator>
    <dc:language>en</dc:language>
    <dc:language>zh-CN</dc:language>
    <dc:publisher>Tabwright Technical Press</dc:publisher>
    <dc:date>2026-12-29</dc:date>
    <meta property="dcterms:modified">2026-12-29T12:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch01" href="chapters/ch01.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch02" href="chapters/ch02.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch03" href="chapters/ch03.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch01"/>
    <itemref idref="ch02"/>
    <itemref idref="ch03"/>
  </spine>
</package>`;

  const navClean = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><title>Navigation</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Table of Contents</h1>
    <ol>
      <li><a href="chapters/ch01.xhtml#ch1">1. Zero-Upload Browser Sandboxing</a></li>
      <li><a href="chapters/ch02.xhtml#ch2">2. 中英双语排版与阅读时间估算</a></li>
      <li><a href="chapters/ch03.xhtml#ch3">3. Offline IndexedDB Bookshelves</a></li>
    </ol>
  </nav>
</body>
</html>`;

  const ncxClean = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:20261229-clean-bilingual-architecture"/></head>
  <docTitle><text>Local-First Browser Architecture</text></docTitle>
  <navMap>
    <navPoint id="np-1" playOrder="1">
      <navLabel><text>1. Zero-Upload Browser Sandboxing</text></navLabel>
      <content src="chapters/ch01.xhtml#ch1"/>
    </navPoint>
    <navPoint id="np-2" playOrder="2">
      <navLabel><text>2. 中英双语排版与阅读时间估算</text></navLabel>
      <content src="chapters/ch02.xhtml#ch2"/>
    </navPoint>
    <navPoint id="np-3" playOrder="3">
      <navLabel><text>3. Offline IndexedDB Bookshelves</text></navLabel>
      <content src="chapters/ch03.xhtml#ch3"/>
    </navPoint>
  </navMap>
</ncx>`;

  const ch1Clean = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head><title>1. Zero-Upload Browser Sandboxing</title></head>
<body>
  <h1 id="ch1">1. Zero-Upload Browser Sandboxing</h1>
  <p>Modern WebAssembly and Web Streams APIs allow desktop-class binary inspection directly inside a browser tab. By parsing the ZIP Central Directory and inflating Deflate streams in memory, readers keep sensitive manuscripts and personal libraries strictly on their own hardware.</p>
  <p>Sandboxed rendering blocks inline scripts and external network beacons so an untrusted ebook file can never phone home when opened.</p>
</body>
</html>`;

  const ch2Clean = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
<head><title>2. 中英双语排版与阅读时间估算</title></head>
<body>
  <h1 id="ch2">2. 中英双语排版与阅读时间估算</h1>
  <p>传统的英文分词器按空格统计词数，遇到中文、日文与韩文连续段落时会把整段文字误判为一个单词，导致阅读时间严重失真。将中日韩表意文字与拉丁词组分别计数，才能为双语技术书籍提供可靠的章节阅读时长预测。</p>
  <p>Bilingual technical ebooks mix English identifiers like IndexedDB, DecompressionStream, and Manifest V3 seamlessly alongside Chinese prose.</p>
</body>
</html>`;

  const ch3Clean = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head><title>3. Offline IndexedDB Bookshelves</title></head>
<body>
  <h1 id="ch3">3. Offline IndexedDB Bookshelves</h1>
  <p>Persisting cover thumbnails, reading progress percentages, bookmarks, highlights, and sentence-level text-to-speech positions inside IndexedDB eliminates cloud account lock-in while keeping page turns instantaneous.</p>
</body>
</html>`;

  return buildEpubZipArchive([
    { name: 'mimetype', data: 'application/epub+zip', method: 0 },
    { name: 'META-INF/container.xml', data: containerXml, method: 8 },
    { name: 'OEBPS/content.opf', data: opfClean, method: 8 },
    { name: 'OEBPS/nav.xhtml', data: navClean, method: 8 },
    { name: 'OEBPS/toc.ncx', data: ncxClean, method: 8 },
    { name: 'OEBPS/images/cover.png', data: coverPng, method: 0 },
    { name: 'OEBPS/chapters/ch01.xhtml', data: ch1Clean, method: 8 },
    { name: 'OEBPS/chapters/ch02.xhtml', data: ch2Clean, method: 8 },
    { name: 'OEBPS/chapters/ch03.xhtml', data: ch3Clean, method: 8 },
  ]);
}

export function formatEpubReportMarkdown(report, fileName = 'ebook.epub') {
  const md = report.metadata || {};
  const rs = report.readingStats || {};
  const cov = report.cover || {};
  const coverDesc = cov.present
    ? `Present (${cov.zipPath}, ${cov.width && cov.height ? `${cov.width}x${cov.height} ${cov.format}, ` : ''}${cov.byteLength} bytes)`
    : 'Missing / Not Declared';

  const lines = [
    `# EPUB Audit & Reading-Time Report — \`${fileName}\``,
    '',
    `- **Audit Status**: **${report.summary?.status || 'UNKNOWN'}** (${report.summary?.errorCount || 0} error(s), ${report.summary?.warningCount || 0} warning(s))`,
    `- **EPUB Version**: ${report.epubVersion} (\`${report.opfPath || 'N/A'}\`)`,
    `- **Archive Size**: ${(report.archiveBytes / 1024).toFixed(1)} KB (${report.zipEntryCount} ZIP entries)`,
    `- **Title**: ${md.title || '—'}`,
    `- **Author(s)**: ${(md.creators || []).join(', ') || '—'}`,
    `- **Language(s)**: ${(md.allLanguages || []).join(', ') || '—'}`,
    `- **Identifier**: ${md.identifier || '—'}`,
    `- **Cover Image**: ${coverDesc}`,
    `- **TOC Structure**: ${report.toc?.format} (${report.toc?.totalLinks || 0} link(s), ${report.toc?.brokenLinks || 0} broken)`,
    `- **Total Word / CJK Count**: ${(rs.totalLatinWords || 0).toLocaleString('en-US')} Latin words + ${(rs.totalCjkChars || 0).toLocaleString('en-US')} CJK chars`,
    `- **Estimated Reading Time**: **${rs.formattedReadingTime || '0 min'}** (${rs.latinWpm || 230} WPM / ${rs.cjkCpm || 420} CPM)`,
    '',
    '## Audit Findings',
    '',
  ];

  if (!report.issues || report.issues.length === 0) {
    lines.push('- **PASS**: Zero structural, TOC, manifest, or remote-tracking issues detected.');
  } else {
    for (const iss of report.issues) {
      lines.push(`- **[${iss.severity.toUpperCase()}] \`${iss.code}\`**: ${iss.message}`);
    }
  }

  lines.push('', '## Spine Chapters & Reading Time', '', '| # | Chapter | Latin Words | CJK Chars | Est. Time | Issues |', '| --- | --- | ---: | ---: | ---: | ---: |');
  for (const ch of (rs.chapters || [])) {
    const safeTitle = String(ch.title || ch.zipPath).replace(/\|/g, '\\|');
    lines.push(`| ${ch.index} | ${safeTitle} | ${ch.latinWords} | ${ch.cjkChars} | ${ch.formattedTime} | ${ch.issueCount} |`);
  }

  return `${lines.join('\n')}\n`;
}
