# GameHub Management

A management system for gaming centers (PlayStation / PC halls). It handles timed game sessions, café and POS sales, inventory, staff permissions, daily reports, and profit analytics in one app.

It's built for a single game center and works offline on a local shop PC.

## Features

- **Sessions**: start, pause, resume, end, and correct game sessions on each device. The server calculates billing.
- **POS and café**: sell items on their own or attach orders to a running session.
- **Inventory**: stock levels, cost and selling price, low-stock levels. Stock updates automatically on sales and cancellations.
- **Reports and analytics**: daily reports with Excel export, plus filters for today, yesterday, this week, this month, or a custom range. Monthly expenses are deducted from net profit.
- **Harvest Day**: close out the business day with a cash count. The business day has a configurable start hour, so late-night sessions count toward the same day.
- **Currencies**: USD base with optional SYP or LBP conversion.
- **Users and permissions**: owner and staff roles, permission-aware UI, and audit logs for sensitive actions.
- **Backups**: automatic daily database backups, with manual backup, download, and restore.

## Tech Stack

| Part | Stack |
| --- | --- |
| Backend | Python, Django 5.2, Django REST Framework, SQLite, DRF Spectacular |
| Frontend | React 19, Vite, Tailwind CSS, Axios |

## Repository Structure

```text
gamehub-backend/   Django REST API (business logic, billing, reports)
gamehub-react/     React frontend (dashboard, POS, settings)
```

Each folder has its own README with full details:
- [Backend README](gamehub-backend/README.md)
- [Frontend README](gamehub-react/README.md)

## Quick Start

### 1. Backend

```powershell
cd gamehub-backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
python manage.py migrate
python manage.py runserver
```

The API runs at `http://127.0.0.1:8000/api`.
API docs (Swagger) are at `http://127.0.0.1:8000/api/schema/swagger-ui/`.

### 2. Frontend

```powershell
cd gamehub-react
npm install
npm run dev
```

Open `http://localhost:5173`. On first launch, you'll be asked to create the owner account.

## Running Tests

```powershell
cd gamehub-backend
python manage.py test
```

```powershell
cd gamehub-react
npm test
```

## Configuration

- Backend settings live in `gamehub-backend/.env` (see `.env.example`). Set `DEBUG=False` and a `SECRET_KEY` before running on the shop PC.
- To point the frontend at a different backend, create `gamehub-react/.env.local` and set `VITE_API_URL`.
