<div align="center">

# 📄 FileJoin — Document Concatenation & PDF Studio

**A modern, Adobe Acrobat-inspired browser workspace to merge PDFs, images, spreadsheets, Word files, and text—then reorganize pages and edit PDF text live before downloading.**

[![Live Demo](https://img.shields.io/badge/Live-Demo-E53935?style=for-the-badge&logo=vercel&logoColor=white)](https://file-join.vercel.app)
[![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white)](#tech-stack)
[![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white)](#tech-stack)
[![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)](#tech-stack)

</div>

---

## ✨ Overview

Most online file-merging tools blindly combine uploads and force an immediate download—leaving you stuck if pages are out of order or contain typos. **FileJoin** introduces a **merge-first, edit-before-export** workflow inside a clean, studio-grade interface inspired by Adobe Acrobat Web.

Drop your files, click **Merge**, and inspect, reorganize, or edit the combined document directly in your browser before exporting—with **100% client-side processing** so your files never leave your device.

---

## 🚀 Key Features

### 1. Multi-Format Concatenation & Studio Workspace
- **Broad Format Support:** Combine **PDFs**, **Images (`JPG`, `PNG`, `WEBP`)**, **Text (`TXT`, `CSV`, `MD`, `LOG`)**, **Spreadsheets (`XLSX`, `XLS`)**, **Word documents (`DOCX`)**, or bundle any mixed files into a **ZIP** archive.
- **No Forced Downloads:** Clicking **Merge** builds the document in memory and opens the interactive workspace immediately.
- **Dual View Modes & Controls:** Switch between **Grid View** (page organization) and **Document View** (reading & editing), complete with **Undo / Redo (`Ctrl+Z` / `Ctrl+Y`)**, **Zoom / Fit-to-Width**, and inline output renaming.

### 2. Full Page Organization
- **Drag-and-Drop Reordering:** Reposition any page card with real-time page renumbering.
- **One-Click Reverse Order:** Instantly flip the entire page sequence.
- **Remove Pages:** Delete unwanted pages cleanly with a single click.
- **Precision Page Insertion (`+`):**
  - Inline **`+`** buttons sit before the first page, **between every two adjacent pages**, and after the last page to insert a blank page or import a new file at any exact index.
  - A toolbar **Add** button appends pages to the end by default, after which they can be dragged anywhere.

### 3. In-Browser PDF Text Editor
- **Add New Text:** Click anywhere on a PDF page to place draggable text boxes with custom font family (`Helvetica`, `Times Roman`, `Courier`), size, color, bold, and italic styling.
- **Edit or Delete Existing Text:** Switch target granularity between **Line**, **Word**, and **Letter** to edit or erase existing PDF text with automatic background color matching.
- **Permanent Export:** Every page order change, insertion, deletion, and text edit is compiled into the final downloaded file.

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
- **Architecture:** Zero-build, 100% client-side processing
- **Libraries:**
  - [`pdf-lib`](https://pdf-lib.js.org/) — PDF merging, page manipulation, and permanent text export
  - [`PDF.js`](https://mozilla.github.io/pdf.js/) — In-browser canvas rendering and text-layer coordinate extraction
  - [`SheetJS (xlsx)`](https://sheetjs.com/) — Spreadsheet parsing and concatenation
  - [`JSZip`](https://stuk.github.io/jszip/) — Client-side archive bundling and DOCX handling

---

## 📂 Project Structure

```text
FileJoin/
├── index.html                 # Main application entry point & inline SVG favicon
├── css/
│   └── style.css              # Adobe-inspired studio styling & layout
├── screenshots/               # App preview images
│   ├── image1.png
│   ├── image2.png
│   ├── image3.png
│   └── image4.png
└── js/
    ├── app.js                 # App bootstrap & event wiring
    ├── file-detection.js      # File type inspection & format routing
    ├── file-manager.js        # Upload queue & staging state
    ├── file-ordering.js       # Queue & page sequence controls
    ├── filename-generator.js  # Smart output filename suggestions
    ├── workspace-state.js     # Centralized document & Undo/Redo state
    ├── workspace-ui.js        # Grid/Document views, drag-and-drop & toolbars
    ├── pdf-merger.js          # PDF & image-to-PDF compilation
    ├── pdf-text-engine.js     # PDF.js text-layer extraction (line/word/letter)
    ├── pdf-editor-overlay.js  # Interactive text editing & masking overlay
    ├── spreadsheet-merger.js  # XLSX/XLS/CSV concatenation
    ├── document-merger.js     # DOCX merging logic
    ├── text-merger.js         # Plain text & Markdown concatenation
    ├── output-generator.js    # Final file compilation & export
    ├── icons.js               # Inline Lucide vector icons
    └── utils.js               # Shared DOM & formatting helpers
```

---

## 💻 Getting Started

No Node.js, package installation, or build step required.

```bash
git clone [https://github.com/haitemLaou/FileJoin.git](https://github.com/haitemLaou/FileJoin.git)
cd FileJoin
```

### Run Locally
- **VS Code:** Open the folder and launch `index.html` with the **Live Server** extension (`http://127.0.0.1:5500`).
- **Terminal:** Start a local static server and visit `http://localhost:5500`:

```bash
python -m http.server 5500
```

---

## 🧭 Workflow Guide

1. **Deposit Files:** Drag and drop your files into the upload zone and adjust the output format or filename if needed.
2. **Merge:** Click **Merge** to open the live in-browser workspace.
3. **Organize:** Reorder pages via drag-and-drop, reverse order, remove pages, or insert blank pages/files via the inline `+` buttons or toolbar **Add** button.
4. **Edit PDF Text:** Click **Edit Text** to add new text boxes or modify/delete existing letters, words, or lines. Use **`Ctrl+Z`** / **`Ctrl+Y`** at any time to undo or redo changes.
5. **Export:** Click **Download / Export** to save your finalized document.
