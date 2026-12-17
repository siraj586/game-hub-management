<p align="center">
  <img src="branding/logo-full.svg" alt="GameHub Management logo" width="440" />
</p>

# GameHub Management

**English** | [العربية](#arabic)

A management system for gaming centers (PlayStation / PC halls). It handles timed game sessions, café and POS sales, inventory, staff permissions, daily reports, and profit analytics in one app.

It's built for a single game center and works offline on a local shop PC.

## Features

- **Sessions**: start, pause, resume, extend prepaid time, convert to open time, transfer stations, end, and correct game sessions on each device. The server calculates billing.
- **Flexible device pricing**: base hourly/fixed/per-game rates plus optional server-validated pricing tiers per device (e.g., Single, Multi 4P, VIP) selectable at session start or mid-session.
- **POS and café**: sell items on their own or attach orders to a running session.
- **Inventory**: stock levels, cost and selling price, low-stock levels. Stock updates automatically on sales and cancellations.
- **Reports and analytics**: daily reports with Excel/PDF export, plus filters for today, yesterday, this week, this month, or a custom range. Monthly expenses are deducted from net profit.
- **Daily reports**: a report is created automatically for every finished day (midnight by default) and updates itself if a session from that day is corrected later.
- **Currencies**: USD base with optional SYP or LBP conversion.
- **Users and permissions**: owner and staff roles, self-service profile editing, permission-aware UI, and audit logs for sensitive actions.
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
npm run lint
```

## Configuration

- Backend settings live in `gamehub-backend/.env` (see `.env.example`). Set `DEBUG=False` and a `SECRET_KEY` before running on the shop PC.
- To point the frontend at a different backend, create `gamehub-react/.env.local` and set `VITE_API_URL`.

## Delivering to a Shop (offline package)

```powershell
.\build-release.ps1 -RunTests
```

This builds `release\GameHub\` (about 66 MB): portable Python with all libraries, the backend, and the built frontend served by the same server on one port. Nothing needs to be installed at the shop and no internet is needed. Your own `db.sqlite3` and `.env` are never included.

At the shop: copy the `GameHub` folder from a USB stick, right-click `install.bat` → **Run as administrator**. It installs to `C:\GameHub`, creates a private `.env` with a new `SECRET_KEY`, sets up the database, starts with Windows, adds a desktop shortcut, opens the firewall for the shop network, and opens the browser. To update later, build a new package and run its `install.bat` the same way: it stops the server, backs up the database, replaces the program files, runs migrations, and keeps everything in `C:\GameHub\data`.

The shop instructions (Arabic) are in `deploy/README.txt`. The launcher and scripts are in `deploy/`.

---

<a id="arabic"></a>

<div dir="rtl">

# نظام إدارة GameHub

نظام لإدارة صالات الألعاب (بلايستيشن / كمبيوتر). يدير جلسات اللعب بالوقت، ومبيعات الكافيه ونقطة البيع، والمخزون، وصلاحيات الموظفين، والتقارير اليومية، وتحليل الأرباح في تطبيق واحد.

النظام مصمم لصالة ألعاب واحدة، ويعمل بدون إنترنت على جهاز المحل.

## المميزات

- **الجلسات**: بدء الجلسة وإيقافها مؤقتًا واستئنافها، وتمديد الوقت المسبق، وتحويلها لوقت مفتوح، ونقلها لجهاز آخر، وإنهاؤها وتصحيحها لكل جهاز، والخادم هو الذي يحسب الفاتورة.
- **تسعير الأجهزة المرن**: تسعير أساسي (بالساعة / مقطوع / بالجيم) مع شرائح تسعير اختيارية معتمدة من الخادم لكل جهاز (مثل فردي / رباعي 4 يدات / VIP) يمكن اختيارها عند البدء أو تبديلها أثناء اللعب.
- **نقطة البيع والكافيه**: بيع المنتجات بشكل مستقل أو إضافة الطلبات إلى جلسة جارية.
- **المخزون**: الكميات، وسعر التكلفة وسعر البيع، وحد أدنى للمخزون. تتحدث الكميات تلقائيًا عند البيع والإلغاء.
- **التقارير والتحليلات**: تقارير يومية مع تصدير إلى Excel و PDF، وفلاتر لليوم وأمس وهذا الأسبوع وهذا الشهر أو فترة مخصصة. تُخصم المصاريف الشهرية من صافي الربح.
- **يوم الحصاد**: إغلاق يوم العمل مع جرد النقدية. يمكن ضبط ساعة بداية يوم العمل، فتُحسب جلسات آخر الليل على نفس اليوم.
- **العملات**: الدولار هو العملة الأساسية، مع تحويل اختياري إلى الليرة السورية أو اللبنانية.
- **المستخدمون والصلاحيات**: دور للمالك ودور للموظف، تعديل الملف الشخصي، وواجهة تراعي الصلاحيات، وسجل تدقيق للعمليات الحساسة.
- **النسخ الاحتياطي**: نسخ احتياطي يومي تلقائي لقاعدة البيانات، مع إمكانية النسخ والتنزيل والاستعادة يدويًا.

## التقنيات المستخدمة

| الجزء | التقنيات |
| --- | --- |
| الخادم (Backend) | Python، Django 5.2، Django REST Framework، SQLite، DRF Spectacular |
| الواجهة (Frontend) | React 19، Vite، Tailwind CSS، Axios |

## هيكل المشروع

- `gamehub-backend/`: واجهة Django REST البرمجية (منطق العمل، الفواتير، التقارير)
- `gamehub-react/`: واجهة React (لوحة التحكم، نقطة البيع، الإعدادات)

لكل مجلد ملف README خاص به فيه التفاصيل الكاملة (بالإنجليزية):
- [README الخادم](gamehub-backend/README.md)
- [README الواجهة](gamehub-react/README.md)

## التشغيل السريع

### 1. الخادم

</div>

```powershell
cd gamehub-backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
python manage.py migrate
python manage.py runserver
```

<div dir="rtl">

تعمل الواجهة البرمجية على `http://127.0.0.1:8000/api`، وتوثيقها (Swagger) على `http://127.0.0.1:8000/api/schema/swagger-ui/`.

### 2. الواجهة

</div>

```powershell
cd gamehub-react
npm install
npm run dev
```

<div dir="rtl">

افتح `http://localhost:5173`. عند التشغيل لأول مرة سيُطلب منك إنشاء حساب المالك.

## تشغيل الاختبارات

</div>

```powershell
cd gamehub-backend
python manage.py test
```

```powershell
cd gamehub-react
npm test
npm run lint
```

<div dir="rtl">

## الإعدادات

- إعدادات الخادم موجودة في `gamehub-backend/.env` (راجع `.env.example`). اضبط `DEBUG=False` وأضف `SECRET_KEY` قبل التشغيل على جهاز المحل.
- لربط الواجهة بخادم آخر، أنشئ الملف `gamehub-react/.env.local` واضبط فيه `VITE_API_URL`.

</div>
