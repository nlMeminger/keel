# Keel

Keel is a self-hosted personal finance app. It brings your accounts, spending, budgets and net worth together in one place, and works on desktop and phone.

Linking a bank through [Plaid](https://plaid.com) is optional. Everything can also be entered by hand.

<p>
  <img src="docs/images/dashboard-desktop.png" alt="Dashboard on desktop, showing net worth, monthly inflow and outflow, credit score and budgets" width="70%">
  <img src="docs/images/dashboard-phone.png" alt="Dashboard on a phone" width="20%">
</p>

_Screenshots show made-up data._

## Features

- **Accounts:** checking, savings, credit cards, investments, loans, mortgages and student loans, plus assets such as a car or a house
- **Transactions:** search and filters, categories, merchants, and rules that categorize for you
- **Transfers:** payments between your own accounts are detected, so you can keep them out of your spending
- **Planning:** monthly budgets, savings goals, and recurring bills
- **Reports:** spending by category, monthly trends, cash flow, net worth, credit health and investment performance, for any period from this week to all time
- **Bank sync:** optional, through Plaid, on a schedule or on demand
- **Several users:** each user's data is separate, and admins can manage users without seeing their finances

## Project status

Keel is in early development and has known bugs, including some that affect totals. Check the [open issues](https://github.com/nlMeminger/keel/issues) before relying on it, and keep backups of anything you enter.

## Run it

You need [Docker](https://docs.docker.com/get-started/get-docker/) with Docker Compose, and Git.

1. Get the code and create your settings file:

   ```sh
   git clone https://github.com/nlMeminger/keel.git
   cd keel
   cp .env.example .env
   ```

2. Set `JWT_SIGNING_KEY` and `ENCRYPTION_KEY` in `.env`. The file shows how to generate them. You can skip this if you are only trying Keel with made-up data.

3. Start the backend and create the database tables:

   ```sh
   docker compose up -d --build --wait backend
   docker compose exec backend uv run alembic upgrade head
   ```

4. Create the first admin. The command prints a generated password once, so save it:

   ```sh
   docker compose exec backend uv run python scripts/bootstrap_admin.py --email you@example.com --name "Your Name"
   ```

5. Start everything else:

   ```sh
   docker compose up -d
   ```

Open <http://localhost:5173> and log in. The API documentation is at <http://localhost:8000/docs>.

To stop Keel, run `docker compose down`. Your data is kept. Adding `-v` **deletes the database**.

To update to the latest version:

```sh
git pull
docker compose up -d --build --wait backend
docker compose exec backend uv run alembic upgrade head
docker compose up -d --build
docker compose exec frontend npm install
```

### Before using real data

- The Compose setup runs development servers, and ports 5173 and 8000 can be reached from your network. Don't expose it to the internet as it is.
- `docker-compose.prod.yml` switches to a separate database, `keel_prod`, and to Plaid's production environment. To use it, add `-f docker-compose.yml -f docker-compose.prod.yml` after `docker compose` in every command above. Logins do not last in this mode over plain HTTP ([#39](https://github.com/nlMeminger/keel/issues/39)).

## Settings

Docker Compose reads these from `.env` in the root folder. All of them are optional for trying Keel out.

| Setting | What it is for |
|---|---|
| `JWT_SIGNING_KEY` | Signs login tokens |
| `ENCRYPTION_KEY` | Encrypts the access tokens of linked banks. To change it later, [use the script](#changing-the-encryption-key) |
| `PLAID_CLIENT_ID`, `PLAID_SECRET` | Your [Plaid keys](https://dashboard.plaid.com/team/keys), needed only to link banks |
| `PLAID_ENV` | `sandbox` by default, which uses Plaid's test banks |
| `PLAID_SECRET_PROD` | The Plaid secret used with `docker-compose.prod.yml` |
| `PLAID_WEBHOOK_URL` | A public HTTPS address where Plaid can send updates |

`backend/.env.example` and `frontend/.env.example` are for running those parts without Docker.

### Changing the encryption key

Don't edit `ENCRYPTION_KEY` by hand once banks are linked, because Keel could no longer read their access tokens. With Keel running and up to date, run this instead:

```sh
scripts/switch_encryption_key.sh
```

If you use `docker-compose.prod.yml`, add `-f docker-compose.yml -f docker-compose.prod.yml` after the script's name. The script does the following:

1. It backs up your databases, `.env` and the old key to a new private folder in your home folder.
2. It writes a new random key to `.env` and keeps the old one there as `ENCRYPTION_KEY_PREVIOUS`, so Keel can read both.
3. It re-encrypts every bank's access token, in both the development and the real database, then removes the old key from `.env`.

If it stops partway, Keel keeps working, and running the same command again finishes the switch. When it's done, it prints the command that goes back to the old key.

Backups made before the switch still need the old key. After restoring one, add `ENCRYPTION_KEY_PREVIOUS='<old key>'` to `.env`, and run the script again to move the restored banks to your current key. The old key is in the `encryption-key` file of the backup folder.

## Development

| Part | Built with |
|---|---|
| `backend/` | Python, FastAPI, SQLAlchemy, PostgreSQL, Celery and Redis |
| `frontend/` | TypeScript, React, Vite, Mantine and TanStack Query |

Both reload when you edit a file. Restart the workers after changing a background job: `docker compose restart celery-worker celery-beat`.

### Tests and checks

With Keel running:

```sh
# Backend
docker compose exec backend uv run pytest
docker compose exec backend uv run ruff check .
docker compose exec backend uv run ruff format --check .
docker compose exec backend uv run mypy app

# Frontend
docker compose exec frontend npm test
docker compose exec frontend npm run lint
docker compose exec frontend npm run format:check
docker compose exec frontend npm run typecheck
```

The phone layout check opens every page in a real browser, so it runs outside Docker and needs Node.js 22:

```sh
cd frontend
npm ci
npx playwright install chromium
npm run test:layout
```

### Project documents

- [SPEC.md](SPEC.md): goals, architecture and data model
- [API_SPEC.md](API_SPEC.md): the API
- [ROADMAP.md](ROADMAP.md): build order
- [CLAUDE.md](CLAUDE.md): code style, testing, security and Git rules
- [frontend/README.md](frontend/README.md): frontend commands

## Contributing

Bug reports and ideas are welcome as [issues](https://github.com/nlMeminger/keel/issues). To contribute code, read [CONTRIBUTING.md](CONTRIBUTING.md) first. Outside code can be merged only after its author agrees to the [Contributor License Agreement](CLA.md).

## Security

Please don't post details of a security problem in a public issue. Open an issue that only asks for a private way to get in touch.

## AI usage disclosure

Keel is built with heavy use of AI. Much of its code, tests and documentation, including this README, was written with [Claude Code](https://claude.com/claude-code), Anthropic's AI coding tool, at the direction of the maintainer. Many issues were also written with it.

- Most commits name the Claude model that helped write them. Some early commits have no such label, so a missing label does not mean that no AI was used.
- Automated tests, type checks and linters run on every push. They do not replace a review by a person, so judge the code for yourself before trusting it with real financial data.
- The app itself has no AI features and does not send your data to an AI service.

## License

Copyright (C) 2026-2027 nlMeminger

Keel is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

Keel is distributed in the hope that it will be useful, but without any warranty; without even the implied warranty of merchantability or fitness for a particular purpose. See the [full license](LICENSE) for details.

In short, you may use, change and sell Keel. If you distribute it, or run a changed version that others use over a network, you must offer them its source code under the same license.
