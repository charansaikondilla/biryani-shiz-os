# Biryani Shiz OS — how each person uses it

Replace `<site>` with the live address, e.g. `https://charansaikondilla.github.io/biryani-shiz-os/`.
Every screen is also listed, with a QR code to scan on the device, at `<site>#/links` and in
**Owner → Screens and links**.

## How the devices stay in step

- **With Supabase connected (production):** every phone, tablet, laptop and TV reads and writes the same database.
  A waiter's order appears on the kitchen display within about a second (realtime), and every screen also re-checks
  on its own every 20–30 seconds and whenever it comes back online or into view.
- **Demo mode (what runs until Supabase is connected):** sample data lives in one browser. Screens open in different
  tabs or windows **of the same browser** update each other instantly, so you can rehearse the whole flow on one
  laptop. Different devices each keep their own separate data.

## Links and who uses them

| Screen | Link | Device | Sign-in |
|---|---|---|---|
| Restaurant home | `<site>#/` | any | none |
| Menu and pickup order | `<site>#/menu` | customer phone | none |
| Table ordering | `<site>#/t/<table code>` (printed QR) | customer phone | none (waiter opens the table) |
| Club card, stamps, rewards | `<site>#/membership` | customer phone | automatic on that phone |
| Join the club (from a receipt) | printed QR on paid receipt | customer phone | none |
| Self-order kiosk | `<site>#/kiosk` | counter tablet | none |
| Token screen | `<site>#/display/tokens` | TV | none |
| Staff sign-in | `<site>#/login` | any | — |
| Kitchen display | `<site>#/staff/kitchen` | kitchen tablet/monitor | Kitchen |
| Waiter floor | `<site>#/staff/waiter` | waiter phone | Waiter |
| Takeaway and online orders | `<site>#/staff/orders` | order-desk tablet | Order executive |
| Cashier and billing | `<site>#/staff/cashier` | counter laptop/tablet | Cashier |
| Manager | `<site>#/manager` | laptop or phone | Manager |
| Owner admin | `<site>#/admin` | laptop | Owner |
| All screens with QR codes | `<site>#/links` | any | none |

## Demo sign-in (Demo mode only, sample data)

| Role | Email | PIN |
|---|---|---|
| Owner | owner@biryanishiz.demo | 2580 |
| Manager | manager@biryanishiz.demo | 3690 |
| Waiter | waiter1@biryanishiz.demo | 1470 |
| Waiter | waiter2@biryanishiz.demo | 1471 |
| Order executive | orders@biryanishiz.demo | 4826 |
| Cashier | cashier@biryanishiz.demo | 7531 |
| Kitchen | kitchen@biryanishiz.demo | 8642 |

These are public on purpose. They open fictional data in one browser and protect nothing. With Supabase connected,
they stop working. The owner then signs in with a real email and password set from an invite, plus an authenticator
code, and adds each employee in **Owner → Staff and roles**.

## The customer's side

1. **Pickup:** opens the menu → adds dishes → enters a first name → pays online → sees the token number and live
   progress (submitted → accepted → preparing → ready). The kitchen starts only after the payment is confirmed.
2. **At the table:** scans the table QR → browses → sends the order. The waiter confirms it before it reaches the
   kitchen. After the meal the waiter taps **Show QR to guest**. The guest scans it, sees the bill on their phone and
   pays online (in Demo mode a demo gateway with UPI, card and netbanking opens; no real money moves). The waiter's
   QR then switches by itself to **join the club**. The guest scans it again (or taps "Join the club" on their own
   phone after paying), enters name and number, and gets the membership card with today's stamp.
3. **Joining the club:** scans the club QR (waiter's tablet, paid receipt, or "Join the club" after paying on their
   phone). One page shows the offer (visit 4 times a month → free Chicken Dum Biryani), their bill, and asks only for
   **name and phone** (no OTP). "Activate card" plays the card activation (card flies in, today's stamp drops, confetti)
   and shows a recovery code to keep. They show the card QR at checkout for 5% off; after four visits in a
   month, a free Chicken Dum Biryani voucher arrives at month-end.
4. **Privacy:** Membership → Settings turns marketing off or deletes their data.

## The staff side

- **Waiter (phone):** sees their tables coloured by state (available, occupied, preparing, ready, billing,
  cleaning) → opens a table → adds dishes (each send creates a kitchen ticket) → marks food served → sends the guest
  to the cashier, or taps **Show QR to guest** (makes the bill if needed; one QR that moves from "pay the bill" to
  "join the club" to "card ready") → closes the table → marks it cleaned. In Demo mode, "open the guest's screen in a
  new tab" lets you play both sides on one laptop. Customer QR orders wait for the waiter to accept them.
- **Kitchen (display):** tickets by station with timers. Tickets older than 15 minutes turn red. Tap Start →
  Ready. Added items arrive as a new revision; cancelled items show struck through.
- **Order executive (tablet):** takeaway and online orders by stage (incoming, in kitchen, ready, done); creates
  walk-in takeaway orders; marks orders collected.
- **Cashier (counter):** opens the cash drawer with a float → generates bills (adds the member code and voucher if
  any) → takes cash (shows change), card-terminal or online payment, split across methods if needed → prints the
  paid receipt with the club QR → closes the drawer and sees any cash difference.
- **Manager:** live floor, orders running late (more than 20 minutes), refunds with a reason, today's sales
  (no cost data), activity log.
- **Owner:** sales and margin, menu and prices (with price history), tables and printable QR codes, staff accounts
  and roles (suspend instantly), club members (search, erase on request), reward rules, messages to members,
  screens and links, activity log, security (MFA).

## Going live with real shared data

Follow README → "Connect the real backend" (create a Supabase project, apply the migrations, invite the owner,
add two values as GitHub repository variables). The same site then switches from Demo mode to the shared
database automatically on the next deploy.
