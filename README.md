# RoomCardBD

A starter digital-code store with customer accounts, quantity-based orders, an admin dashboard, and manual code delivery into the customer's account.

## Features
- Customer registration and login
- Public available-stock count and per-code price
- Quantity selection and order creation
- Customer My Orders page
- Admin-only dashboard and inventory management
- Bulk code import (one code per line)
- Pending / Processing / Delivered order statuses
- Admin selects exactly the requested number of available codes
- Delivery transaction marks selected codes sold and attaches them to the customer order
- Delivered codes are visible only to the owning customer's account
- Duplicate code protection and transaction checks

## Run locally
1. Install Node.js 20 or later.
2. Copy `.env.example` to `.env`.
3. Set a long random `SESSION_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`.
4. Run `npm install`.
5. Run `npm start`.
6. Open `http://localhost:3000`.

The first run creates the admin account from `ADMIN_EMAIL` and `ADMIN_PASSWORD`. If the admin account already exists, changing the environment password does not automatically reset the existing database password.

## Important deployment note
This starter uses SQLite stored in `data/`. Deploy only to a host with persistent disk attached and mount `data/` on that persistent disk. A free host with an ephemeral filesystem can erase the database on restart/redeploy. For a public production store, add HTTPS, backups, monitoring, and preferably move to managed PostgreSQL. Do not commit `.env` or the `data/` directory.

## Messenger
After creating an order, the customer can message the Page separately with their order number. A Messenger link opens the Page inbox, but Facebook does not automatically send a message merely because the link was clicked. The customer must press Send. This starter does not implement Meta Messenger Platform webhooks or automatic Page notifications.

## Payment
This starter does not collect or verify payments. Confirm payment manually before delivering codes, and add a proper payment workflow only after deciding the supported payment method and verification process.

## Security notes
Use a unique strong admin password and session secret. This is a starter project, not a security audit or a complete production payment platform. Test with dummy codes before adding real inventory.
