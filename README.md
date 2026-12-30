# Readwright — Local Browser EPUB, MOBI, AZW3, FB2 & CBZ Reader (Chrome & Microsoft Edge)

**Readwright** (`v1.3.0`, built by [Tabwright Labs](https://tabwright.dev/)) is a zero-ad, no-account local browser ebook reader extension for **Google Chrome** and **Microsoft Edge**. It renders local ebooks like a real printed book inside the browser while keeping all files, bookshelves, highlights, and notes strictly on your computer.

- **Official Landing Page (EN):** https://tabwright.dev/epub/
- **Official Landing Page (中文):** https://tabwright.dev/epub/zh/
- **25-Second Demo Video (YouTube):** https://www.youtube.com/watch?v=w-SOPViJyWI
- **Microsoft Edge Add-ons:** https://microsoftedge.microsoft.com/addons/detail/bnkanlkpmbimbbcojcblgcfbgdbbnifp
- **Chrome Web Store:** https://chromewebstore.google.com/detail/lnipfellabpcmdefapbodfgnejogdjai
- **Privacy Policy:** https://tabwright.dev/epub/privacy

![Readwright paginated two-up ebook reader in English](assets/readwright-reader-en.png)

---

## Why Readwright

- **5 Ebook Formats Detected by File Bytes:** Open **EPUB (2/3)**, **MOBI**, **AZW3 (KF8)**, **FB2**, and **CBZ** comic archives locally—even when files carry mismatched filename extensions.
- **Persistent Local IndexedDB Bookshelf:** Tracks covers, last reading position, percentage progress, estimated remaining time, bookmarks, highlights, margin notes, and full-book search strictly inside local browser storage.
- **Real Book Pagination & Accessibility:** Switch cleanly between two-up spreads, single pages, or continuous chapter scrolling, with light/sepia/dark paper, font controls, CJK vertical text, and RTL layout support.
- **Sentence-Level Read Aloud (TTS):** Select any passage and click **Read from here** to listen sentence-by-sentence with automatic highlighting and page turns (supports built-in Microsoft Edge natural neural voices).
- **Web-to-EPUB 3 & Docs-to-Book Bundler:** Right-click any article, MDN doc, Rust Book, VitePress/Docusaurus page, or Wikisource index to build a clean offline multi-chapter EPUB 3 file with images embedded and wide tables reflowed.
- **Send to Kindle & E-ink PDF Presets:** Export standard `.epub` files or print code-safe E-ink PDFs (`6"`, `7"`, `10.3"`, A4) with optional 30% annotation margins.

![Readwright reader interface in Chinese with bookshelf and translation controls](assets/readwright-reader-zh.png)

---

## Comparison: Readwright vs Other Ebook Readers (2026)

| Capability | Readwright | EPUBReader | Beautiful Epub Reader | Calibre | Foliate |
|---|---|---|---|---|---|
| **Platform** | Chrome & Edge (MV3) | Chrome / Edge ext. | Chrome / Edge ext. | Windows/macOS/Linux desktop | Linux GTK desktop |
| **Local Formats** | EPUB 2/3, MOBI, AZW3, FB2, CBZ | EPUB only | EPUB primary | Multi-format + bulk conversion | EPUB, MOBI, AZW3, FB2, CBZ |
| **On-Device Bookshelf** | IndexedDB covers, % progress & time left | Basic bookmarking | Minimal file list | Full desktop library DB | Desktop library |
| **Paginated Book View** | Single, two-up, smooth scroll, CJK vertical & RTL | Basic pagination / scroll | Card / paper styling | Desktop viewer | Native GTK pagination |
| **Read-Aloud TTS** | Sentence highlight + auto page turn + Edge natural voices | None built in | Limited / none | Companion / external tools | OS TTS on Linux |
| **Web-to-EPUB 3 & E-ink PDF** | Right-click clip + Docs-to-Book + `6"/7"/10.3"` E-ink PDF | None | None | Manual recipe fetch | None |
| **Bilingual AI Translation** | Free offline/online + optional 79-lang DeepSeek/BYOK | None | None | Third-party plugins | Word lookup |
| **Ads & Cloud Uploads** | Zero ads, zero tracking, zero book uploads | Ad-free core | Varies by build | Local desktop | Local desktop |

> Use **Calibre** when managing multi-thousand-book desktop archives or running batch format conversions; use **Foliate** on Linux desktop; use **Readwright** for instant, zero-ad reading, TTS listening, and web clipping right inside Chrome or Edge.

---

## Free vs Optional AI Translation Plans

Everything core stays **100% free with zero ads and no login required**:
- **Free Forever (`$0`):** Unlimited local reading (`EPUB`, `MOBI`, `AZW3`, `FB2`, `CBZ`), local IndexedDB bookshelf, full-book search, highlights/notes, Read Aloud TTS, Web-to-EPUB 3 & Docs-to-Book bundling, Send to Kindle `.epub` & E-ink PDF export, built-in Browser Offline Translator & Free Online translation, plus a `10,000`-character DeepSeek Cloud trial per device.
- **DeepSeek Pro (`$2.99/month`):** `1,500,000` hosted DeepSeek literary AI characters/month across `79` target languages (`Natural`, `Literary`, `Faithful` styles) + unlocks Custom API endpoints (active on up to 3 browsers).
- **Pro Lifetime (`$4.99` one-time):** Bring your own DeepSeek, OpenAI, or local Ollama API key forever with zero character limits (`+50,000` bonus hosted characters).
- **Character Top-up (`$2.99` one-time):** `+2,000,000` permanent hosted characters that never expire.

---

## Manifest V3 Permissions & Sandbox Model

| Permission / Control | How Readwright Uses It |
|---|---|
| `activeTab` & `scripting` | Runs web-to-EPUB clipping strictly at the moment you click a context menu item—zero background scraping. |
| `contextMenus` | Provides right-click actions (`Save page to Readwright`, `Open in Readwright`, `Read from here`). |
| `storage` & `unlimitedStorage` | Stores your local bookshelf, covers, reading progress, notes, and offline translation cache on-device. |
| `optional_host_permissions` | Never asks for all-website access at install time; requests single-site access only when you open an online ebook link, bundle doc sidebars, or run online/AI translation. |
| **Iframe Sandboxing** | Book HTML is sanitized offline and rendered in sandboxed frames with scripts blocked and remote requests disallowed. |

---

## Guides & References

- [Comparison: Readwright vs EPUBReader vs Beautiful Epub Reader vs Calibre (2026)](docs/comparison-epub-readers.md)
- [Reading Local EPUB, MOBI, AZW3, FB2 & CBZ in Edge Without Ads](docs/edge-local-epub-guide.md)
- [Local IndexedDB Bookshelf & Sentence-Level Read Aloud TTS](docs/read-aloud-tts-and-bookshelf.md)
- [Web-to-EPUB 3 Clipping, Docs-to-Book & Kindle E-ink PDF Export](docs/web-to-epub-and-eink-pdf.md)
- **Web Guides:**
  - [Readwright vs EPUBReader vs Beautiful Epub Reader (2026 Guide)](https://tabwright.dev/epub/vs-epubreader-beautiful-epub-reader)
  - [Best Free Local EPUB, MOBI & AZW3 Extensions for Chrome & Edge](https://tabwright.dev/epub/best-local-epub-reader-extensions-2026)
  - [2026 浏览器本地电子书阅读器扩展对比（中文版）](https://tabwright.dev/epub/zh/browser-epub-mobi-azw3-reader-comparison)
- **Structured Dataset & Community Links:**
  - [2026 Browser Ebook Readers Benchmark JSON](benchmarks/2026-browser-ebook-readers.json)
  - [25-Second Demo Video on YouTube](https://www.youtube.com/watch?v=w-SOPViJyWI) · [Readwright Guides on LibHunt](https://www.libhunt.com/r/readwright-guides)
  - [MV3 Architecture Post on Dev.to](https://dev.to/jun_yin_6302a0bd8ff9871c1/building-a-local-first-epub-mobi-azw3-reader-in-chrome-edge-mv3-sandboxing-indexeddb-tts-41b5) · [Readwright on Indie Hackers](https://www.indiehackers.com/product/readwright) · [Readwright on SaaSHub](https://www.saashub.com/readwright-by-tabwright-dev-alternatives)

---

## Free Offline EPUB & Ebook Publishing Micro-Tools (0 Manuscripts Uploaded)

- **[All Free Offline EPUB & Ebook Tools Hub](https://tomyin1314.github.io/readwright-guides/tools/)**
- **[Offline EPUB2 / EPUB3 Metadata, Broken-TOC & Reading-Time Inspector](https://tomyin1314.github.io/readwright-guides/tools/epub-metadata-toc-word-count-inspector.html)** — unpacks .epub ZIP archives 100% in browser RAM (DecompressionStream), inspects OPF Dublin Core metadata & cover dimensions, audits missing manifest assets, broken 	oc.ncx / 
av.xhtml links, and remote tracking pixels, and estimates bilingual English + CJK reading time.
