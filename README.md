# Restaurant OS v2 — Fully Secured Backend + Hardened Supabase Architecture

## Security Architecture Highlights
1. **Zero Keys in Frontend:** No Supabase URL or API keys exist anywhere in `/public/`. All database calls run exclusively through Vercel Serverless Functions (`/api/*`) using `SUPABASE_SERVICE_ROLE_KEY`.
2. **Locked-Down Database (RLS):** Every table in PostgreSQL has Row Level Security enabled with **zero public/anon policies**. Direct browser access to Supabase is completely blocked.
3. **Hashed Staff PINs + HttpOnly JWT Cookies:** Staff PINs are hashed with Blowfish (`pgcrypto`) inside Postgres. Sessions use `HttpOnly; SameSite=Strict; Secure` JWT cookies.
4. **Server-Side Rate Limiting:** Built-in PostgreSQL rate limiter blocks login brute-force (8 tries / 5 min), order spam (2 orders / 30s per table), and waiter ping spam (1 ping / 30s).
5. **Server-Side Pricing & Geofencing:** Customer orders only send `{ item_id, qty }` and GPS coordinates. The backend verifies the geofence radius and calculates real prices/taxes from the database.
6. **Super Admin One-Click DB Export:** `/api/export-db` (restricted strictly to `superadmin` JWT) downloads a complete JSON backup of the entire database (excluding PIN hashes) and logs the export in `audit_logs`.
7. **Customer Table Features:** Prominent **Call Waiter** button + **+ Order More Items** flow so tables can place additional rounds anytime.

---

## Step-by-Step Deployment (Supabase + Vercel)

1. **Supabase Setup:**
   - Open Supabase **SQL Editor → New Query**.
   - Run `supabase/schema.sql` first.
   - Run `supabase/seed.sql` second (creates Super Admin PIN `0000` and demo shops — change PINs before selling).
2. **Deploy to Vercel:**
   - Push this folder to a GitHub repository.
   - Import the repo in [vercel.com](https://vercel.com).
   - In **Vercel → Project Settings → Environment Variables**, add:
     - `SUPABASE_URL` = your Supabase Project URL
     - `SUPABASE_SERVICE_ROLE_KEY` = your Supabase `service_role` secret key (from Project Settings → API)
     - `JWT_SECRET` = any random 32+ character string
   - Click **Deploy**.
