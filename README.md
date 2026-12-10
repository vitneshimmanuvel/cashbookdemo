# CashBook — Full-Stack Digital Ledger & Expense Manager

A clean-room full-stack **React + Express/TypeScript + Neon PostgreSQL** bookkeeping and cash management web application.

## Features

- **Multi-Business & Multi-Book Management**: Switch across businesses, configure business GSTIN/phone/address (printed on exported PDF statements), create/rename/duplicate/archive cashbooks, and monitor consolidated Cash In, Cash Out, and Net Balance in real time.
- **Per-Book Field Settings & Custom Fields**: Toggle built-in fields (`Party`, `Category`, `Payment Mode`, `Remark`, `Attachments`), mark fields required, rename labels, and add unlimited custom fields (`Text`, `Number`, `Dropdown Select`) per cashbook.
- **Granular Per-Book Permissions & Backdated Edit Lock**: Configure per-book roles (`Book Admin`, `Data Operator`, `Viewer`, `No Access`), toggle individual permissions (`View Balance`, `View Others' Entries`, `Edit Entries`, `Delete Entries`, `Export`), and enforce backdated edit/delete time locks (`24h`, `48h`, `7d`, or strict no-edit).
- **Cashbook Ledger**:
  - Instant **+ Cash In (`I`)** and **- Cash Out (`O`)** entry drawer with built-in math calculator (`250*3+120`), custom fields, **up to 4 receipt attachments**, and **Save & Add New**.
  - Chronological **Running Balance** computed directly in PostgreSQL window functions.
  - Per-entry **Edit History / Revisions Timeline** showing who edited each field with before → after diffs.
  - Multi-faceted search & filters (including searching across custom field values).
  - **Bulk Operations**: Move/Copy to another cashbook, Bulk Change Category / Payment Mode / Party, Bulk Approve, and Bulk Delete.
  - **Quick Share Summary**: One-click formatted daily summary copy, WhatsApp share, and Email share.
- **CSV / Excel Bulk Import**: 3-step import wizard supporting `.csv` and `.xlsx` spreadsheets with downloadable template, flexible column mapping (`Cash In`/`Cash Out` or `Type`/`Amount`), custom fields, and automatic Category/Mode/Party creation.
- **Party Ledger & Payment Reminders**: Track Customers, Suppliers, and Staff with cross-book statements, overdue reminders, and one-click settlement into any cashbook.
- **Multi-Mode Reports, Smart Insights & Exports**: Interactive charts, automated Smart Insights, on-screen summary tables, and **PDF / Excel (`.xlsx`) / CSV** exports in 6 report modes: **All Entries**, **Day-wise**, **Category-wise**, **Party-wise**, **Payment Mode-wise**, and **Member-wise**.
- **Full JSON Backup & Restore + Dark Mode + Security**: Download full portable JSON business backups, restore/merge backups into Neon PostgreSQL, toggle Light/Dark mode, JWT authentication, and optional **4-digit App Lock PIN**.

## Quick Start

1. **Install dependencies**:
   ```bash
   npm install
   npm run install:all
   ```

2. **Configure Neon PostgreSQL**:
   Edit `server/.env` (see `server/.env.example`) with your Neon `DATABASE_URL`.

3. **Apply schema & seed demo workspace**:
   ```bash
   npm run db:setup
   npm run db:seed
   ```

4. **Run API + React frontend together**:
   ```bash
   npm run dev
   ```
   - Frontend: `http://localhost:5173`
   - Backend API: `http://localhost:4000`
   - Pre-seeded demo login: `demo@cashbook.app` / `demo1234` (or click **Open Pre-Seeded Demo Business** on the login screen).
