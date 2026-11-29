# Cine-Nova frontend

The main app uses HTML, CSS, and JavaScript modules. See the
[project README](../README.md) for features and initial setup.

## Run with the backend

After configuring the backend, run from the project root:

```sh
cd backend
npm start
```

Open **http://localhost:5001/app/**. This serves the app and API together without
a frontend build.

## Optional Vite workflow

Keep the backend running. In a second terminal, from the project root:

```sh
cd frontend
npm ci
npm run dev -- --host 127.0.0.1 --port 3000
```

Open **http://localhost:3000/**. API requests are forwarded to
`http://127.0.0.1:5001`; set `API_PROXY_TARGET` in the shell to use another backend.
Credentials stay in `backend/.env`.

The team's React demo remains in `src/` and is available at
`http://localhost:3000/react-demo.html`. See [REACT-DEMO.md](REACT-DEMO.md)
for its original setup notes.

Run these commands from `frontend`:

| Command | Purpose |
| --- | --- |
| `npm run build` | Build the app and React demo into `dist/` |
| `npm run preview -- --port 3000` | Preview the build; the backend must also be running |
| `npm run lint` | Check the React/Vite JavaScript |

## Docker development

From the project root:

```sh
docker compose up --build backend frontend
```

Open **http://localhost:3000/** for the app. The API is at
`http://localhost:5001`; the frontend proxies requests to it inside the Compose network.

Compose reads `backend/.env`. Firebase credentials must be mounted separately or
provided through Application Default Credentials; they are excluded from images.
The backend container does not bundle the frontend at `/app/`.
This setup runs Vite's development server and is intended for local development.
