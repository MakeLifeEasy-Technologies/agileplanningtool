# Planform Agile Planner

A local first agile tracker with a Kanban board, Jira style tickets, list and timeline views, filters, comments, and JSON or CSV export.

## Run locally

1. Install Node.js 20 or later.
2. From this folder, run `npm start`.
3. Open [http://localhost:3000](http://localhost:3000).

The local Node server binds to `127.0.0.1` and stores the board in `data/board.json`. Set `AGILE_DATA_DIR` to use another local directory, or `PORT` to change the port. Cloudflare deployment uses Workers and D1 with account signup/signin and server-side sessions. New accounts share the same project board.

## Using the board

- Create an issue with **Create issue** or **Add issue** under a column.
- Open an issue card to edit its fields, add comments, or delete it.
- Drag cards between columns to change status.
- Use **List** or **Timeline** to change views. In Board view, click the grouping control to group by status, priority, assignee, or type.
- Use **Filter** and the search box to find issues.
- Use the board menu (···) to add a column, edit project details, or export JSON/CSV.
- Open **API Docs** in the sidebar for API examples. The full reference is in [docs/API.md](docs/API.md).

All board changes are written to disk automatically. The app is intended for a single local user and does not include authentication or multi-user synchronization.

## Deploy to Cloudflare

The Cloudflare Worker serves this UI and API at `planform.makelifeeasy.co.in`; D1 stores accounts, sessions, the board, tickets, and comments. Authenticate with `cf auth login`, then create the configured D1 database, apply `migrations/0001_initial.sql`, and deploy with `npm run cf:deploy`. See `docs/API.md` for auth routes and Cloudflare CLI resource setup.
