<div align="center">

# 📄 FileJoin — Document Concatenation & PDF Studio

**A 100% client-side, Adobe Acrobat-inspired browser workspace to combine files or entire folders, paste screenshots with `Ctrl+V`, reorganize pages, annotate, e-sign, convert, and edit PDF text live before exporting.**

[![Live Demo](https://img.shields.io/badge/Live-Demo-E53935?style=for-the-badge&logo=vercel&logoColor=white)](https://file-join.vercel.app)
[![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white)](#tech-stack)
[![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white)](#tech-stack)
[![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)](#tech-stack)
[![Languages](https://img.shields.io/badge/i18n-EN%20%7C%20FR%20%7C%20AR-0EA5E9?style=for-the-badge)](#6-safety-guardrails--multi-language-support)

</div>

---

## ✨ Overview

Most online file-merging tools blindly combine uploads and force an immediate download—leaving you stuck if pages are out of order, scanned sideways, or contain typos. **FileJoin** introduces a **merge-first, edit-before-export** workflow inside a 4-zone studio interface inspired by Adobe Acrobat Web.

Drop individual files, import entire nested folders, or press **`Ctrl+V`** to paste screenshots directly from your clipboard. Everything runs **100% locally in your browser**—no accounts, no watermarks, and no files ever leave your device.

---

## 🚀 Key Features

### 1. Multi-Format Concatenation, Folder Import & `Ctrl+V` Paste
- **Broad Format Support:** Combine **PDFs**, **Images (`JPG`, `PNG`, `WEBP`)**, **Text (`TXT`, `CSV`, `MD`, `LOG`)**, **Spreadsheets (`XLSX`, `XLS`)**, **Word documents (`DOCX`)**, or bundle mixed files into a **ZIP** archive.
- **Recursive Folder Import & Group Picker:** Click **Select Folder** or drag-and-drop nested directories to browse all files before importing—with **natural numeric sorting**, subfolder/format group chips, queue checkboxes, and a **Click-to-Preview Quick-Look overlay** (images, PDFs, spreadsheets, text, and DOCX) navigable with arrow keys and `Space`.
- **Global `Ctrl+V` Screenshot Paste:**
  - On the **Staging Page**, pressing `Ctrl+V` adds clipboard screenshots straight into the merge queue.
  - Inside the **PDF Workspace**, pressing `Ctrl+V` opens a **Choice Card** to either **Add as a New Page** (with custom position & page sizing) or **Insert as an Image on a Page** (movable and resizable) without disrupting normal text pasting.

### 2. Adobe Acrobat-Style 4-Zone Studio & Page Organization
- **Structured Workspace Shell:** Top mode tabs (**`All tools`**, **`Edit`**, **`Convert`**, **`E-Sign`**), collapsible left tool panel, floating vertical quick-tools pill, global **`Ctrl+F` Find text & tools**, Print, and centralized **Undo / Redo (`Ctrl+Z` / `Ctrl+Y`)**.
- **Full Page Management:** Reorder pages via drag-and-drop in **Grid View** or the slide-out **Right `Pages` Thumbnail Drawer** (with thumbnail zoom slider, multi-select batch actions, rotate CW/CCW, extract, reverse order, and inline **`+`** insertion between any two pages).
- **View & Display Controls:** Switch between **Single-page** and **Two-page** spreads, toggle continuous scrolling, apply zoom presets (**Actual size**, **Fit to width**, **Fit height**, **Fit visible**), or enter **Read mode** and **Full screen mode**.

### 3. In-Browser PDF Editor & Character-Level Rich Text
- **Character-Level Rich-Text Formatting:** Highlight individual letters or words to toggle **Bold**, **Italic**, **Color**, **Font (`Helvetica`, `Times`, `Courier`)**, and **Font Size**—or toggle styles with no selection active to set the live typing mode for newly typed characters.
- **Inline Floating Mini-Toolbar:** Contextual `A-` / `A+`, delete, field-type switch, and letter-spacing (`VA ↔`) controls anchored directly above active text boxes.
- **Edit Existing Content & Add Overlays:** Dotted bounding boxes over detected PDF text blocks for direct editing or erasure, plus **Insert Image**, **Crop Page**, **Headers & Footers** (`{{page}}` / `{{total}}`), **Watermarks**, clickable **Links** (URL or internal page), and permanent **PDF Redaction**.

### 4. Annotations & E-Sign (Fill & Sign Yourself)
- **Quick Annotation Pill:** Pin **Sticky Note Comments** (managed in the Comments drawer), **Highlight / Underline**, and **Freehand Draw (Ink)** with custom colors.
- **Fill & E-Sign Tools:** One-click placement stamps (**Text `A`**, **Cross `✕`**, **Checkmark `✓`**, **Dot `•`**, **Oval `○`**, **Line `—`**), smart light-blue form/table region highlights, and a **Signature & Initials Manager** (Draw, Type, or Upload PNG—saved locally in `localStorage`).

### 5. Convert, Compress & Permanent Export
- **Export PDF To:** Convert documents client-side into **Images (`JPEG`/`PNG` or `.zip`)**, **Word (`.docx`)**, **Excel (`.xlsx`)**, or **Text / HTML / RTF**.
- **Client-Side PDF Compression:** Re-encode pages with configurable quality/DPI presets and before/after size comparison.
- **Accurate PDF Baking:** All page edits, rotations, crops, mixed inline text runs, images, annotations, signatures, watermarks, headers/footers, links, and redactions are compiled permanently into the exported PDF via `pdf-lib`.

### 6. Safety Guardrails & Multi-Language Support
- **Reusable Deletion Confirmations & Undo Toast:** Every destructive action (Clear All, Remove File, Delete Page, Delete Canvas Item, Delete Saved Signature, keyboard `Delete`, and leaving with unsaved edits) triggers a custom confirmation modal with **`Cancel`** focused by default—paired with a 5-second **Undo** toast.
- **Trilingual Interface (`EN` / `FR` / `AR`):** Instant live switching between **English**, **Français**, and **العربية** (with native **RTL** UI layout while keeping PDF canvas coordinates strictly LTR), persisted automatically in `localStorage`.

---

## 📸 Screenshots

| Upload & Merge View | Page Organizer |
| :---: | :---: |
| ![Upload View](screenshots/image1.png) | ![Page Organizer](screenshots/image2.png) |

| Interactive Workspace | PDF Text Editor |
| :---: | :---: |
| ![Workspace View](screenshots/image3.png) | ![PDF Editor View](screenshots/image4.png) |

---

## 🛠️ Tech Stack

- **Core:** Vanilla HTML5, CSS3, Modular JavaScript (ES6+)
- **Architecture:** Zero-build, 100% client-side processing with `localStorage` persistence
- **Libraries:**
  - [`pdf-lib`](https://pdf-lib.js.org/) — PDF merging, cropping, watermarking, link annotations, and permanent multi-style export
  - [`PDF.js`](https://mozilla.github.io/pdf.js/) — In-browser canvas rendering, outline extraction, and text-layer coordinate parsing
  - [`SheetJS (xlsx)`](https://sheetjs.com/) — Spreadsheet parsing, previewing, concatenation, and PDF-to-Excel export
  - [`JSZip`](https://stuk.github.io/jszip/) — Client-side archive bundling, multi-image ZIP export, and DOCX handling

---

## 📂 Project Structure

```text
file-join/
├── index.html                 # Main application entry point & inline SVG favicon
├── css/
│   └── style.css              # Adobe-inspired studio styling, modals & RTL rules
├── screenshots/               # App preview images
│   ├── image1.png
│   ├── image2.png
│   ├── image3.png
│   └── image4.png
└── js/
    ├── i18n.js                # EN / FR / AR localization engine & localStorage persistence
    ├── confirm-dialog.js      # Reusable deletion & unsaved-changes confirmation modal
    ├── clipboard-paste.js     # Global Ctrl+V screenshot paste & workspace choice card
    ├── folder-importer.js     # Recursive folder traversal, group picker & Quick-Look preview
    ├── app.js                 # App bootstrap & event wiring
    ├── file-detection.js      # File type inspection & format routing
    ├── file-manager.js        # Upload queue, group checkboxes & staging state
    ├── file-ordering.js       # Queue & page sequence controls
    ├── filename-generator.js  # Smart output filename suggestions
    ├── workspace-state.js     # Centralized document & Undo/Redo state
    ├── workspace-ui.js        # 4-zone studio shell, Grid/Document views & drag-and-drop
    ├── pdf-merger.js          # PDF & image-to-PDF compilation
    ├── pdf-text-engine.js     # PDF.js text-layer extraction (line/word/letter)
    ├── pdf-editor-overlay.js  # Character-level rich-text editor & floating mini-toolbar
    ├── pdf-annotations.js     # Comments, highlights, ink strokes, links & redactions
    ├── pdf-esign.js           # Fill & Sign stamps, signature pad & localStorage manager
    ├── pdf-watermark-hf.js    # Watermark, header/footer & page crop tools
    ├── pdf-pages-drawer.js    # Slide-out right Pages thumbnail drawer
    ├── pdf-view-controls.js   # Page layout, zoom presets, Read mode & Fullscreen
    ├── pdf-converter.js       # Export to Image/DOCX/XLSX/TXT & PDF compression
    ├── spreadsheet-merger.js  # XLSX/XLS/CSV concatenation
    ├── document-merger.js     # DOCX merging logic
    ├── text-merger.js         # Plain text & Markdown concatenation
    ├── output-generator.js    # Final file compilation & export baking
    ├── icons.js               # Inline Lucide vector icons
    └── utils.js               # Shared DOM & formatting helpers
```

---

## 💻 Getting Started

No Node.js, package installation, or build step required.

```bash
git clone [https://github.com/haitemLaou/file-join.git](https://github.com/haitemLaou/file-join.git)
cd file-join
```

### Run Locally
- **VS Code:** Open the folder and launch `index.html` with the **Live Server** extension (`http://127.0.0.1:5500`).
- **Terminal:** Start a local static server and visit `http://localhost:5500`:

```bash
python -m http.server 5500
```

---

## 🧭 Workflow Guide

1. **Add Content:** Drag and drop files, click **Select Folder** to preview and pick a file group, or press **`Ctrl+V`** to paste screenshots straight into the queue.
2. **Merge:** Click **Merge** to open the 4-zone PDF Studio immediately in your browser.
3. **Organize Pages:** Reorder via drag-and-drop in Grid View or the right **Pages** drawer, rotate, crop, delete (with confirmation & Undo), or insert new pages/screenshots anywhere.
4. **Edit, Annotate & Sign:** Use the **Edit** and **E-Sign** tabs or the floating quick-tools pill for character-level rich text, images, watermarks, headers/footers, highlights, redactions, and signatures.
5. **Convert or Export:** Click **Download / Export** to bake every change permanently into your PDF, or open **Convert** to export to images, Word, Excel, or a compressed PDF.
