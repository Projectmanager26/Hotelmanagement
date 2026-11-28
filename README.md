# Restaurant OS Pro v4 (Dedicated Single-Tenant Edition)

## Complete Feature Set
- **5 Roles + Interface Preview:** Super Admin, Admin, Manager, Chef, Waiter. Super Admin & Admin can preview any role's live interface from the sidebar.
- **Chef Accept / Reject Popup + Accountability:** New orders trigger a bell chime, spoken voice alert, and an instant Accept/Reject popup with an optional message to the customer. Rejections are logged with the Chef's name and reason.
- **Direct File & 3D Model Uploads (No URLs):** Upload restaurant logo, promo banner, dish photos, and `.glb`/`.gltf` 3D dish models straight into Supabase Storage (`restaurant-media` bucket). Customers rotate/zoom 3D dishes right in their phone browser.
- **Smart Menu & Customer App:** Drag-and-drop reordering, Dish Variants & Paid Add-ons, Smart Cart Upsells, Bilingual Menu toggle, Dietary/Spicy/Special filters, Scheduled Menus, Low-Stock countdown, Live Kitchen Load wait estimate, Call Waiter, Optional Request Bill, Custom Optional Services, Order More, and 1–5 Star Customer Feedback.
- **Floor & Kitchen Operations:** Item-by-item kitchen checkoff, Overdue prep timer alerts, Waiter Zone assignment, Table Transfer & Merge, Staff Clock-In/Out, and Kitchen Pause switch.
- **Analytics, Subscription & Security:** Product sales breakdown, Peak hour stats, Staff performance metrics, EOD Snapshot, One-Click CSV export for every table, Super Admin subscription renewal timer & quotas, Blowfish password hashing, `HttpOnly` JWT cookies, locked RLS, and server-side rate limiting + GPS geofencing.

## Quick Setup (Supabase + Vercel)
1. Run `supabase/schema.sql` in **Supabase → SQL Editor → New Query**.
2. Push this folder to GitHub and deploy on Vercel.
3. Add 3 Environment Variables in Vercel: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`.
4. Default starter logins (change passwords before client launch):
   - Super Admin: `superadmin@os.com` / `Super@123`
   - Admin: `admin@hotel.com` / `Admin@123`
   - Manager: `manager@hotel.com` / `Manager@123`
   - Chef: `chef@hotel.com` / `Chef@123`
   - Waiter: `waiter@hotel.com` / `Waiter@123`
