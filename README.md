<div align="center">

# 📄 FileJoin — File Concatenation & PDF Studio

**A modern, Adobe Acrobat-inspired browser workspace to merge PDFs, spreadsheets, and text files, reorganize pages, and edit PDF text live before downloading.**

[![Live Demo](https://img.shields.io/badge/Live-Demo-E53935?style=for-the-badge&logo=vercel&logoColor=white)](https://filejoin.vercel.app)
[![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white)](#tech-stack)
[![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white)](#tech-stack)
[![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)](#tech-stack)
[![License: MIT](https://img.shields.io/badge/License-MIT-1E293B?style=for-the-badge)](LICENSE)

</div>

---

## ✨ Overview

Most online file-merging tools blindly combine uploads and force an immediate download—leaving you stuck if pages are out of order or contain typos. **FileJoin** introduces a **merge-first, edit-before-export** workflow inside a clean, studio-grade interface inspired by Adobe Acrobat Web.

Drop your files, click **Merge**, and inspect, reorganize, or edit the combined document directly in your browser before exporting the final file—with **100% client-side processing** so your files never leave your device.

---

## 🚀 Key Features

### 1. Studio Workspace & Live Preview
- **Adobe-Inspired Interface:** Clean action toolbar, contextual editing controls, neutral canvas workspace, and responsive page thumbnails.
- **No Forced Downloads:** Clicking **Merge** combines your files in memory and opens an interactive preview workspace immediately.
- **Multi-Format Concatenation:** Dedicated client-side engines for **PDF documents**, **spreadsheets**, and **plain text files**.

### 2. Full Page Organization
- **Drag-and-Drop Reordering:** Grab any page card and drop it into a new position with real-time page renumbering.
- **One-Click Reverse Order:** Instantly flip the entire sequence of pages.
- **Remove Pages:** Delete unwanted pages cleanly with a single click.
- **Precision Page Insertion (`+`):**
  - Inline **`+`** buttons sit before the first page, **between every two adjacent pages**, and after the last page so you can insert a blank page or upload a new file at any exact position.
  - A primary **Add** button appends new pages to the end by default, after which they can be dragged anywhere in the document.

### 3. In-Browser PDF Text Editor
- **Write New Text:** Click anywhere on a PDF page to add draggable text with customizable styling.
- **Edit & Delete Existing Text:** Select and erase or modify individual **letters, words, or full lines** directly on the PDF canvas.
- **Permanent Export:** All page orders, insertions, deletions, and PDF text modifications are compiled cleanly into the final downloaded file.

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
- **Architecture:** Zero-build, 100% client-side processing directly in the browser
- **Document Engines:** Custom modules for PDF merging, PDF text-layer editing, spreadsheet concatenation, and text merging

---

## 📂 Project Structure

```text
FileJoin/
├── index.html                 # Main application entry point
├── style.css                  # Adobe-inspired studio styling & layout
├── favicon.svg                # Website tab icon
├── screenshots/               # App preview images
│   ├── image1.png
│   ├── image2.png
│   ├── image3.png
│   └── image4.png
└── js/
    ├── workspace-state.js     # Centralized document & page state management
    ├── workspace-ui.js        # Interactive workspace, drag-and-drop, and toolbar UI
    ├── pdf-merger.js          # PDF page extraction & compilation
    ├── pdf-text-engine.js     # PDF text layer inspection & editing engine
    ├── pdf-editor-overlay.js  # In-browser text writing & deletion overlay
    ├── spreadsheet-merger.js  # Spreadsheet concatenation logic
    ├── text-merger.js         # Plain text file concatenation logic
    ├── file-ordering.js       # Page ordering & sequence controls
    ├── output-generator.js    # Final file compilation & export
    ├── filename-generator.js  # Smart output filename generation
    ├── icons.js               # SVG UI icons
    └── utils.js               # Shared helpers
