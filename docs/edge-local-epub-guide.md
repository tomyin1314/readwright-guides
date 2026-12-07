# Reading Local EPUB, MOBI, AZW3, FB2 & CBZ Files in Microsoft Edge & Chrome (Zero Ads)

Ever since Microsoft Edge retired built-in EPUB reading, readers looking for a clean replacement often run into extensions that inject ads, upload ebooks to external servers, or request broad all-site permissions on install.

## Quick Setup (3 Steps)

1. Install **Readwright** from [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/bnkanlkpmbimbbcojcblgcfbgdbbnifp) or the [Chrome Web Store](https://chromewebstore.google.com/detail/lnipfellabpcmdefapbodfgnejogdjai).
2. Click the toolbar icon to open your local bookshelf (or explore DRM-free classics from Standard Ebooks, Project Gutenberg, and Wikisource listed on the empty shelf).
3. Drag and drop any `.epub`, `.mobi`, `.azw3`, `.fb2`, or `.cbz` file anywhere on the reader page—or click **Add a book**.

## Header-Based Format Detection

Files downloaded from forums, academic archives, or older e-reader backups frequently carry wrong extensions or generic MIME labels. Readwright inspects actual binary headers inside the file rather than trusting filename suffixes, allowing EPUB 2/3, MOBI, AZW3/KF8, FB2, and CBZ comic archives to open reliably offline.

## Security & Permission Checklist

- **Zero install-time host permissions:** Only `activeTab`, `contextMenus`, `scripting`, `storage`, and `unlimitedStorage` are declared at install time.
- **Script-blocked ebook sandboxing:** Book content is sanitized locally and rendered in sandboxed frames with JavaScript execution and external network calls blocked.
- **Zero telemetry:** No sign-up, no analytics SDK, and no cloud backup of private files.

For full browser extension comparisons, see [Readwright vs EPUBReader vs Beautiful Epub Reader](https://tabwright.dev/epub/vs-epubreader-beautiful-epub-reader).
