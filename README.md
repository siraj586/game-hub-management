# GameHub Management

A full-stack management system for a single game center / gaming hall: session billing, POS cafe sales, simple inventory, daily reports, analytics, staff permissions, and audit logging.

The system is server-authoritative — the Django backend owns billing, stock, and financial totals, while the React frontend provides a fast, permission-aware UI for daily operations.

## Monorepo Layout

```text
gamehub-backend/    Django REST API (source of truth for billing, stock, and reports)
gamehub-react/       React + Vite + Tailwind frontend (daily operations UI)
```

Each subproject has its own detailed README:

- [gamehub-backend/README.md](gamehub-backend/README.md)
- [gamehub-react/README.md](gamehub-react/README.md)

## Tech Stack

| Layer    | Stack |
| -------- | ----- |
| Backend  | Python, Django 5.2, Django REST Framework, DRF Spectacular, SQLite, Token auth |
| Frontend | React 19, Vite 8, Tailwind CSS, Axios |

## What It Does

- Session lifecycle: start, pause/resume, correct, and end game sessions with server-calculated billing.
- Cafe orders attached to sessions, plus direct cash-only POS sales.
- Simple inventory: quantity, cost, selling price, minimum stock level, active status, with automatic stock adjustments on sale/cancellation/correction.
- Daily reports and analytics (today, yesterday, this week, this month, custom range).
- USD base currency with optional SYP/LBP display and conversion.
- Owner/staff roles with permission-aware API access and UI.
- Audit logs for sensitive actions.
- OpenAPI schema with Swagger UI and Redoc.

Intentionally out of scope for now: multi-branch support, shift-based reporting, non-cash payments, and complex inventory (suppliers, purchase orders, warehouses).

## Quick Start

### 1. Backend (Django API)

```powershell
cd gamehub-backend
python -m venv venv
.\venv\Scripts\activate
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

API root: `http://127.0.0.1:8000/api/`
Admin panel: `http://127.0.0.1:8000/admin/`
API docs: `http://127.0.0.1:8000/api/schema/swagger-ui/`

### 2. Frontend (React app)

```powershell
cd gamehub-react
npm install
npm run dev
```

App: `http://127.0.0.1:5173/`

The frontend expects the backend running at `http://127.0.0.1:8000/api` (configurable in `gamehub-react/src/context/AppContext.jsx`).

### 3. First-time setup

On first run, use the bootstrap flow to create the owner account, then complete the setup wizard (center name, device/resource types, stations, currency, optional expense categories):

- `GET /api/auth/bootstrap/status/`
- `POST /api/auth/bootstrap/register/`

## Key API Endpoints

| Endpoint | Purpose |
| --- | --- |
| `/api/auth/login/` | Login |
| `/api/auth/me/` | Current user profile |
| `/api/resource-types/`, `/api/resource-units/` | Devices/stations |
| `/api/sessions/` | Session lifecycle |
| `/api/sales/` | Direct POS sales |
| `/api/inventory-items/`, `/api/inventory-categories/` | Inventory |
| `/api/daily-reports/`, `/api/analytics/` | Reporting |
| `/api/currency-settings/`, `/api/currency-settings/convert/` | Currency |
| `/api/monthly-expenses/`, `/api/monthly-expense-settings/` | Expenses |
| `/api/users/` | Staff management |
| `/api/audit-logs/` | Audit logs |

See [gamehub-backend/README.md](gamehub-backend/README.md) for the full list.

## Testing

```powershell
# Backend
cd gamehub-backend
.\venv\Scripts\python.exe manage.py test

# Frontend
cd gamehub-react
npm test
npm run lint
```

## Notes

- Payment is cash-only; no online payment integration.
- This project targets a single game center with simple workflows suitable for small halls, with offline desktop packaging planned for later.
- Production settings (`SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, CORS, database, static files, backups) still need review before any real deployment — see the backend README's "Local Configuration Notes" section.
