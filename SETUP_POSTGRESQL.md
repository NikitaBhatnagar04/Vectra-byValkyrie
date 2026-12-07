# VECTRA — Local PostgreSQL Setup & Operations Guide

VECTRA persists all operational records, role-based accounts, persistent sessions, recovery cases, financial calculations, tasks, audit logs, report metadata, and uploaded file metadata in a **local PostgreSQL database** via **Prisma ORM**. Uploaded binary files (inspection photos, Battery SoH PDFs, supporting evidence) are stored locally in `data/uploads/` and linked to `EvidenceDocument` records in PostgreSQL.

## Option A — Docker Compose (Recommended for Local Host Development)

1. Copy `.env.example` to `.env` and set your `GEMINI_API_KEY` (and optional `VECTRA_MANAGER_PASSCODE`):
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL with a persistent named volume (`vectra_pg_data`):
   ```bash
   docker compose up -d
   ```
3. Install dependencies, apply database migrations, and run the controlled seed script:
   ```bash
   npm install
   npx prisma migrate deploy
   npx prisma db seed
   ```
4. Start VECTRA:
   ```bash
   npm run dev
   ```
   The server runs at `http://localhost:3000`.

## Option B — Native Local PostgreSQL

1. Install PostgreSQL 15+ locally and ensure the PostgreSQL service is running.
2. Create the local database and role matching `.env`:
   ```sql
   CREATE USER vectra_user WITH PASSWORD 'vectra_local_pass';
   CREATE DATABASE vectra OWNER vectra_user;
   GRANT ALL ON SCHEMA public TO vectra_user;
   ```
3. Set `DATABASE_URL` in `.env`:
   ```env
   DATABASE_URL="postgresql://vectra_user:vectra_local_pass@127.0.0.1:5432/vectra?schema=public"
   ```
4. Apply migrations and seed initial demo inventory:
   ```bash
   npx prisma migrate dev
   npx prisma db seed
   ```
5. Start the application:
   ```bash
   npm run dev
   ```

## Seed Behavior & Synthetic Demo Records

- `npx prisma db seed` (`prisma/seed.ts`) is **idempotent**: it only seeds baseline records when missing (`create` if absent) and **never overwrites** user-created or modified vehicles, stores, employees, recovery cases, approvals, tasks, or audit logs on restart.
- Seeded demo records (such as initial branch inventory and `[Demo Supplier Catalog]` parts) are tagged with `isSyntheticDemo = true` in PostgreSQL so they can always be distinguished from live operational data.
- Initial Manager setup uses the first-time Manager Setup form in the UI (or optional `VECTRA_MANAGER_PASSCODE`). All passwords are hashed with `bcryptjs` and sessions are stored in PostgreSQL (`Session` table) so logins survive backend restarts.
