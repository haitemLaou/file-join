<div align="center">

# 📄 FileConcat — File Concatenation & PDF Studio

**A modern, Adobe Acrobat-inspired web workspace to merge files, reorganize pages, and edit PDF text directly in the browser before downloading.**

[![Live Demo](https://img.shields.io/badge/Live-Demo-E53935?style=for-the-badge&logo=vercel&logoColor=white)](https://your-demo-link.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-1E293B?style=for-the-badge)](LICENSE)
[![Built With React](https://img.shields.io/badge/Frontend-React%20%2F%20Next.js-0EA5E9?style=for-the-badge&logo=react&logoColor=white)](#tech-stack)

</div>

---

## ✨ Overview

Most online file-merging tools blindly combine uploads and force an immediate download—leaving you stuck if pages are out of order or contain typos. **FileConcat** introduces a **merge-first, edit-before-export** workflow wrapped in a clean, studio-grade interface inspired by Adobe Acrobat Web.

Drop your files, click **Merge**, and inspect or modify the combined document live in your browser before exporting the final file.

---

## 🚀 Key Features

### 1. Studio Workspace & Live Preview
- **Adobe-Inspired Interface:** Clean action toolbar, contextual editing controls, neutral canvas workspace, and responsive page thumbnails.
- **No Forced Downloads:** Clicking **Merge** compiles your files in memory and opens an interactive preview workspace immediately.
- **Undo / Redo Support:** Safely revert or reapply page reorganizations and text edits at any time.

### 2. Full Page Organization
- **Drag-and-Drop Reordering:** Grab any page card and drop it into a new position with real-time page renumbering.
- **One-Click Reverse Order:** Instantly flip the entire sequence of pages.
- **Remove Pages:** Delete unwanted pages cleanly with a single click.
- **Precision Page Insertion (`+`):**
  - Inline **`+`** buttons sit before the first page, **between every two adjacent pages**, and after the last page so you can insert a blank page or upload a new file at any exact index.
  - A primary **Add** button appends pages to the end by default, after which they can be dragged anywhere in the document.

### 3. In-Browser PDF Text Editor
- **Write New Text:** Click anywhere on a PDF page to add draggable, resizable text boxes with customizable font, size, color, and styling.
- **Modify & Delete Existing Text:** Select and erase or edit individual **letters, words, or full lines** directly on the PDF canvas.
- **Permanent Export:** All page orders, insertions, deletions, and PDF text modifications are compiled cleanly into the final downloaded document.

---

## 📸 Screenshots

> *Tip: Record a short GIF or drop 2 screenshots inside a `/public/screenshots` folder and link them here.*

| Upload & Merge View | Page Organizer & PDF Editor |
| :---: | :---: |
| ![Upload View](screenshots/image1.png) | ![Workspace View](screenshots/image3.png) |
| ![Upload View](screenshots/image2.png) | ![Workspace View](screenshots/image4.png) |

---

## 🛠️ Tech Stack

- **Frontend:** React / Next.js, TypeScript, Tailwind CSS
- **Icons & UI:** Lucide Icons, Drag-and-Drop Kit
- **PDF Processing & Rendering:** `pdf-lib`, `pdfjs-dist` *(adjust to match your `package.json`)*

---

## 💻 Getting Started

### Prerequisites
- Node.js `v18+`
- npm, pnpm, or yarn

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/haitemLaou/file-join.git
cd file-join

# 2. Install dependencies
npm install

# 3. Start the development server
npm run dev
